"""No host execution fallback. Each run is a disposable credential-free container."""

import json
import subprocess
import threading
import uuid
from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field

from server.problem import PROBLEM


class RunnerUnavailable(Exception):
    pass


class SampleOutput(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid")
    passed: bool
    actual: int | Annotated[str, Field(max_length=256)]
    expected: int


class RunOutput(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid")
    results: list[SampleOutput] = Field(max_length=3)
    error: Annotated[str, Field(max_length=256)] | None


class DockerRunner:
    images = {
        "python3": "think-aloud-runner:1",
        "javascript": "think-aloud-runner-javascript:1",
    }

    def run(self, code, language="python3", *, problem=PROBLEM):
        if problem is not PROBLEM and language != "python3":
            raise RunnerUnavailable("This exercise supports Python 3 sample runs")
        image = self.images.get(language)
        if image is None:
            raise RunnerUnavailable("No isolated runner is available for this language")
        name = f"think-aloud-{uuid.uuid4().hex}"
        command = [
            "docker",
            "run",
            "--rm",
            "--pull=never",
            "--name",
            name,
            "--interactive",
            "--network=none",
            "--read-only",
            "--cap-drop=ALL",
            "--security-opt=no-new-privileges",
            "--user=65534:65534",
            "--memory=96m",
            "--memory-swap=96m",
            "--cpus=0.5",
            "--pids-limit=16",
            "--ulimit",
            "nofile=32:32",
            "--ulimit",
            "fsize=16384:16384",
            "--tmpfs",
            "/tmp:rw,noexec,nosuid,size=1m",
            image,
        ]
        process = None
        try:
            process = subprocess.Popen(
                command, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT
            )
            output = bytearray()

            def read_output():
                while chunk := process.stdout.read(1024):
                    output.extend(chunk)
                    if len(output) > 32768:
                        process.kill()
                        break

            reader = threading.Thread(target=read_output, daemon=True)
            reader.start()

            def feed_input():
                try:
                    process.stdin.write(json.dumps({"code": code, "samples": problem["samples"]}).encode())
                    process.stdin.close()
                except OSError:
                    pass

            writer = threading.Thread(target=feed_input, daemon=True)
            writer.start()
            process.wait(timeout=8)
            writer.join(timeout=1)
            reader.join(timeout=1)
            if process.returncode or len(output) > 32768 or reader.is_alive() or writer.is_alive():
                raise RunnerUnavailable("Runner unavailable or execution limit exceeded")
            return RunOutput.model_validate_json(bytes(output)).model_dump()
        except subprocess.TimeoutExpired:
            raise RunnerUnavailable("Execution timed out (8 second limit)") from None
        except (OSError, ValueError):
            raise RunnerUnavailable(
                "Isolated runner unavailable. Start Docker and build the runner image."
            ) from None
        finally:
            if process:
                if process.poll() is None:
                    process.kill()
                process.wait(timeout=3)
                if process.stdout:
                    process.stdout.close()
            try:
                subprocess.run(["docker", "rm", "-f", name], capture_output=True, timeout=3)
            except (OSError, subprocess.TimeoutExpired):
                pass
