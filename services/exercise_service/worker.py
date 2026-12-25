"""C-UAS C2 public training rooms. One SQLite-backed object per exercise."""
import json
import re
from urllib.parse import urlsplit

from js import Date, Object, Request, WebSocketPair
from pyodide.ffi import to_js
from workers import DurableObject, Response, WorkerEntrypoint

from edge_api import checked, dispatch
from edge_db import RoomDatabase, RoomStore, SCHEMA
from store import ExerciseError

ORIGIN = "https://cuas.insightfuldefense.com"
API = "/api/exercise/"
MAX_BYTES = 100_000
ROOM_MS = 86_400_000
HEADERS = {
    "Content-Type": "application/json",
    "Cache-Control": "private, no-store",
    "Access-Control-Allow-Origin": ORIGIN,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Max-Age": "600",
    "Vary": "Origin",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
}


def js_dict(**kwargs):
    return to_js(kwargs, dict_converter=Object.fromEntries)


def reply(data, status=200):
    return Response(json.dumps(data, separators=(",", ":")), status=status, headers=HEADERS)


def problem(error):
    return reply({"detail": error.detail}, error.status)


async def body_for(req):
    if (req.headers.get("Content-Type") or "").split(";")[0].lower().strip() != "application/json":
        raise ExerciseError(415, "Expected an application/json body")
    out = bytearray()
    if req.body:
        reader = req.body.getReader()
        while True:
            part = await reader.read()
            if part.done:
                break
            if len(out) + part.value.byteLength > MAX_BYTES:
                await reader.cancel()
                raise ExerciseError(413, "Exercise request exceeds the 100 KB limit")
            out.extend(part.value.to_py())
    try:
        data = json.loads(out.decode("utf-8"))
    except (ValueError, RecursionError):
        raise ExerciseError(400, "Invalid JSON") from None
    if not isinstance(data, dict):
        raise ExerciseError(422, "Expected a JSON object")
    return data


def auth_parts(req, path, data):
    if path == "/join" and req.method == "POST":
        token = checked("Join", data)["inviteToken"]
    elif path == "/live":
        values = (req.headers.get("Sec-WebSocket-Protocol") or "").split(",")
        if (req.headers.get("Upgrade") or "").lower() != "websocket" or req.method != "GET":
            raise ExerciseError(400, "WebSocket upgrade required")
        if len(values) != 2 or values[0].strip() != "cuas-v1" or not values[1].strip().startswith("session."):
            raise ExerciseError(401, "A participant session is required")
        token = values[1].strip()[8:]
    else:
        scheme, _, token = (req.headers.get("Authorization") or "").partition(" ")
        if scheme.lower() != "bearer":
            raise ExerciseError(401, "A participant session is required")
    if not re.fullmatch(r"[0-9a-f]{64}\.[a-zA-Z0-9_-]{43}", token):
        raise ExerciseError(401, "Invalid or expired exercise credentials")
    return token.split(".")


