# Process Readiness

MemoriesDB services use `pidwatcher` ready files so dependent processes can
wait for upstream services.

## Ready Files

Known ready files:

```text
hub.ready
dbs.ready
```

`hub.ready` is written after the hub binds its WebSocket server.

`dbs.ready` is written by `dbs6` after it receives the hub initialize message.

The LLM service currently waits for `hub.ready` and `dbs.ready`; it does not
write a separate ready file.

## Wait For The Hub

```python
from pidwatcher import PidFileWatcher

PidFileWatcher("hub.ready").wait()
```

## Wait For Hub And DB Service

```python
from pidwatcher import PidFileWatcher

PidFileWatcher("hub.ready", "dbs.ready").wait()
```

## Service Startup Order

The `Procfile` starts all processes together. Service code handles ordering:

```text
hub   writes hub.ready
dbs6  waits for hub.ready, then writes dbs.ready
llm6  waits for hub.ready and dbs.ready
```

For external agents, wait for `hub.ready` before opening a hub WebSocket. Wait
for both `hub.ready` and `dbs.ready` before sending DB service commands.

