import os

import pytest

from server.problem import PROBLEMS
from server.runner import DockerRunner, RunnerUnavailable

pytestmark = [
    pytest.mark.docker,
    pytest.mark.skipif(
        os.getenv("RUN_DOCKER_TESTS") != "1", reason="Set RUN_DOCKER_TESTS=1 with runner image built"
    ),
]


def test_real_python_sample_execution():
    result = DockerRunner().run("""def quiet_window(readings, budget):
    left = total = best = 0
    for right, value in enumerate(readings):
        total += value
        while total > budget:
            total -= readings[left]
            left += 1
        best = max(best, right - left + 1)
    return best
""")
    assert result["error"] is None
    assert len(result["results"]) == 3 and all(r["passed"] for r in result["results"])


def test_real_python_catalog_execution():
    problem = PROBLEMS["repeat-parcels"]
    result = DockerRunner().run(
        "def solve(parcels): return sum(parcels.count(value) > 1 for value in set(parcels))",
        problem=problem,
    )
    assert result["error"] is None
    assert len(result["results"]) == len(problem["samples"])
    assert all(result["passed"] for result in result["results"])


def test_real_javascript_catalog_execution():
    result = DockerRunner().run(
        "function solve(parcels) { return [...new Set(parcels)].filter(id => parcels.filter(item => item === id).length > 1).length; }",
        "javascript",
        problem=PROBLEMS["repeat-parcels"],
    )
    assert result["error"] is None
    assert len(result["results"]) == 2 and all(item["passed"] for item in result["results"])


@pytest.mark.parametrize(
    ("language", "solution"),
    [
        (
            "c",
            """
#include <string.h>
long long solve(StringList parcels) {
    long long repeats = 0;
    for (size_t i = 0; i < parcels.len; i++) {
        size_t count = 0;
        for (size_t j = 0; j < parcels.len; j++) {
            if (strcmp(parcels.items[i], parcels.items[j]) != 0) continue;
            if (j < i) { count = 0; break; }
            count++;
        }
        if (count > 1) repeats++;
    }
    return repeats;
}
""",
        ),
        (
            "cpp",
            """
#include <map>
long long solve(std::vector<std::string> parcels) {
    std::map<std::string, int> counts;
    for (const auto& name : parcels) counts[name]++;
    long long repeats = 0;
    for (const auto& entry : counts) repeats += entry.second > 1;
    return repeats;
}
""",
        ),
        (
            "java",
            """
class Solution {
    long solve(String[] parcels) {
        var counts = new java.util.HashMap<String, Integer>();
        for (String parcel : parcels) counts.merge(parcel, 1, Integer::sum);
        return counts.values().stream().filter(count -> count > 1).count();
    }
}
""",
        ),
        (
            "rust",
            """
fn solve(parcels: Vec<String>) -> i64 {
    let mut counts = std::collections::HashMap::new();
    for parcel in parcels {
        *counts.entry(parcel).or_insert(0) += 1;
    }
    counts.values().filter(|&&count| count > 1).count() as i64
}
""",
        ),
    ],
)
def test_real_compiled_catalog_execution(language, solution):
    result = DockerRunner().run(solution, language, problem=PROBLEMS["repeat-parcels"])
    assert result["error"] is None
    assert len(result["results"]) == 2 and all(item["passed"] for item in result["results"])


@pytest.mark.parametrize(
    "code",
    [
        "while True: pass",
        "x = bytearray(200 * 1024 * 1024)",
        'print("x" * 10000)',
        'import os\nwhile True: os.write(1, b"x" * 4096)',
        'open("/stolen", "w").write("bad")',
        'import socket\nsocket.create_connection(("1.1.1.1", 443), timeout=1)',
        'import os\nassert os.getenv("SUPABASE_SERVICE_ROLE_KEY")\n',
    ],
)
def test_hostile_program_is_contained(code):
    try:
        result = DockerRunner().run(code)
        assert result["error"]
    except RunnerUnavailable:
        pass
