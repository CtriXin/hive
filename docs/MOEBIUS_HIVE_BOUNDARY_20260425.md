# Moebius / Hive Boundary Handoff

Date: 2026-04-25
Owner: Codex reviewer-c
Status: handoff for Moebius P0 session

## Conclusion

Moebius should become the autopilot shell. Hive should stay the executor/router layer.

Do not keep pushing planning, product-level autonomy, final done judgment, SCMP release policy, and issue closure into Hive. That makes Hive too important and too unfocused.

## Current Decision

Use this split:

| Layer | Responsibility |
| --- | --- |
| Moebius | State machine, stop/go policy, run ledger, HumanGate, final report |
| Pilot | Expensive plan generation and multi-model pressure loop |
| Atlas | Domain/project/history/context lookup through issue-tracking and local indices |
| Hive | Task execution, model routing, fallback, worker repair attempts |
| Argus | Scope/done authority, closure audit, repair ticket generation |
| SCMP Ops | Branch/deploy/online verification |
| Issue Recorder | Durable worklog, evidence paths, issue closure |

## Hive's Future Role

Hive should optimize for:

- capability-aware routing
- fallback and rate-limit resilience
- fresh-session worker isolation
- compact task context packs
- execution progress visibility
- repair task dispatch
- model benchmark feedback loop

Hive should not own:

- the final product-level definition of done
- production deploy approval policy
- broad natural-language goal decomposition across systems
- issue-tracking closure authority
- infinite multi-agent discussion

## Why This Matters

The thenexuslife run proved the core point:

- The website work eventually passed.
- The issue record still had `Status=in progress` and TODO placeholders.
- So "execution succeeded" and "operation is complete" are different states.

Hive is good at execution and fallback. Argus/Moebius must decide whether the whole operation is complete.

## P0 Golden Path

First Moebius P0 fixture:

```text
thenexuslife.com
Add 5 category blogs from source HTML.
Do not change homepage.
Remove source hyperlink sentences.
Deploy and verify production.
Close issue with evidence.
```

Known artifacts:

- Issue: `/Users/xin/issue-tracking/issues/ptc-intention-information/thenexuslife-add-five-blogs-20260424/issue.md`
- Evidence: `/Users/xin/issue-tracking/playwright/ptc-intention-information/1.0.6.6/thenexuslife-add-five-blogs-20260424/`
- Repo: `/Users/xin/ptc-intention-information`
- Branch: `1.0.6.6`
- Commit: `8a7af49`
- Deploy version: `20260424-1.0.6.6.2`

## What Moebius Must Prove

Moebius is useful only if it can run this sequence with minimal human interruption:

1. derive intent from messy user message and screenshots/files
2. use Atlas to resolve domain -> project -> repo -> issue history
3. ask Pilot for a detailed, bounded, testable plan
4. send small execution slices to Hive
5. verify locally
6. trigger HumanGate only for production deploy or true redlines
7. deploy through SCMP Ops
8. verify production matrix
9. close issue record with no TODO placeholders
10. let Argus return final `PASS`

## Hive Work Items Later

These belong in Hive after Moebius P0 spec is landed:

- support two fallback workers per task slice
- expose rate-limit/provider failure class clearly in task ledger
- make worker context packs file-ref based instead of transcript-heavy
- record model/fallback/retry reason for each slice
- provide machine-readable execution result for Argus
- avoid treating reviewer/model score benchmark as final product truth

## Immediate Next Session

Open a new session in:

```text
/Users/xin/auto-skills/CtriXin-repo/moebius
```

Then run:

```bash
bash /tmp/moebius_v2_rebuild.sh
git status --short
git diff --stat
```

After that, inspect:

- `README.md`
- `SKILL.md`
- `docs/00-background-and-user-intent.md`
- `docs/02-system-architecture.md`
- `docs/04-contracts.md`
- `docs/10-p0-golden-path-thenexuslife.md`
- `docs/13-new-session-brief.md`
- `OPUS_REVIEW_BRIEF.md`

Do not start coding the runner until the spec diff looks correct.

Important update: the user does not want to manually run these commands. In the new Moebius session, the agent should run the rebuild and Opus-feedback scripts itself.

Use this prompt file as the startup handoff:

```text
/tmp/moebius_v2_new_session_prompt.md
```

## v2 Rebuild Note

The old Moebius content is now treated as historical v1 base. The v2 script backs it up under `.ai/backups/` and rebuilds the repo content around the autopilot shell design.

Canonical script for the new session:

```text
/tmp/moebius_v2_rebuild.sh
```

## Opus Review Synthesis

Opus reviewed the v2 direction and did not reject the architecture. Accepted changes:

- P0 must not freeze a strict state enum; use flexible `ledger.jsonl` events first.
- `Atlas` should be an internal context lookup phase / `atlas_resolve()` function for now.
- `Argus` should split into `argus_preflight()` and `argus_final_audit()`.
- HumanGate should add first-write-to-new-repo and quantified cost thresholds.
- Add P0.5 status prototype before full runner.
- P0 audit must test both `REPAIR` and `PASS`.

Apply this after the v2 rebuild:

```bash
bash /tmp/moebius_v2_apply_opus_feedback.sh
```

The new session agent should apply it directly, then proceed to the deterministic `scripts/moebius_run.py audit` prototype if the docs are consistent.

Also install the long-term user intent and product north-star document:

```bash
bash /tmp/moebius_v2_add_long_term_vision.sh
```

Canonical source in Hive:

```text
docs/MOEBIUS_LONG_TERM_VISION_20260425.md
```
