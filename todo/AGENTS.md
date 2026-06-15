# Todo Agent Notes

This repo is a small Bottle todo app backed by the sibling `mtd` package.

## Repo Shape

- Server entry point: `todo_web.py`
- Browser app: `public/index.html` and `public/todo_app.js`
- Seed/example task creator: `create_todo_list.py`
- Shared task storage dependency: `mtd`, configured in `pyproject.toml` as
  `../mtd`

Do not copy task-store logic into this repo. Use `mtd.lib.task_store` for task
CRUD until `mtd` exposes a more formal public facade.

## Storage Contract

The app uses `mtd.lib.task_store`, which stores tasks in SQLite. Do not assume a
Postgres schema when changing current code.

Important task fields:

- `id`: stable task id
- `title`: required user-facing task text
- `notes`: optional details
- `state`: one of `IDLE`, `RUNNING`, `AWAITING`, `READY`, `ERROR`, `DONE`
- `deadline`: stored by `mtd`; exposed by this app as `due_at`
- `priority`: app-level metadata, one of `low`, `medium`, `high`
- `due_has_time`: app-level metadata for date-only vs date-time display
- `duration_minutes`: app-level metadata
- `graph_position`: app-level `{x, y}` hint used to keep graph nodes stable
- `deleted`: app-level soft-delete flag
- `depends_on`: incoming relations, used by the UI as blocked-by dependencies

The todo UI uses relation kind `allows`. Preserve the cycle checks in
`todo_web.py` when changing dependency behavior.

## HTTP API

Routes are mounted under `APP_PREFIX`, defaulting to `/todo`. Keep frontend API
calls relative so the app continues to work when mounted somewhere else.

Current JSON endpoints:

- `GET api/tasks`
- `POST api/tasks`
- `PATCH api/tasks/<task_id>`
- `DELETE api/tasks/<task_id>`
- `POST api/tasks/clear-completed`
- `POST api/relations`
- `PATCH api/relations`
- `DELETE api/relations`

Server errors should remain JSON/text responses that the browser can show in
`#errorBox`.

## Frontend Rules

The frontend is plain HTML and vanilla JavaScript. `public/index.html` loads
Tailwind, Lucide, Cytoscape, Dagre, and Cytoscape-Dagre from CDNs.

When changing UI behavior:

- Keep state centralized in `public/todo_app.js`.
- Preserve the three views: tasks, summary, and graph.
- Do not break the relative `api(...)` helper.
- Keep graph relation direction consistent with the server: `source_id` allows
  `target_id`.

## Local Commands

Use the commands already defined in the repo instead of inventing new startup
paths:

```bash
make web
```

Run the seed script only when intentionally creating example tasks:

```bash
uv run --env-file .env python create_todo_list.py
```

There is no dedicated test suite in this repo right now. For focused Python
changes, at least run a syntax check that does not write `.pyc` files:

```bash
python -c 'import ast, pathlib; [ast.parse(path.read_text(), filename=str(path)) for path in map(pathlib.Path, ["todo_web.py", "create_todo_list.py", "utils.py"])]'
```

## Boundaries

- Dependency setup belongs in `pyproject.toml`.
- `mtd` behavior belongs in `../mtd`.
- Do not add MemoriesDB instructions here unless this repo starts depending on
  MemoriesDB directly.
- Avoid broad cleanup targets or destructive commands when adding Makefile
  behavior.


## MemoriesDB

MemoriesDB lives at `../memoriesdb`.

3. `../memoriesdb/docs/hub-protocol.md`
6. `../memoriesdb/docs/process-readiness.md`

- Pub/sub hub: protocol documented in `../memoriesdb/docs/hub-protocol.md`
- Browser cookie auth and internal-agent auth: documented in `../memoriesdb/docs/auth-and-cookies.md`
- Process readiness: ready files documented in `../memoriesdb/docs/process-readiness.md`

Wait for the hub before opening a WebSocket:

```python
from pidwatcher import PidFileWatcher

PidFileWatcher("hub.ready").wait()
```
