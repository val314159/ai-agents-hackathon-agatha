# Potential Problems

## Push-To-Talk Voice Turns Sometimes Disappear

Observed symptom: the Hold To Talk button works, but occasionally a spoken turn
does not appear to reach the system.

This is about the push-to-talk path:

```text
browser PTT
  -> vrec-in::<session_id>
  -> voicerec.py
  -> sup-in
  -> sup.py
  -> llm6-in
  -> llm8.py
```

### Likely Miss Paths

1. Browser PTT down can be ignored by the turn machine.

   In `../aif/html/a/turnmachine.js`, `PTT_BUTTON_DOWN` only starts capture in
   selected states. If the machine is still in `CAPTURING_USER_UTTERANCE` or an
   unexpected stale state, the UI can look pressed while no `start_capturing`
   command is emitted.

2. Browser PTT up does not immediately finalize STT.

   In `../aif/html/a/voiceRecog.js`, `stopStreaming()` only sets
   `isPostRolling = true`. The actual backend `stop` control is sent later from
   `_onaudioprocess()` after one more audio callback. If the callback is delayed
   or does not fire, finalization can be delayed or lost.

3. There is no real preroll.

   `voiceRecog.js` has TODOs for preroll/ring buffering. Today
   `startStreaming()` sends the most recent chunk, but not a robust rolling
   prebuffer. Fast speech immediately after pressing PTT can lose leading audio.

4. Empty STT final transcripts are silently dropped.

   In `../aif/src/aif/agents/voicerec.py`, `queue_active_packet()` creates a
   `sup-in` packet only when final text is non-empty. If Pulse STT produces
   partials but no final text, no authoritative turn reaches `sup.py`.

5. Stop without active turn is ignored.

   In `voicerec.py`, `stop_active_turn()` logs and returns when `active_q` is
   `None`. If the start control was missed, routed wrong, or rejected because
   backend mode was not active, release/finalize cannot recover the turn.

6. PTT mode restore can race with finalization.

   `../aif/html/a/application.js` restores the previous conversation mode
   immediately on PTT release. In `voicerec.py`, leaving `active` can abort the
   active turn. Since finalization currently waits for a later audio callback,
   a restore-to-idle/sleep control may arrive before final STT is complete.

7. LLM requests are canceled per `(uuid, conversation)`.

   In `../aif/src/aif/agents/llm8.py`, each new request for the same
   `(uuid, conversation)` kills the previous generation greenlet. This is useful
   for interruption, but prefill and final requests should be checked so
   speculative work cannot cancel a real turn unexpectedly.

8. Raw browser audio/control sends are fire-and-forget.

   `../aif/html/a/pubSubApp.js` only sends raw frames when the websocket is
   currently open. If the socket is reconnecting during PTT, audio frames or
   start/stop controls are dropped rather than buffered.

### Most Likely Causes

The strongest current suspect is the combination of:

- release does not send `stop` immediately;
- release restores the previous conversation mode immediately;
- backend mode changes can abort active capture.

That creates a race where the user releases PTT, the browser restores idle/sleep,
and `voicerec.py` aborts before the deferred stop/final transcript completes.

### Possible Fixes

1. Send the `stop` control immediately in `VoiceRecog.stopStreaming()`, then send
   any postroll audio separately.

2. Delay restoring the previous conversation mode until the active STT turn has
   finalized, or mark the restore as PTT cleanup so `voicerec.py` does not abort
   the active turn.

3. Add explicit debug events for:

   - PTT down received
   - `start` control sent
   - first audio frame sent
   - PTT up received
   - `stop` control sent
   - STT final transcript received
   - `sup-in` final turn emitted
   - empty final transcript dropped

4. Add a real preroll ring buffer of roughly 500-1000 ms and flush it after the
   `start` control.

5. Have `voicerec.py` publish/log a structured diagnostic when an active turn
   finishes with no final transcript.

6. Revisit `llm8.py` cancellation so prefill requests cannot kill authoritative
   final turns.

7. Consider buffering critical raw control packets during websocket reconnect,
   or at least surfacing a visible "voice websocket disconnected" state before
   accepting PTT.
