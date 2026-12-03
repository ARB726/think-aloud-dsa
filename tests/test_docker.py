import os

import pytest

from server.languages import LANGUAGES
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


@pytest.mark.parametrize("language", ["javascript", "c", "cpp", "java", "rust"])
def test_language_starter_executes_all_samples(language):
    result = DockerRunner().run(LANGUAGES[language].starter, language)
    assert result["error"] is None
    assert [case["actual"] for case in result["results"]] == [0, 0, 0]
    assert [case["passed"] for case in result["results"]] == [False, False, True]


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
