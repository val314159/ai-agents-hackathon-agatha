import os
import sqlite3
from datetime import datetime, timezone

import bottle
from mtd.lib import task_store
from mtd.lib.task_store import connect, create_task, get_task, list_tasks, normalize_state, update_task


HOST = os.environ.get("HOST", "127.0.0.1")
PORT = int(os.environ.get("PORT", "8080"))
ROOT = os.getenv("ROOT", "./public")
APP_PREFIX = os.getenv("APP_PREFIX", "/todo").rstrip("/") or "/"
PRIORITIES = ("low", "medium", "high")

app = bottle.Bottle()


def no_cache(fn=None, *a1):
    def _no_cache():
        response = bottle.response
        response.set_header("Cache-Control", "no-store, no-cache, must-revalidate, private")
        response.set_header("Pragma", "no-cache")
        response.set_header("Expires", "0")
        return None

    _no_cache()
    return lambda *a, **kw: _no_cache() or fn(*a, **kw)


def now_iso():
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


def require_json():
    payload = bottle.request.json
    if payload is None:
        raise bottle.HTTPError(400, "Expected a JSON request body.\n")
    if not isinstance(payload, dict):
        raise bottle.HTTPError(400, "Expected a JSON object.\n")
    return payload


def json_response(payload, status=200):
    bottle.response.status = status
    bottle.response.content_type = "application/json"
    return payload


def route_path(path=""):
    if APP_PREFIX == "/":
        return "/" + path.lstrip("/")
    if not path:
        return APP_PREFIX
    return f"{APP_PREFIX}/{path.lstrip('/')}"


def index_path():
    if APP_PREFIX == "/":
        return "/"
    return f"{APP_PREFIX}/"


def serve_public_text(filename):
    try:
        with open(f"{ROOT}/{filename}") as f:
            for line in f.readlines():
                yield line.replace("BUST_CACHE", f"q={now_iso()}")
    except FileNotFoundError:
        raise bottle.HTTPError(404, "File does not exist.\n")


def normalize_title(value):
    title = str(value or "").strip()
    if not title:
        raise bottle.HTTPError(400, "Task title is required.\n")
    if len(title) > 180:
        raise bottle.HTTPError(400, "Task title must be 180 characters or less.\n")
    return title


def normalize_priority(value):
    priority = str(value or "medium").strip().lower()
    if priority not in PRIORITIES:
        raise bottle.HTTPError(400, "Priority must be low, medium, or high.\n")
    return priority


def normalize_notes(value):
    notes = str(value or "").strip()
    if len(notes) > 1200:
        raise bottle.HTTPError(400, "Notes must be 1200 characters or less.\n")
    return notes


def normalize_due_at(value):
    if value in (None, ""):
        return None
    due_at = str(value).strip()
    if len(due_at) > 80:
        raise bottle.HTTPError(400, "Due date is too long.\n")
    return due_at


def payload_value(payload, *keys):
    for key in keys:
        if key in payload:
            return payload.get(key)
    return None


def normalize_duration(value):
    if value in (None, ""):
        return None
    try:
        duration = int(value)
    except (TypeError, ValueError):
        raise bottle.HTTPError(400, "Duration must be a number of minutes.\n")
    if duration <= 0:
        return None
    if duration > 60 * 24 * 30:
        raise bottle.HTTPError(400, "Duration is too long.\n")
    return duration


def normalize_graph_position(value):
    if value in (None, ""):
        return None
    if not isinstance(value, dict):
        raise bottle.HTTPError(400, "Graph position must be an object.\n")
    try:
        x = float(value.get("x"))
        y = float(value.get("y"))
    except (TypeError, ValueError):
        raise bottle.HTTPError(400, "Graph position must include numeric x and y.\n")
    if abs(x) > 100000 or abs(y) > 100000:
        raise bottle.HTTPError(400, "Graph position is out of range.\n")
    return {"x": round(x, 2), "y": round(y, 2)}


def graph_position_for_response(value):
    try:
        return normalize_graph_position(value)
    except bottle.HTTPError:
        return None


def normalize_dependency_ids(value, task_id=None):
    if value in (None, ""):
        return []
    if not isinstance(value, list):
        raise bottle.HTTPError(400, "Dependencies must be a list.\n")
    dependency_ids = []
    seen = set()
    for raw_id in value:
        dependency_id = str(raw_id or "").strip()
        if not dependency_id or dependency_id == task_id or dependency_id in seen:
            continue
        seen.add(dependency_id)
        dependency_ids.append(dependency_id)
    return dependency_ids


