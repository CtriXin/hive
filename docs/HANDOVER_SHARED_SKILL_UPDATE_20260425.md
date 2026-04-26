# Shared Handover Skill Update

Date: 2026-04-25
Status: pending install outside current sandbox

## Conclusion

The `handover` skill should carry the same execution handoff rules as Hive, but generalized for every repo/session.

This is not only a Hive concern. Any Codex/Claude/Hive/script execution that uses `.ai/plan/*` needs:

- identity fields
- top-level current ownership
- side-session progress files
- packet freshness
- handoff writeback
- auditability

## Current Limitation

This session cannot write:

```text
/Users/xin/auto-skills/shared-skills/handover
```

So the install script was generated at:

```text
/tmp/handover_apply_global_execution_rules.sh
```

Run it from a session with write access.

## What The Script Installs

- Updates `SKILL.md` so `handover` applies to all execution-related work, not only Hive.
- Updates `README.md` and `CLAUDE.md`.
- Adds `references/concurrency-ownership.md`.
- Adds generic `scripts/handover_current.py`.
- Updates templates for `current.md`, `handoff.md`, `packet.json`, and `progress/<id>.md`.

## Required Runtime Rule

From any project root:

```bash
python3 /Users/xin/auto-skills/shared-skills/handover/scripts/handover_current.py status --root .
python3 /Users/xin/auto-skills/shared-skills/handover/scripts/handover_current.py claim --root . --task-id <id> --owner <agent> --cli <cli> --model <model> --next-action "<next>"
python3 /Users/xin/auto-skills/shared-skills/handover/scripts/handover_current.py audit --root .
```

## Multi-Session Rule

- `current.md` is single-owner top-level truth.
- Side sessions write `progress/<task-id>.md`.
- Every session prepends `handoff.md`.
- Every entry records timestamp, agent, CLI, model, task/run id, status, and next action.
- `packet.json` must not stay stale if it is the canonical read entrypoint.

## Next Action

Run:

```bash
bash /tmp/handover_apply_global_execution_rules.sh
bash /tmp/handover_apply_document_style_rules.sh
```

Then validate:

```bash
python3 /Users/xin/auto-skills/shared-skills/handover/scripts/handover_current.py status --root /Users/xin/auto-skills/CtriXin-repo/hive
```

## Durable Narrative Docs

The user clarified that future docs should not only be Hive-triggered compact handoffs.

The shared `handover` skill should also guide agents to write durable narrative docs when preserving:

- long-term user intent
- architecture and module boundaries
- current pain points
- unfinished capabilities
- HumanGate rules
- constraints and limitations
- proof strategy
- staged roadmap
- things future LMs must not forget

Canonical style doc in Hive:

```text
docs/HANDOVER_DOCUMENT_STYLE_20260425.md
```

Installer:

```text
/tmp/handover_apply_document_style_rules.sh
```

## Copy-Safe Commands

The user also identified that long absolute-path commands are often copied with broken line wraps.

Future agents should follow:

```text
docs/COPY_SAFE_COMMANDS_20260425.md
```

The user then clarified an even stronger rule: do not output internal validation CLI commands unless necessary. Agents should run guard/status/audit checks themselves and report outcomes.

Canonical policy:

```text
docs/USER_FACING_COMMAND_POLICY_20260425.md
```

Shortcut installer:

```text
/tmp/install_handover_shortcuts.sh
```
