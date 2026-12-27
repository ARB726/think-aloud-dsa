import json
import uuid

from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError

from server.store import attempts, interviews, scoring_jobs

FINISH_GRACE_SECONDS = 60


class InterviewStore:
    def __init__(self, engine):
        self.engine = engine

    def start(self, owner, attempt_id, now, expires_at):
        identity = str(uuid.uuid4())
        try:
            with self.engine.begin() as tx:
                tx.execute(
                    update(interviews)
                    .where(
                        interviews.c.owner_id == owner,
                        interviews.c.status == "active",
                        interviews.c.expires_at <= now,
                    )
                    .values(status="expired")
                )
                tx.execute(
                    interviews.insert().values(
                        id=identity,
                        owner_id=owner,
                        attempt_id=attempt_id,
                        status="active",
                        started_at=now,
                        expires_at=expires_at,
                    )
                )
        except IntegrityError:
            return None
        return identity

    def get(self, owner, attempt_id, identity):
        with self.engine.connect() as tx:
            return (
                tx.execute(
                    select(interviews).where(
                        interviews.c.id == identity,
                        interviews.c.owner_id == owner,
                        interviews.c.attempt_id == attempt_id,
                    )
                )
                .mappings()
                .one_or_none()
            )

    def latest_score(self, owner, attempt_id):
        with self.engine.connect() as tx:
            return (
                tx.execute(
                    select(interviews.c.id, interviews.c.status, interviews.c.scorecard)
                    .where(
                        interviews.c.owner_id == owner,
                        interviews.c.attempt_id == attempt_id,
                        interviews.c.status.in_(("finishing", "complete", "retryable")),
                    )
                    .order_by(interviews.c.started_at.desc(), interviews.c.id.desc())
                    .limit(1)
                )
                .mappings()
                .one_or_none()
            )

    def cancel(self, owner, attempt_id, identity):
        with self.engine.begin() as tx:
            tx.execute(
                update(interviews)
                .where(
                    interviews.c.id == identity,
                    interviews.c.owner_id == owner,
                    interviews.c.attempt_id == attempt_id,
                    interviews.c.status == "active",
                )
                .values(status="cancelled")
            )

    def claim(self, owner, attempt, identity, language, turns, now, *, durable=False):
        claim_id = str(uuid.uuid4())
        snapshot = json.dumps(
            {
                "revision": attempt["revision"],
                "problem_id": attempt.get("problem_id", "quiet-window"),
                "code": attempt["code"],
                "language": language,
                "turns": turns,
            }
        )
        current_revision = (
            select(attempts.c.id)
            .where(
                attempts.c.id == attempt["id"],
                attempts.c.owner_id == owner,
                attempts.c.revision == attempt["revision"],
                attempts.c.status == "draft",
            )
            .exists()
        )
        with self.engine.begin() as tx:
            claimed = tx.execute(
                update(interviews)
                .where(
                    interviews.c.id == identity,
                    interviews.c.owner_id == owner,
                    interviews.c.attempt_id == attempt["id"],
                    interviews.c.status == "active",
                    interviews.c.expires_at > now - FINISH_GRACE_SECONDS,
                    current_revision,
                )
                .values(
                    status="finishing",
                    finish_claim_id=claim_id,
                    expires_at=now + 180,
                    snapshot=snapshot,
                )
            )
            if durable:
                if claimed.rowcount != 1:
                    return None
                tx.execute(scoring_jobs.insert().values(interview_id=identity, available_at=now))
                return claim_id, json.loads(snapshot)
            if claimed.rowcount != 1:
                # If a worker was interrupted, take over the original frozen snapshot after its lease.
                claimed = tx.execute(
                    update(interviews)
                    .where(
                        interviews.c.id == identity,
                        interviews.c.owner_id == owner,
                        interviews.c.attempt_id == attempt["id"],
                        interviews.c.status == "finishing",
                        interviews.c.expires_at <= now,
                    )
                    .values(finish_claim_id=claim_id, expires_at=now + 180)
                )
            if claimed.rowcount != 1:
                return None
            frozen = tx.execute(select(interviews.c.snapshot).where(interviews.c.id == identity)).scalar_one()
        return claim_id, json.loads(frozen)

    def retry_score(self, owner, attempt_id, identity, now):
        with self.engine.begin() as tx:
            retry = update(interviews).where(
                interviews.c.id == identity,
                interviews.c.owner_id == owner,
                interviews.c.attempt_id == attempt_id,
                interviews.c.status == "retryable",
                select(scoring_jobs.c.interview_id).where(scoring_jobs.c.interview_id == identity).exists(),
            )
            if tx.execute(retry.values(status="finishing")).rowcount != 1:
                return False
            tx.execute(
                update(scoring_jobs)
                .where(scoring_jobs.c.interview_id == identity)
                .values(attempts=0, available_at=now, claim_id=None)
            )
            return True

    def complete(self, identity, claim_id, scorecard):
        with self.engine.begin() as tx:
            updated = tx.execute(
                update(interviews)
                .where(
                    interviews.c.id == identity,
                    interviews.c.status == "finishing",
                    interviews.c.finish_claim_id == claim_id,
                )
                .values(status="complete", scorecard=json.dumps(scorecard))
            )
        return updated.rowcount == 1
