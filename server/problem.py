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
    "starter": "def quiet_window(readings: list[int], budget: int) -> int:\n    # Explain your approach, then implement it.\n    return 0\n",
    "samples": [
        {"readings": [2, 1, 3, 1, 1], "budget": 5, "expected": 3},
        {"readings": [0, 0, 4, 0], "budget": 0, "expected": 2},
        {"readings": [], "budget": 8, "expected": 0},
    ],
}
