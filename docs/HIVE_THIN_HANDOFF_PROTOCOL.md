# Hive Thin Handoff Protocol

## Goal

Reduce double token spend between host runner and worker/model handoff.

Host should not inline long plans into every worker prompt.
Instead hand off through compact files and refs.

## Core rule

Prefer:
- `goal`
- `next_action`
- `constraints`
- `refs`
- `expected_output`

Avoid:
- long raw transcript
- full previous plan pasted inline
- repeated repo background in every worker prompt

## Recommended packet

`./.ai/plan/packet.json`

Recommended fields:
- `task_id`
- `run_id`
- `goal`
- `status`
- `owner`
- `cli`
- `model`
- `next_action`
- `constraints`
- `refs`
- `changed_files`
- `expected_output`

## Budget

Stay within existing Hive handoff rules where applicable:
- worker→worker packet < 500 words
- tier transition brief <= 100 words

## Handoff surfaces

Use these together:
- `current.md` — top-level truth
- `handoff.md` — executable handoff log
- `packet.json` — machine handoff
- `human-progress.md` — human visible run state

## Required Identity Fields

Every handoff surface that may be read by another model must record:

- `owner`
- `cli`
- `model`
- `task_id` or `run_id`
- timestamp
- status
- next action

For Markdown handoffs, put these in the top entry header or the first few lines.
For JSON packets, keep them as top-level fields.

## Ownership

One task, one owner at a time.
Do not silently take over another worker's task without recording it.

## Multi-Session Safety

`current.md` is a single top-level truth panel, not an append-only collaboration log.

If multiple sessions are active:

- only the active owner of the top-level task should overwrite `current.md`
- other sessions must write task-local status under `./.ai/plan/progress/<task-id>.md` or `.ai/runs/<run-id>/`
- all sessions may prepend to `handoff.md`, but each entry must include `agent/cli/model/task_id`
- `packet.json` should point to the currently active handoff packet or duplicate it
- task-specific packets such as `moebius-v2-packet.json` are allowed, but `packet.json` must not remain stale

If a session needs to take over `current.md`, it must record the handoff in `handoff.md` first.

Use `python3 scripts/handoff_current.py status|claim|audit` to make ownership visible. See `docs/HIVE_HANDOFF_RUNTIME_GUARD_20260425.md`.

## Validation

At handoff time include only:
- key validation results
- unresolved risk
- exact next action

Do not paste whole logs when a path is enough.
