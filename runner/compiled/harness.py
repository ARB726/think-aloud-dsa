"""Compile a solution and invoke it for each sample inside the runner container."""

import json
import re
import subprocess
import sys
import tempfile
from pathlib import Path

if __package__:
    from .catalog_abi import C_DECLARATIONS, argument_types, literal
else:
    from catalog_abi import C_DECLARATIONS, argument_types, literal


def arguments(language, sample):
    readings = sample["readings"]
    values = ", ".join(map(str, readings))
    budget = sample["budget"]
    if language == "c":
        return f"quiet_window((int[]){{{values or '0'}}}, {len(readings)}, {budget})"
    if language == "cpp":
        return f"quiet_window(std::vector<int>{{{values}}}, {budget})"
    if language == "java":
        return f"new Solution().quietWindow(new int[]{{{values}}}, {budget})"
    return f"quiet_window(&[{values}], {budget})"


def build(language, code, samples):
    if "args" in samples[0]:
        kinds = argument_types(samples)
        calls = []
        entry = "new Solution().solve" if language == "java" else "solve"
        for sample in samples:
            values = ", ".join(
                literal(language, kind, value) for kind, value in zip(kinds, sample["args"], strict=True)
            )
            calls.append(f"{entry}({values})")
        if language == "c":
            code = C_DECLARATIONS + code
        elif language == "cpp":
            code = "#include <vector>\n#include <string>\n" + code
    else:
        calls = [arguments(language, sample) for sample in samples]
    if language == "java":
        cases = "".join(f"case {i}: result = {call}; break;\n" for i, call in enumerate(calls))
        main = (
            """
class Main {
    public static void main(String[] args) {
        long result;
        switch (Integer.parseInt(args[0])) {
            %s
            default: throw new IllegalArgumentException();
        }
        System.out.println(result);
    }
}
"""
            % cases
        )
        vm = ["-XX:ActiveProcessorCount=1", "-XX:+UseSerialGC", "-Xmx64m"]
        return (
            "Solution.java",
            code + main,
            ["javac", *("-J" + flag for flag in vm), "Solution.java"],
            ["java", *vm, "-cp", ".", "Main"],
        )
    if language == "rust":
        cases = "".join(f"{i} => ({call}) as i64,\n" for i, call in enumerate(calls))
        main = (
            """
fn main() {
    let result: i64 = match std::env::args().nth(1).unwrap().parse::<usize>().unwrap() {
        %s
        _ => panic!("Invalid sample"),
    };
    println!("{}", result);
}
"""
            % cases
        )
        return (
            "solution.rs",
            code + main,
            ["rustc", "--edition=2024", "-C", "strip=symbols", "solution.rs", "-o", "solution"],
            ["./solution"],
        )
    cases = "".join(f"case {i}: result = {call}; break;\n" for i, call in enumerate(calls))
    main = (
        """
#include <stdio.h>
#include <stdlib.h>
int main(int argc, char **argv) {
    if (argc != 2) return 1;
    long long result;
    switch (atoi(argv[1])) {
        %s
        default: return 1;
    }
    printf("%%lld\\n", result);
    return 0;
}
"""
        % cases
    )
    if language == "cpp":
        return (
            "solution.cpp",
            code + main,
            ["g++", "-std=c++23", "solution.cpp", "-o", "solution"],
            ["./solution"],
        )
    return "solution.c", code + main, ["gcc", "-std=gnu11", "solution.c", "-o", "solution"], ["./solution"]


def execute(language, request, results):
    import resource

    filename, source, compile_command, run_command = build(language, request["code"], request["samples"])
    with tempfile.TemporaryDirectory() as scratch:
        folder = Path(scratch)
        (folder / filename).write_text(source, encoding="utf-8")
        compiled = subprocess.run(
            compile_command,
            cwd=folder,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            timeout=45,
            check=False,
        )
        if compiled.returncode:
            return "Compilation failed: check your code and function signature"
        resource.setrlimit(resource.RLIMIT_FSIZE, (8192, 8192))
        for index, sample in enumerate(request["samples"]):
            with tempfile.TemporaryFile(dir=folder) as output:
                run = subprocess.run(
                    [*run_command, str(index)],
                    cwd=folder,
                    stdin=subprocess.DEVNULL,
                    stdout=output,
                    stderr=subprocess.DEVNULL,
                    timeout=2,
                    check=False,
                )
                if run.returncode:
                    return "Execution failed: check your code and execution limits"
                output.seek(0)
                text = output.read(8192).strip()
            actual = int(text) if re.fullmatch(rb"-?[0-9]{1,12}", text) else "Expected an integer"
            expected = sample["expected"]
            results.append({"passed": actual == expected, "actual": actual, "expected": expected})
    return None


def main():
    request = json.loads(sys.stdin.read(500000))
    results = []
    try:
        error = execute(sys.argv[1], request, results)
    except subprocess.TimeoutExpired:
        error = "Compilation or execution timed out"
    print(json.dumps({"results": results, "error": error}))


if __name__ == "__main__":
    main()
