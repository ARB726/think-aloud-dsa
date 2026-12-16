"""This code executes ONLY inside the restricted Docker container."""

import contextlib
import io
import json
import resource
import sys

resource.setrlimit(resource.RLIMIT_CPU, (2, 2))
resource.setrlimit(resource.RLIMIT_AS, (80 * 1024 * 1024, 80 * 1024 * 1024))


class BoundedOutput(io.TextIOBase):
    def __init__(self):
        self.size = 0

    def write(self, text):
        self.size += len(text)
        if self.size > 8192:
            raise RuntimeError("Output limit exceeded")
        return len(text)


request = json.loads(sys.stdin.read(500000))
results = []
try:
    with contextlib.redirect_stdout(BoundedOutput()), contextlib.redirect_stderr(BoundedOutput()):
        scope = {}
        exec(compile(request["code"], "<student>", "exec"), scope)
        for sample in request["samples"]:
            if "args" in sample:
                value = scope["solve"](*sample["args"])
            else:
                value = scope["quiet_window"](sample["readings"], sample["budget"])
            # Do not serialize arbitrary student objects or unbounded reprs.
            valid = type(value) is int and abs(value) < 10**12
            results.append(
                {
                    "passed": valid and value == sample["expected"],
                    "actual": value if valid else "Expected an integer",
                    "expected": sample["expected"],
                }
            )
    response = {"results": results, "error": None}
except BaseException as exc:
    response = {"results": results, "error": type(exc).__name__ + ": check your code and execution limits"}
print(json.dumps(response))
