"""Run with python -m server.scoring_worker alongside the PostgreSQL API."""

import json
import logging
import os
from time import sleep, time

from sqlalchemy.exc import OperationalError

from server.interviewer import GeminiInterviewer, InterviewProviderUnavailable
from server.problem import PROBLEM, PROBLEMS
from server.runner import DockerRunner, RunnerUnavailable
from server.scoring import assess_sample, build_scorecard
from server.scoring_queue import ScoringQueue
from server.store import Store

MAX_ATTEMPTS = 4
log = logging.getLogger(__name__)


def process_one(queue, runner, interviewer, clock=time):
    job = queue.claim(int(clock()))
    if job is None:
        return False
    log.info("scoring claimed interview=%s attempt=%d", job["interview_id"], job["attempts"])
    snapshot = job["snapshot"]
    problem = PROBLEMS[snapshot.get("problem_id", PROBLEM["id"])]
    results = {}
    pending = False
    exhausted = False
    for column in ("sample_result", "rubric_result"):
        if job[column] is not None:
            results[column] = json.loads(job[column])
            continue
        value = None
        retryable = False
        if job["attempts"] <= MAX_ATTEMPTS:
            try:
                if column == "sample_result":
                    value = assess_sample(runner, snapshot, problem)
                elif interviewer.ready and any(turn["speaker"] == "learner" for turn in snapshot["turns"]):
                    value = interviewer.assess(problem, snapshot)
                    retryable = value is None
            except (RunnerUnavailable, InterviewProviderUnavailable):
                retryable = True
        if retryable and job["attempts"] < MAX_ATTEMPTS:
            pending = True
            continue
        if retryable or job["attempts"] > MAX_ATTEMPTS:
            exhausted = True
            results[column] = None
            continue
        if not queue.checkpoint(job, int(clock()), column, value):
            return True
        results[column] = value
    if pending:
        changed = queue.retry(job, int(clock()), 2 ** job["attempts"])
        event = "retry"
    else:
        card = build_scorecard(snapshot, results["sample_result"], results["rubric_result"])
        changed = queue.publish(job, int(clock()), card, exhausted=exhausted)
        event = "exhausted-published" if exhausted else "published"
    if changed:
        log.info("scoring %s interview=%s attempt=%d", event, job["interview_id"], job["attempts"])
    return True


def main():
    store = Store(os.environ["DATABASE_URL"])
    if store.engine.dialect.name != "postgresql":
        raise SystemExit("The scoring worker requires PostgreSQL")
    queue = ScoringQueue(store.engine)
    runner, provider = DockerRunner(), GeminiInterviewer.from_environment()
    logging.basicConfig(level=logging.INFO)
    while True:
        try:
            if not process_one(queue, runner, provider):
                sleep(1)
        except OperationalError:
            log.warning("Scoring database temporarily unavailable")
            sleep(5)


if __name__ == "__main__":
    main()