def normalize_dependency_relations(value, task_id=None):
    if value in (None, ""):
        return []
    if not isinstance(value, list):
        raise bottle.HTTPError(400, "Dependencies must be a list.\n")
    relations = []
    seen = set()
    for raw in value:
        if isinstance(raw, dict):
            dependency_id = str(raw.get("id") or raw.get("source_id") or raw.get("source") or "").strip()
            kind = normalize_relation_kind(raw.get("kind"))
        else:
            dependency_id = str(raw or "").strip()
            kind = "allows"
        key = (dependency_id, kind)
        if not dependency_id or dependency_id == task_id or key in seen:
            continue
        seen.add(key)
        relations.append({"id": dependency_id, "kind": kind})
    return relations


def normalize_task_id(value, label="Task"):
    task_id = str(value or "").strip()
    if not task_id:
        raise bottle.HTTPError(400, f"{label} is required.\n")
    return task_id


def normalize_relation_kind(value):
    kind = str(value or "allows").strip().lower()
    if not kind:
        kind = "allows"
    if len(kind) > 40:
        raise bottle.HTTPError(400, "Relation kind is too long.\n")
    return kind


def active_task(con, task_id):
    try:
        task = get_task(con, task_id)
    except ValueError:
        raise bottle.HTTPError(404, "Task not found.\n")
    if task.get("deleted"):
        raise bottle.HTTPError(404, "Task not found.\n")
    return task


def visible_tasks(con):
    return [task for task in list_tasks(con) if not task.get("deleted")]


def relation_payloads(task):
    return [
        {"id": rel["id"], "kind": rel.get("kind") or "allows"}
        for rel in task.get("depends_on", [])
    ]


def replace_incoming_relations(con, target_id, relations):
    update_task(con, {
        "id": target_id,
        "depends_on:replace": relations,
        "updated_at:replace": now_iso(),
    })


def allows_adjacency(tasks, skip=None):
    skip = skip or set()
    adjacency = {task["id"]: [] for task in tasks}
    for task in tasks:
        target_id = task["id"]
        for rel in task.get("depends_on", []):
            source_id = rel["id"]
            kind = rel.get("kind") or "allows"
            if kind != "allows" or (source_id, kind, target_id) in skip:
                continue
            adjacency.setdefault(source_id, []).append(target_id)
    return adjacency


def path_exists(adjacency, start_id, end_id):
    seen = set()
    stack = [start_id]
    while stack:
        task_id = stack.pop()
        if task_id == end_id:
            return True
        if task_id in seen:
            continue
        seen.add(task_id)
        stack.extend(adjacency.get(task_id, []))
    return False


def would_create_allows_cycle(con, source_id, target_id, skip=None):
    adjacency = allows_adjacency(visible_tasks(con), skip=skip)
    adjacency.setdefault(source_id, []).append(target_id)
    return path_exists(adjacency, target_id, source_id)


def tasks_response(tasks):
    return {"uuid": task_store.UUID, "tasks": tasks}


def browser_pubsub_url():
    return os.getenv("MTD_PUBSUB_BROWSER_URL") or "/ws"


@app.error(400)
@app.error(404)
@app.error(500)
@no_cache
def error_json(error):
    bottle.response.content_type = "application/json"
    body = error.body
    if isinstance(body, dict):
        return body + "\n"
    return str(body or error.status) + "\n"


@app.get(index_path())
@no_cache
def index():
    yield from serve_public_text("index.html")


@app.get(route_path("index.html"))
@no_cache
def index_html():
    yield from serve_public_text("index.html")


@app.get(route_path("todo_app.js"))
@no_cache
def todo_app_js():
    yield from serve_public_text("todo_app.js")


@app.get(route_path("favicon.ico"))
@no_cache
def favicon():
    return bottle.static_file("favicon.ico", root=ROOT)


@app.get(route_path("<path:path>"))
@no_cache
def staticfile(path):
    return bottle.static_file(path, root=ROOT)


@app.get(route_path("api/tasks"))
@no_cache
def list_tasks_route():
    with connect() as con:
        tasks = list_tasks(con)
    tasks = [task for task in tasks if not task.get("deleted")]
    order = {"high": 0, "medium": 1, "low": 2}
    tasks = sorted(
        tasks,
        key=lambda t: (
            t.get("state") == "DONE",
            t.get("deadline") or "9999",
            order.get(t.get("priority"), 3),
            t.get("title") or t["id"],
        ),
    )
    return json_response(tasks_response(tasks))


@app.get(route_path("api/pubsub-config"))
@no_cache
def pubsub_config():
    return json_response({
        "enabled": task_store.pubsub_enabled(),
        "url": browser_pubsub_url(),
        "channel": task_store.PUBSUB_CHANNEL,
        "uuid": task_store.UUID,
    })


