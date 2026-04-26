# Hive Handoff Runtime Guard

Date: 2026-04-25
Status: active guidance

## Problem

Multiple Codex/Claude/Hive sessions can be open at the same time.

If every session edits `.ai/plan/current.md`, the last writer wins and earlier context can disappear.

## Answer

Use `current.md` only as single-owner top-level truth.

Use `scripts/handoff_current.py` to claim, inspect, and audit ownership.

## Standard Flow

At the start of a session:

```bash
python3 scripts/handoff_current.py status
```

If this session is taking top-level ownership:

```bash
python3 scripts/handoff_current.py claim \
  --task-id "<task-id>" \
  --owner "<agent-name>" \
  --cli "<codex|claude|hive|script>" \
  --model "<model-name>" \
  --next-action "<exact next action>"
```

After editing `.ai/plan/current.md`:

```bash
python3 scripts/handoff_current.py audit
```

If this session is only a side task:

- do not overwrite `.ai/plan/current.md`
- write `.ai/plan/progress/<task-id>.md`
- prepend `.ai/plan/handoff.md`

## How To Know Who Wrote Current

Check three places:

1. `.ai/plan/current.md` header: `Owner`, `CLI`, `Model`, `Task`, `Status`
2. `.ai/plan/current-owner.json`: latest explicit ownership claim
3. `.ai/plan/current-audit.jsonl`: claim/audit history

Command:

```bash
python3 scripts/handoff_current.py status
python3 scripts/handoff_current.py audit
```

## Limitations

This guard is not a file lock.

It cannot stop a badly behaved agent from overwriting `current.md` manually.

It can make violations visible:

- missing owner claim
- missing identity headers
- owner/CLI/model mismatch
- stale packet or stale ownership

## Rule For Future Agents

If `audit` reports `CONFLICT_OR_INCOMPLETE`, stop and inspect `handoff.md` before writing `current.md`.
