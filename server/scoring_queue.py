"""Short database transactions for leased interview scoring jobs."""

import json
import uuid

from sqlalchemy import select

from server.store import interviews, scoring_jobs

LEASE_SECONDS = 180


class ScoringQueue:
    def __init__(self, engine):
        self.engine = engine

    def claim(self, now):
        with self.engine.begin() as tx:
            job = (
                tx.execute(
                    select(scoring_jobs)
                    .join(interviews, interviews.c.id == scoring_jobs.c.interview_id)
                    .where(interviews.c.status == "finishing")
                    .where(scoring_jobs.c.available_at <= now)
                    .order_by(scoring_jobs.c.available_at, scoring_jobs.c.interview_id)
                    .limit(1)
                    .with_for_update(of=scoring_jobs, skip_locked=True)
                )
                .mappings()
                .first()
            )
            if job is None:
                return None
            identity = job["interview_id"]
            lease = dict(
                claim_id=str(uuid.uuid4()), attempts=job["attempts"] + 1, available_at=now + LEASE_SECONDS
            )
            tx.execute(scoring_jobs.update().where(scoring_jobs.c.interview_id == identity).values(**lease))
            snapshot = tx.execute(
                select(interviews.c.snapshot).where(interviews.c.id == identity)
            ).scalar_one()
            return dict(job) | lease | {"snapshot": json.loads(snapshot)}

    def _owned(self, job, now):
        return (
            (scoring_jobs.c.interview_id == job["interview_id"])
            & (scoring_jobs.c.claim_id == job["claim_id"])
            & (scoring_jobs.c.available_at > now)
        )

    def checkpoint(self, job, now, column, value):
        if column not in ("sample_result", "rubric_result"):
            raise ValueError("Unknown assessment")
        with self.engine.begin() as tx:
            query = scoring_jobs.update().where(self._owned(job, now), scoring_jobs.c[column].is_(None))
            return tx.execute(query.values({column: json.dumps(value)})).rowcount == 1

    def retry(self, job, now, delay):
        with self.engine.begin() as tx:
            query = scoring_jobs.update().where(self._owned(job, now))
            return tx.execute(query.values(available_at=now + delay, claim_id=None)).rowcount == 1

    def publish(self, job, now, scorecard, *, exhausted=False):
        with self.engine.begin() as tx:
            # Retain successful checkpoints, but fence the old worker and park
            # the job until its owner explicitly reopens this interview.
            if exhausted:
                release = scoring_jobs.update().values(claim_id=None)
            else:
                release = scoring_jobs.delete()
            if tx.execute(release.where(self._owned(job, now))).rowcount != 1:
                return False
            query = interviews.update().where(
                interviews.c.id == job["interview_id"],
                interviews.c.status == "finishing",
            )
            status = "retryable" if exhausted else "complete"
            return tx.execute(query.values(status=status, scorecard=json.dumps(scorecard))).rowcount == 1
