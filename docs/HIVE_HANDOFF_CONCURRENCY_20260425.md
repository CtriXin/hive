# Hive Handoff Concurrency Rules

Date: 2026-04-25
Status: active guidance

## Conclusion

`current.md` is useful, but it is not safe as a multi-session write target.

Use it as the latest top-level truth panel. Use task/run-specific files for concurrent work.

## Surfaces

| File | Role | Write Pattern |
| --- | --- | --- |
| `.ai/plan/current.md` | latest top-level truth | single owner overwrites |
| `.ai/plan/handoff.md` | append/prepend handoff history | every session may prepend |
| `.ai/plan/packet.json` | canonical machine entrypoint | active owner updates |
| `.ai/plan/<task>-packet.json` | task-specific packet | task owner updates |
| `.ai/plan/progress/<task-id>.md` | parallel task status | task owner updates |
| `.ai/runs/<run-id>/...` | run-specific durable state | run owner/runtime updates |

## Required Identity

Every handoff entry or packet must include:

- timestamp
- owner or agent
- CLI
- model
- task id or run id
- status
- next action

This lets multiple models leave useful traces without guessing who wrote what.

## Write Rules

1. Do not blindly overwrite `current.md` from a side session.
2. If you are not the active top-level owner, write `progress/<task-id>.md` and prepend `handoff.md`.
3. If you take over the top-level task, prepend a handoff entry before overwriting `current.md`.
4. If you create a task-specific packet, also update `packet.json` to point at it or duplicate the active content.
5. If `packet.json` is stale, do not trust it silently; record the stale-packet fallback in `handoff.md`.

## Runtime Guard

Use:

```bash
python3 scripts/handoff_current.py status
python3 scripts/handoff_current.py claim --task-id <id> --owner <agent> --cli <cli> --model <model> --next-action "<next>"
python3 scripts/handoff_current.py audit
```

The guard writes:

- `.ai/plan/current-owner.json`
- `.ai/plan/current-audit.jsonl`

See `docs/HIVE_HANDOFF_RUNTIME_GUARD_20260425.md`.

## Current Moebius Case

For the Moebius v2 handoff:

- canonical task packet is `.ai/plan/moebius-v2-packet.json`
- canonical worker entrypoint must also be `.ai/plan/packet.json`
- long-term product intent is `docs/MOEBIUS_LONG_TERM_VISION_20260425.md`
- boundary record is `docs/MOEBIUS_HIVE_BOUNDARY_20260425.md`

The Moebius session should read the packet, then the latest handoff entry, then `current.md`.
