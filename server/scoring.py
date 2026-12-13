from server.problem import PROBLEM


def assess_sample(runner, snapshot):
    code, language = snapshot["code"], snapshot["language"]
    result = runner.run(code) if language == "python3" else runner.run(code, language)
    if result["error"] is not None or len(result["results"]) != len(PROBLEM["samples"]):
        return None
    return {"passed": sum(item["passed"] for item in result["results"]), "total": len(PROBLEM["samples"])}


def build_scorecard(snapshot, sample, rubric):
    weights = {"reasoning": 30, "edge_cases": 15, "complexity": 15}
    total = None
    if sample is not None and rubric is not None and all(entry["score"] is not None for entry in rubric):
        total = round(
            sample["passed"] / sample["total"] * 40
            + sum(weights[entry["category"]] * entry["score"] / 5 for entry in rubric)
        )
    return {
        "revision": snapshot["revision"],
        "language": snapshot["language"],
        "sample": sample,
        "rubric": rubric,
        "total": total,
    }