class Default(WorkerEntrypoint):
    async def fetch(self, request):
        try:
            return await self.route(getattr(request, "js_object", request))
        except ExerciseError as error:
            return problem(error)

    async def route(self, req):
        parsed = urlsplit(req.url)
        if not parsed.path.startswith(API) or parsed.scheme != "https":
            raise ExerciseError(404, "Unknown service")
        path = parsed.path[len(API)-1:]
        origin = req.headers.get("Origin")
        if origin != ORIGIN and (origin or path != "/health"):
            raise ExerciseError(403, "Use the C-UAS C2 exercise site")
        if req.method == "OPTIONS":
            return reply({"ok": True})
        if req.method not in ("GET", "POST"):
            raise ExerciseError(405, "Invalid HTTP method")
        if path == "/health" and req.method == "GET":
            return reply({"service": "exercise", "version": "1", "hosted": True, "canCreate": True,
                          "setupRequired": False, "realtime": "websocket", "retentionHours": 24})
        ip = req.headers.get("CF-Connecting-IP") or "unknown"
        creating = path == "/rooms" and req.method == "POST"
        limiter = self.env.CREATE_LIMIT if creating else self.env.REQUEST_LIMIT
        if not (await limiter.limit(js_dict(key=ip))).success:
            raise ExerciseError(429, "Too many requests. Wait a minute before trying again.")
        data = await body_for(req) if req.method == "POST" else None
        if creating:
            checked("NewRoom", data)
            object_id = self.env.ROOMS.newUniqueId()
            secret = ""
        else:
            route, secret = auth_parts(req, path, data)
            try:
                object_id = self.env.ROOMS.idFromString(route)
            except Exception:
                raise ExerciseError(401, "Invalid or expired exercise credentials") from None
        stub = self.env.ROOMS.get(object_id)
        if path == "/live":
            return await stub.fetch(req)
        # Use a fresh request. No client-supplied forwarding headers, session
        # secrets in URLs, or undeclared HTTP methods enter the room.
        opts = {"method": req.method, "headers": {"X-Participant": secret}}
        if req.method == "POST":
            opts["body"] = json.dumps(data)
        return await stub.fetch(Request.new(req.url, js_dict(**opts)))


class ExerciseRoom(DurableObject):
    async def fetch(self, request):
        req = getattr(request, "js_object", request)
        parsed = urlsplit(req.url)
        path = parsed.path[len(API)-1:]
        creating = req.method == "POST" and path == "/rooms"
        storage = self.ctx.storage
        sql = storage.sql
        data = json.loads(await req.text()) if req.method == "POST" else None
        if creating:
            deadline = Date.now() + ROOM_MS
            await storage.setAlarm(deadline)
        else:
            if not sql.exec("SELECT 1 FROM sqlite_master WHERE type='table' AND name='lifetime'").toArray().length:
                return reply({"detail": "This exercise is unavailable or expired"}, 401)
            if Date.now() >= sql.exec("SELECT deadline FROM lifetime").one().deadline:
                return reply({"detail": "This exercise has expired"}, 401)
        token = auth_parts(req, path, data)[1] if path == "/live" else req.headers.get("X-Participant")
        database = RoomDatabase(sql)
        result = []
        errors = []

        def transact():
            # Preserve Python exception information across the JS callback.
            try:
                if creating:
                    for statement in SCHEMA:
                        sql.exec(statement)
                    sql.exec("INSERT INTO lifetime VALUES (?)", deadline)
                result.append(dispatch(RoomStore(database), req.method, path, parsed.query, data, token))
            except ExerciseError as error:
                errors.append(error)
                raise

        try:
            storage.transactionSync(transact)
        except Exception:
            if errors:
                return problem(errors[0])
            raise
        payload, status = result[0]
        if status == 101:
            client, server = WebSocketPair.new().object_values()
            self.ctx.acceptWebSocket(server)
            server.send("ready")
            return Response(None, status=101, web_socket=client, headers={"Sec-WebSocket-Protocol": "cuas-v1"})
        if database.changed:
            for socket in self.ctx.getWebSockets():
                try:
                    socket.send("changed")
                except Exception:
                    pass  # A disconnected peer catches up using its last cursor.
        for key in ("token", "inviteToken"):
            if key in payload:
                payload[key] = self.ctx.id.toString() + "." + payload[key]
        return reply(payload, status)

    async def webSocketMessage(self, ws, message):
        ws.close(1008, "Notifications only")

    async def webSocketClose(self, ws, code, reason, was_clean):
        if code != 1006:
            ws.close()

    async def webSocketError(self, ws, error):
        ws.close(1011, "Reconnect")

    async def alarm(self, *args):
        for socket in self.ctx.getWebSockets():
            try:
                socket.close(1000, "Room expired")
            except Exception:
                pass
        await self.ctx.storage.deleteAll()
