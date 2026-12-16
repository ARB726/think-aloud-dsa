import json
import uuid
from datetime import datetime, timezone

from sqlalchemy import (
    Column,
    ForeignKey,
    Index,
    Integer,
    MetaData,
    String,
    Table,
    Text,
    create_engine,
    inspect,
    select,
    update,
)

metadata = MetaData()
attempts = Table(
    "attempts",
    metadata,
    Column("id", String, primary_key=True),
    Column("owner_id", String, nullable=False, index=True),
    Column("problem_id", String, nullable=False),
    Column("language", String, nullable=False, server_default="python3"),
    Column("problem_version", String, nullable=False),
    Column("rubric_version", String, nullable=False),
    Column("topic_ids", Text, nullable=False),
    Column("status", String, nullable=False),
    Column("revision", Integer, nullable=False),
    Column("code", Text, nullable=False),
    Column("transcript", Text, nullable=False),
    Column("created_at", String, nullable=False),
    Column("updated_at", String, nullable=False),
)
# Transactional local evidence adapter. PR 2 can move immutable envelopes to DynamoDB.
events = Table(
    "draft_events",
    metadata,
    Column("id", String, primary_key=True),
    Column("attempt_id", String, nullable=False, index=True),
    Column("revision", Integer, nullable=False),
    Column("kind", String, nullable=False),
    Column("elapsed_ms", Integer, nullable=False),
    Column("payload", Text, nullable=False),
)
interviews = Table(
    "live_interviews",
    metadata,
    Column("id", String, primary_key=True),
    Column("attempt_id", ForeignKey("attempts.id", ondelete="CASCADE"), nullable=False, index=True),
    Column("owner_id", String, nullable=False),
    Column("status", String, nullable=False),
    Column("started_at", Integer, nullable=False),
    Column("expires_at", Integer, nullable=False),
    Column("finish_claim_id", String),
    Column("snapshot", Text),
    Column("scorecard", Text),
)
scoring_jobs = Table(
    "interview_scoring_jobs",
    metadata,
    Column("interview_id", ForeignKey("live_interviews.id", ondelete="CASCADE"), primary_key=True),
    Column("available_at", Integer, nullable=False, index=True),
    Column("claim_id", String),
    Column("attempts", Integer, nullable=False, server_default="0"),
    Column("sample_result", Text),
    Column("rubric_result", Text),
)
active_interviews = interviews.c.status == "active"
Index(
    "uq_live_interviews_active_owner",
    interviews.c.owner_id,
    unique=True,
    sqlite_where=active_interviews,
    postgresql_where=active_interviews,
)


class Store:
    def __init__(self, url):
        self.engine = create_engine(
            url, hide_parameters=True, connect_args={"check_same_thread": False} if "sqlite" in url else {}
        )
        if "sqlite" in url:
            metadata.create_all(self.engine)
            with self.engine.begin() as tx:
                columns = inspect(tx).get_columns("attempts")
                if not any(column["name"] == "language" for column in columns):
                    tx.exec_driver_sql(
                        "ALTER TABLE attempts ADD COLUMN language TEXT NOT NULL DEFAULT 'python3'"
                    )

    def create(self, owner, problem, *, attempt_id=None, code=None, transcript="", language="python3"):
        now = datetime.now(timezone.utc).isoformat()
        row = dict(
            id=attempt_id or str(uuid.uuid4()),
            owner_id=owner,
            problem_id=problem["id"],
            language=language,
            problem_version=problem["version"],
            rubric_version=problem["rubric_version"],
            topic_ids=json.dumps(problem["topic_ids"]),
            status="draft",
            revision=0,
            code=problem["starter"] if code is None else code,
            transcript=transcript,
            created_at=now,
            updated_at=now,
        )
        with self.engine.begin() as tx:
            tx.execute(attempts.insert().values(**row))
        return row

    def get(self, owner, attempt_id):
        with self.engine.connect() as tx:
            row = (
                tx.execute(select(attempts).where(attempts.c.id == attempt_id, attempts.c.owner_id == owner))
                .mappings()
                .first()
            )
            return dict(row) if row else None

    def list(self, owner):
        with self.engine.connect() as tx:
            return [
                dict(r)
                for r in tx.execute(
                    select(attempts)
                    .where(attempts.c.owner_id == owner)
                    .order_by(attempts.c.created_at.desc())
                ).mappings()
            ]

    def save(self, owner, attempt_id, revision, code, transcript):
        with self.engine.begin() as tx:
            changed = tx.execute(
                update(attempts)
                .where(
                    attempts.c.id == attempt_id,
                    attempts.c.owner_id == owner,
                    attempts.c.revision == revision,
                    attempts.c.status == "draft",
                )
                .values(
                    code=code,
                    transcript=transcript,
                    revision=revision + 1,
                    updated_at=datetime.now(timezone.utc).isoformat(),
                )
            )
            if changed.rowcount != 1:
                return False
            self.event(tx, attempt_id, revision + 1, "draft.saved", {"code": code, "transcript": transcript})
        return True

    def event(self, tx, attempt_id, revision, kind, payload):
        created = tx.execute(select(attempts.c.created_at).where(attempts.c.id == attempt_id)).scalar_one()
        elapsed = int((datetime.now(timezone.utc) - datetime.fromisoformat(created)).total_seconds() * 1000)
        event_id = str(uuid.uuid4())
        tx.execute(
            events.insert().values(
                id=event_id,
                attempt_id=attempt_id,
                revision=revision,
                kind=kind,
                elapsed_ms=elapsed,
                payload=json.dumps(payload),
            )
        )
        return {
            "event_id": event_id,
            "partition_key": f"ATTEMPT#{attempt_id}",
            "sort_key": f"{elapsed:015d}#{event_id}",
            "revision": revision,
        }
