# Current Truth

Timestamp: 2026-05-05 19:49 +0800
Owner: Codex
CLI: codex
Model: GPT-5
Task: hive-tool-input-repair-20260505
Status: grouped-committed-and-validated

## Goal

Group and commit Hive bridge/tool-input and existing transport/cache leftovers without mixing unrelated concerns.

## Current Decision

Completed commits:

- `f72b27b feat(hive): repair bridged tool input shapes`
- `fb1d9b1 fix(hive): preserve anthropic-first transport intent`
- `ccf1090 fix(hive): honor executor tier assignment policy`
- `f040fff chore(hive): refresh model learning stats`

Tool input repair is now shared by Hive OpenAI bridge/proxy paths. Anthropic-first cache routing guidance and DeepSeek transport routing leftovers are committed separately. Planner executor-tier assignment and runtime model stats are also separated.

## Validation

- `npm test -- tests/openai-bridge-tool-input-repair.test.ts tests/model-proxy.test.ts` passed: 19 tests.
- `npm run build` passed.
- full `npm test` passed: 113 files / 1431 tests.
- `python3 scripts/handoff_current.py audit` passed before current refresh.

## Next Action

No immediate action required. Push only if user wants these grouped commits on remote.

## Resume Prompt

请继续 Hive bridge/tool-input 或 transport/cache 工作。先读取 `.ai/plan/packet.json`、`.ai/plan/handoff.md`、`docs/HIVE_HANDOFF_CONCURRENCY_20260425.md`。当前本地已分组提交 `f72b27b`、`fb1d9b1`、`ccf1090`、`f040fff`；若需要共享，先检查 `git status --short`，再按用户要求 push。

## Key Refs

- Canonical packet: `.ai/plan/packet.json`
- Handoff: `.ai/plan/handoff.md`
- Core code: `orchestrator/tool-input-repair.ts`, `orchestrator/openai-bridge.ts`, `orchestrator/model-proxy.ts`, `orchestrator/project-paths.ts`, `orchestrator/planner-runner.ts`
- Tests: `tests/openai-bridge-tool-input-repair.test.ts`, `tests/model-proxy.test.ts`, `tests/deepseek-transport-routing.test.ts`, `tests/planner-runner-transport.test.ts`

## Blockers / Risks

- No remaining tracked dirty files expected after this status refresh commit.
- `current.md` is single-owner top-level truth and can conflict if another session overwrites it.
- Any future cache diagnosis must still separate route/protocol issues from model-level cache weakness.

## Multi-Session Rule

- Parallel sessions should write `.ai/plan/progress/<task-id>.md` or `.ai/runs/<run-id>/...`.
- Every session may prepend `.ai/plan/handoff.md`.
- Every entry must include owner/agent, CLI, model, task id or run id, validation, risks, and next action.
- Only overwrite `current.md` after ownership claim and `scripts/handoff_current.py audit`.
