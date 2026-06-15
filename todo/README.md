# Todo

A small Bottle web app for the local Postgres-backed todo workflow.

Run it with:

```bash
make web
```

Then open:

```text
http://127.0.0.1:8080/todo/
```

If you need a different mount point, set `APP_PREFIX` before starting the app.
The default is `/todo`.

The app uses the existing `workflows` and `tasks` tables, creates the todo
workflow row if needed, and stores todo fields in `tasks.meta`.
