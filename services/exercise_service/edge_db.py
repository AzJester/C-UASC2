"""Synchronous SQLite bridge for a single Cloudflare exercise object.

The store uses the same SQL, checks and event projection on both hosts.
Only an authenticated HTTP request may trigger transitions. One transaction
wraps the entire dispatch on the hosted runtime.
"""
import base64
from contextlib import contextmanager

if __package__:
    from .store import Store
else:
    from store import Store

SCHEMA = (
    "CREATE TABLE rooms (id TEXT PRIMARY KEY, state TEXT NOT NULL)",
    "CREATE TABLE sessions (token_hash TEXT PRIMARY KEY, room_id TEXT NOT NULL REFERENCES rooms(id),"
    "participant_id TEXT NOT NULL, expires_at TEXT NOT NULL)",
    "CREATE TABLE invitations (token_hash TEXT PRIMARY KEY, room_id TEXT NOT NULL REFERENCES rooms(id),"
    "name TEXT NOT NULL, role TEXT NOT NULL, expires_at TEXT NOT NULL, used_at TEXT)",
    "CREATE TABLE events (seq INTEGER PRIMARY KEY AUTOINCREMENT, room_id TEXT NOT NULL REFERENCES rooms(id),"
    "event TEXT NOT NULL, state_after TEXT NOT NULL)",
    "CREATE INDEX events_by_room ON events(room_id, seq)",
    "CREATE TABLE lifetime (deadline INTEGER NOT NULL)",
)


class Result:
    def __init__(self, rows, lastrowid=None):
        self.rows = rows
        self.lastrowid = lastrowid

    def fetchone(self):
        return next(iter(self.rows), None)

    def __iter__(self):
        return iter(self.rows)


class RoomDatabase:
    """Bind values separately. Encode compressed history as ASCII for the JS boundary."""
    def __init__(self, sql):
        self.sql = sql
        self.changed = False

    def execute(self, statement, params=()):
        insert = statement.startswith("INSERT INTO events(")
        if insert:
            statement += " RETURNING seq"
            params = (*params[:-1], base64.b64encode(params[-1]).decode("ascii"))
        cursor = self.sql.exec(statement, *params)
        rows = cursor.toArray().to_py()
        if insert:
            self.changed = True
            return Result([], rows[0]["seq"])
        if statement.startswith("SELECT COUNT(*)"):
            return Result([tuple(row.values()) for row in rows])
        for row in rows:
            if "state_after" in row:
                row["state_after"] = base64.b64decode(row["state_after"])
        return Result(rows)


class RoomStore(Store):
    def __init__(self, db):
        self.db = db
        self.session_hours = 24

    @contextmanager
    def transaction(self):
        # The enclosing storage.transactionSync rolls back failed writes.
        yield self.db
