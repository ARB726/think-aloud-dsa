from runner.compiled.catalog_abi import COMPILED_LANGUAGES, argument_types, starter
from server.exercises import EXERCISES
from server.languages import LANGUAGES

PROBLEM = {
    "id": "quiet-window",
    "version": "1",
    "rubric_version": "1",
    "topic_ids": ["sliding-window"],
    "title": "A quiet window",
    "difficulty": "Medium",
    "topic": "Sliding window",
    "description": "A field recorder logs non-negative noise readings once per minute. Find the longest contiguous window whose total noise is at most budget. Return its length. An empty window is allowed.",
    "constraints": ["0 ≤ len(readings) ≤ 100,000", "0 ≤ readings[i] ≤ 10,000", "0 ≤ budget ≤ 1,000,000,000"],
    "starter": LANGUAGES["python3"].starter,
    "samples": [
        {"readings": [2, 1, 3, 1, 1], "budget": 5, "expected": 3},
        {"readings": [0, 0, 4, 0], "budget": 0, "expected": 2},
        {"readings": [], "budget": 8, "expected": 0},
    ],
}


PROBLEMS = {PROBLEM["id"]: PROBLEM}
for topic, title, arguments, description, cases in EXERCISES:
    identity = title.lower().replace(" ", "-")
    PROBLEMS[identity] = {
        "id": identity,
        "version": "1",
        "rubric_version": "1",
        "topic_ids": [topic.lower().replace(" ", "-")],
        "title": title,
        "difficulty": "Practice",
        "topic": topic,
        "description": description,
        "constraints": [],
        "starter": f"def solve({arguments}) -> int:\n    return 0\n",
        "signature": f"solve({arguments}) -> int",
        "samples": [{"args": args, "expected": expected} for args, expected in cases],
    }


def problem_for_language(problem, language):
    if language == "python3":
        return problem
    if problem is PROBLEM:
        return {
            **problem,
            "starter": LANGUAGES[language].starter,
            "signature": next(
                line.strip().rstrip("{").strip()
                for line in LANGUAGES[language].starter.splitlines()
                if "quiet" in line
            ),
        }
    arguments = problem["signature"].split("(", 1)[1].split(")", 1)[0]
    if language in COMPILED_LANGUAGES:
        signature, code = starter(language, arguments.split(", "), argument_types(problem["samples"]))
        return {**problem, "starter": code, "signature": signature}
    signature = f"solve({arguments})"
    return {
        **problem,
        "starter": f"function {signature} {{\n  return 0;\n}}\n",
        "signature": signature,
    }
