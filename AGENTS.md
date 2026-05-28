# AGENTS.md - Hive

Always respond in Simplified Chinese to the user. Keep technical terms in English.

## Handoff Rules

Before working on Hive coordination, Moebius handoff, `.ai/plan/*`, or multi-session state:

1. Read `.ai/plan/packet.json`.
2. Read `.ai/plan/handoff.md`.
3. Read `.ai/plan/current.md`.
4. Read `docs/HIVE_HANDOFF_CONCURRENCY_20260425.md`.

## Current Ownership

`current.md` is not concurrency-safe.

Rules:

- Only the active top-level owner may overwrite `.ai/plan/current.md`.
- Side sessions must write `.ai/plan/progress/<task-id>.md` or `.ai/runs/<run-id>/...`.
- Every session may prepend `.ai/plan/handoff.md`.
- Every handoff entry must include `agent`, `cli`, `model`, `task_id` or `run_id`, validation, risk, and next action.
- If taking over top-level ownership, record it in `.ai/plan/handoff.md` first.

## Runtime Guard

Use the guard before and after touching `current.md`:

```bash
python3 scripts/handoff_current.py status
python3 scripts/handoff_current.py claim --task-id <id> --owner <agent> --cli <cli> --model <model> --next-action "<next>"
python3 scripts/handoff_current.py audit
```

If `audit` reports a possible conflict, do not overwrite `current.md` until the handoff history is checked.

## Route Diagnostic Rules

When diagnosing Hive channel, provider, router, or GPT dispatch issues:

- Do not conclude a channel is unusable from `curl` / raw HTTP probes against `127.0.0.1` inside Codex, Claude, or sandboxed sessions. Local tunnel probes can be blocked by the session sandbox while Hive/MMS dispatch still works.
- Separate three layers: config resolution, health ping, and real dispatch. Static routing can prove which provider Hive will choose; only Hive MCP `dispatch_single` or an equivalent Hive worker run proves end-to-end dispatch.
- `crs-oracle-gpt` is an MMS display name. The Hive provider id is `uscrsopenai`; use `uscrsopenai` in `model_channel_map`.
- Do not generalize stale mappings for blacklisted or inactive models into an active outage. Check the active tier models first.
- The Hive repo local `.hive/config.json` should normally stay `{}` so this repo does not override `/Users/xin/.hive/config.json` during self-tests.
- Do not give the user long diagnostic command blocks. Run internal checks directly and report the result.

## Protocol / Cache Rules

For dual-protocol or cache-sensitive routes:

- do not treat `Anthropic /v1/messages` and `OpenAI /v1/chat/completions` as interchangeable
- if upstream routing intent is `Anthropic-capable`, preserve that intent through Hive dispatch instead of silently flattening it to `chat/completions`
- low cache is not enough to prove sticky failure or provider failure; first verify the actual request path
- when investigating cache regressions, separate `route/protocol` problems from `model-level` cache weakness

Detailed policy: `docs/HIVE_ANTHROPIC_FIRST_CACHE_GUARDRAIL_20260427.md`.

Detailed policy: `docs/HIVE_ROUTE_DIAGNOSTIC_POLICY_20260425.md`.

## MMS Config Source

- When `MMS_CONFIG_ROOT`, `HIVE_MMS_BUNDLE`, or `MMS_MODEL_REGISTRY_BUNDLE` selects an MMS v2 bundle, Hive must read `generated/model-registry.latest-approved.json` first, verify manifest file hashes, and use only manifest-referenced generated routes/lineup/policy/provider-profile data.
- Selected v2 bundles fail closed on missing manifest, wrong schema, missing files, path escape, or hash mismatch; do not silently fall back to stable `~/.config/mms`, root legacy route files, SQLite, or global OAuth state.
- `MMS_CONFIG_DIR` remains legacy-compatible unless it contains a generated latest-approved manifest; no selected v2 root keeps the existing `~/.config/mms/model-routes.json` compatibility path.

## Moebius

For Moebius v2 work, the current packet is `.ai/plan/packet.json`, with task-specific detail in `.ai/plan/moebius-v2-packet.json`.

The long-term product intent is `docs/MOEBIUS_LONG_TERM_VISION_20260425.md`.

Unless the user changes or adds functionality, default top-level control stays with the Mobius/Moebius supervisor.