@app.post(route_path("api/tasks"))
@no_cache
def create_task_route():
    payload = require_json()
    title = normalize_title(payload.get("title"))
    priority = normalize_priority(payload.get("priority"))
    notes = normalize_notes(payload.get("notes"))
    due_at = normalize_due_at(payload_value(payload, "deadline", "due_at"))
    duration = normalize_duration(payload.get("duration_minutes"))
    dependencies = (
        normalize_dependency_relations(payload.get("depends_on"))
        if "depends_on" in payload
        else [{"id": dependency_id, "kind": "allows"} for dependency_id in normalize_dependency_ids(payload.get("dependency_ids"))]
    )

    task_payload = {
        "title": title,
        "notes": notes,
        "state": "IDLE",
        "deadline": due_at,
        "deleted": False,
        "due_has_time": bool(payload.get("due_has_time")) if due_at else False,
        "duration_minutes": duration,
        "depends_on": dependencies,
        "priority": priority,
        "source": "todo_web.py",
        "created_at": now_iso(),
        "updated_at": now_iso(),
        "python_class": "ManualTask",
    }
    with connect() as con:
        try:
            task_id = create_task(con, task_payload)
            task = get_task(con, task_id)
        except sqlite3.IntegrityError as exc:
            raise bottle.HTTPError(400, f"Invalid dependency: {exc}\n")
    return json_response({"uuid": task_store.UUID, "task": task}, status=201)


@app.patch(route_path("api/tasks/<task_id>"))
@no_cache
def update_task_route(task_id):
    payload = require_json()
    update = {"id": task_id}
    dependencies = None
    preserve_dependency_kinds = False

    if "title" in payload:
        update["title:replace"] = normalize_title(payload.get("title"))
    if "priority" in payload:
        update["priority:replace"] = normalize_priority(payload.get("priority"))
    if "notes" in payload:
        update["notes:replace"] = normalize_notes(payload.get("notes"))
    if "deadline" in payload or "due_at" in payload:
        due_at = normalize_due_at(payload_value(payload, "deadline", "due_at"))
        update["deadline:replace"] = due_at
        update["due_has_time:replace"] = bool(payload.get("due_has_time")) if due_at else False
    if "duration_minutes" in payload:
        update["duration_minutes:replace"] = normalize_duration(payload.get("duration_minutes"))
    if "graph_position" in payload:
        update["graph_position:replace"] = normalize_graph_position(payload.get("graph_position"))
    if "depends_on" in payload:
        dependencies = normalize_dependency_relations(payload.get("depends_on"), task_id=task_id)
    if "dependency_ids" in payload:
        dependencies = [
            {"id": dependency_id, "kind": "allows"}
            for dependency_id in normalize_dependency_ids(payload.get("dependency_ids"), task_id=task_id)
        ]
        preserve_dependency_kinds = True
    if "completed" in payload:
        update["state:replace"] = "DONE" if bool(payload.get("completed")) else "IDLE"
    if "state" in payload:
        try:
            update["state:replace"] = normalize_state(payload.get("state"))
        except ValueError as exc:
            raise bottle.HTTPError(400, f"{exc}\n")

    update["updated_at:replace"] = now_iso()
    with connect() as con:
        try:
            if dependencies is not None:
                current = active_task(con, task_id)
                current_relations = relation_payloads(current)
                if preserve_dependency_kinds:
                    current_kinds = {
                        rel["id"]: rel.get("kind") or "allows"
                        for rel in current_relations
                    }
                    dependencies = [
                        {"id": rel["id"], "kind": current_kinds.get(rel["id"], "allows")}
                        for rel in dependencies
                    ]
                skip = {
                    (rel["id"], rel.get("kind") or "allows", task_id)
                    for rel in current_relations
                }
                for rel in dependencies:
                    source_id = rel["id"]
                    kind = rel.get("kind") or "allows"
                    if kind == "allows" and would_create_allows_cycle(con, source_id, task_id, skip=skip):
                        raise bottle.HTTPError(400, "Relation would create a cycle.\n")
                update["depends_on:replace"] = dependencies
            update_task(con, update)
            task = get_task(con, task_id)
        except sqlite3.IntegrityError as exc:
            raise bottle.HTTPError(400, f"Invalid dependency: {exc}\n")
        except ValueError as exc:
            if str(exc).startswith("task not found"):
                raise bottle.HTTPError(404, "Task not found.\n")
            raise bottle.HTTPError(400, f"{exc}\n")

    return json_response({"uuid": task_store.UUID, "task": task})


@app.post(route_path("api/relations"))
@no_cache
def create_relation():
    payload = require_json()
    source_id = normalize_task_id(payload.get("source_id"), "Source task")
    target_id = normalize_task_id(payload.get("target_id"), "Target task")
    kind = normalize_relation_kind(payload.get("kind"))
    if source_id == target_id:
        raise bottle.HTTPError(400, "A task cannot relate to itself.\n")

    with connect() as con:
        active_task(con, source_id)
        target = active_task(con, target_id)
        if kind == "allows" and would_create_allows_cycle(con, source_id, target_id):
            raise bottle.HTTPError(400, "Relation would create a cycle.\n")

        relations = [
            rel for rel in relation_payloads(target)
            if not (rel["id"] == source_id and rel.get("kind") == kind)
        ]
        relations.append({"id": source_id, "kind": kind})
        try:
            replace_incoming_relations(con, target_id, relations)
        except sqlite3.IntegrityError as exc:
            raise bottle.HTTPError(400, f"Invalid relation: {exc}\n")

        return json_response(tasks_response(visible_tasks(con)), status=201)


@app.patch(route_path("api/relations"))
@no_cache
def update_relation():
    payload = require_json()
    source_id = normalize_task_id(payload.get("source_id"), "Source task")
    target_id = normalize_task_id(payload.get("target_id"), "Target task")
    kind = normalize_relation_kind(payload.get("kind"))
    new_kind = normalize_relation_kind(payload.get("new_kind"))
    if source_id == target_id:
        raise bottle.HTTPError(400, "A task cannot relate to itself.\n")

    with connect() as con:
        active_task(con, source_id)
        target = active_task(con, target_id)
        skip = {(source_id, kind, target_id)}
        if new_kind == "allows" and would_create_allows_cycle(con, source_id, target_id, skip=skip):
            raise bottle.HTTPError(400, "Relation would create a cycle.\n")

        found = False
        relations = []
        for rel in relation_payloads(target):
            if rel["id"] == source_id and rel.get("kind") == kind:
                found = True
                relations.append({"id": source_id, "kind": new_kind})
            else:
                relations.append(rel)
        if not found:
            raise bottle.HTTPError(404, "Relation not found.\n")

        try:
            replace_incoming_relations(con, target_id, relations)
        except sqlite3.IntegrityError as exc:
            raise bottle.HTTPError(400, f"Invalid relation: {exc}\n")

        return json_response(tasks_response(visible_tasks(con)))


@app.delete(route_path("api/relations"))
@no_cache
def delete_relation():
    payload = require_json()
    source_id = normalize_task_id(payload.get("source_id"), "Source task")
    target_id = normalize_task_id(payload.get("target_id"), "Target task")
    kind = normalize_relation_kind(payload.get("kind"))

    with connect() as con:
        target = active_task(con, target_id)
        relations = [
            rel for rel in relation_payloads(target)
            if not (rel["id"] == source_id and rel.get("kind") == kind)
        ]
        if len(relations) == len(relation_payloads(target)):
            raise bottle.HTTPError(404, "Relation not found.\n")
        replace_incoming_relations(con, target_id, relations)
        return json_response(tasks_response(visible_tasks(con)))


@app.delete(route_path("api/tasks/<task_id>"))
@no_cache
def delete_task(task_id):
    with connect() as con:
        try:
            update_task(con, {
                "id": task_id,
                "deleted:replace": True,
                "deleted_at:replace": now_iso(),
                "updated_at:replace": now_iso(),
            })
            task = get_task(con, task_id)
        except ValueError as exc:
            if str(exc).startswith("task not found"):
                raise bottle.HTTPError(404, "Task not found.\n")
            raise bottle.HTTPError(400, f"{exc}\n")
    return json_response({"uuid": task_store.UUID, "deleted": task_id, "task": task})


@app.post(route_path("api/tasks/clear-completed"))
@no_cache
def clear_completed():
    with connect() as con:
        deleted = [
            task["id"]
            for task in list_tasks(con)
            if task.get("state") == "DONE" and not task.get("deleted")
        ]
        stamp = now_iso()
        for task_id in deleted:
            update_task(con, {
                "id": task_id,
                "deleted:replace": True,
                "deleted_at:replace": stamp,
                "updated_at:replace": stamp,
            })
    return json_response({"deleted": deleted})


if APP_PREFIX != "/":
    @app.get("/")
    @no_cache
    def root_redirect():
        return bottle.redirect(f"{APP_PREFIX}/")

    @app.get(APP_PREFIX)
    @no_cache
    def prefix_redirect():
        return bottle.redirect(f"{APP_PREFIX}/")


def main():
    bottle.run(app=app, host=HOST, port=PORT, debug=True, reloader=False)


if __name__ == "__main__":
    main()
