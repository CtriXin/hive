# Moebius Long-Term Vision And User Intent

Date: 2026-04-25
Owner: Codex reviewer-c
Status: canonical long-term handoff for Moebius v2+

## Executive Summary

Moebius is meant to become the user's personal autopilot system.

The final goal is not "another agent prompt" and not "a prettier Hive". The final goal is:

```text
The user states a real-world goal once.
Moebius finds the right project and context.
Moebius plans deeply enough to avoid drift.
Moebius executes through existing skills and model workers.
Moebius repairs routine failures without asking.
Moebius asks only at true HumanGate boundaries.
Moebius deploys/verifies/records evidence.
Moebius proves completion through Argus.
Moebius returns a concise final result.
```

The key product promise is:

```text
One goal in. Verified result out. Minimal human interruption. Recoverable state. Durable evidence.
```

## Why This Project Exists

The user already has many useful pieces:

- `Hive` can route tasks to multiple models and fallbacks.
- `Pilot` can create stronger plans through careful planning and multi-model pressure.
- `SCMP Ops` can handle company domain/service lookup, release branches, deploys, and production verification.
- `Issue Recorder` can keep evidence and issue history under `/Users/xin/issue-tracking`.
- Benchmarks can help decide which models are suitable for planner, executor, reviewer, challenger, writer, debug, and fallback roles.
- Project/issue records are slowly becoming a local context index for all work on the computer.

The current missing layer is the system that turns these capabilities into one coherent, autonomous loop.

Without Moebius, the user still has to:

- decide what tool/skill should run next
- confirm steps that are obvious
- manually reconnect broken sessions
- read long agent output to determine whether the agent is actually done
- manually decide whether deploy verification is enough
- manually close issue records and evidence trails
- manually preserve context across Codex/Claude/Hive sessions

Moebius exists to remove that orchestration burden.

## User's Original And Continuing Vision

The user wants a system where a simple instruction like this is enough:

```text
thenexuslife.com 每个主题加一篇博客，主页不变，发版并验证。
```

The system should then:

1. identify the domain
2. resolve the service and repo
3. find existing issue/context history
4. understand the requested change
5. plan the full path
6. split execution into bounded tasks
7. use Hive/model fallback for execution
8. run local verification
9. ask the human only before production deploy or another true gate
10. deploy through SCMP Ops
11. verify production
12. archive Playwright/screenshots/logs
13. close the issue record
14. decide whether the task is really done
15. report only the useful final result

The eventual product should be triggerable from an IM platform or other lightweight interface, not only from a terminal.

The user should not need to sit in front of the machine and keep nudging the agent through obvious steps.

## What "Autopilot" Means Here

Autopilot does not mean reckless full autonomy.

It means:

- continue through reversible, in-scope, routine steps
- retry and fallback on common tool/model failures
- keep durable state so session loss is not fatal
- stop only when the next action has real external blast radius
- always leave enough evidence for another model or human to audit the run

Autopilot must be bounded by contracts, not by constant human confirmation.

## Core Modules

### Moebius

Moebius is the shell and state coordinator.

It owns:

- run lifecycle
- phase progression
- durable ledger
- HumanGate policy
- final report
- coordination between existing systems

Moebius should not absorb every other module's logic.

### Pilot

Pilot is the planning brain.

This is the place where the user explicitly allows token spend.

Pilot should be the most complete and careful phase because a strong plan reduces execution drift.

Pilot should:

- distill the user's messy chat context
- preserve user intent
- identify constraints and non-goals
- use multi-model pressure when risk justifies it
- produce an execution-ready plan
- define verification, debug, rollback, and evidence requirements

Planning is the one phase where "slightly wasting tokens" is acceptable if it materially improves reliability.

### Context Lookup / Atlas

`Atlas` is the concept for context lookup, but for P0/P1 it should stay an internal Moebius phase or function, such as `atlas_resolve()`.

It should:

- map domain or keywords to project/repo/service
- query `/Users/xin/issue-tracking`
- inspect local repo facts
- find previous related work
- pass bounded context to Pilot and Hive

If this grows large, it can later become a standalone module.

### Hive

Hive is the execution and model routing layer.

Hive should:

- execute small bounded tasks
- pick suitable models
- use fallback workers
- handle provider/rate-limit failure
- return machine-readable task results

Hive should not:

- define final product done
- own production approval policy
- become the whole autopilot shell
- run infinite discussion loops

### Argus

Argus is the judgment layer.

Argus has two separate entrypoints:

- `argus_preflight()` checks whether the plan is bounded, testable, and safe before execution.
- `argus_final_audit()` checks whether the completed work is actually done, in scope, verified, and recorded.

Argus should be colder than the executor.

If a website looks correct but the issue record is stale, Argus should say `REPAIR`, not `PASS`.

### SCMP Ops

SCMP Ops owns production operations:

- service lookup
- release branch policy
- deploy
- pipeline watch
- production verification
- rollout/cache failure lessons

Moebius should call SCMP Ops, not reimplement it.

### Issue Recorder

Issue Recorder owns durable history:

- issue state
- work timeline
- source context
- evidence paths
- closure fields
- future handoff context

Moebius is not done until Issue Recorder is closed correctly.

## Current Pain Points

### 1. Human Is Still The Orchestrator

Today the user still has to decide:

- what phase comes next
- whether a plan is enough
- whether to run deploy
- whether verification is enough
- whether the issue should be closed
- whether a broken session needs manual continuation

Moebius should take over these routine orchestration decisions.

### 2. Too Many Confirmations

Current agent flows often ask questions when they should continue.

This causes:

- broken momentum
- user fatigue
- extra context switching
- increased chance that the user becomes the real planner again

Moebius should ask only at true HumanGate boundaries.

### 3. Execution Can Look Done While Operation Is Not Done

The thenexuslife task proved this:

- website verification passed
- production matrix passed
- human felt good
- but the issue record still had `Status=in progress` and TODO placeholders

That is not fully done.

Moebius needs Argus to distinguish:

- code/content done
- production verified
- issue/evidence closed
- whole operation done

### 4. Session Loss And Sandbox Friction Break The Loop

The user has repeatedly hit:

- session breaks
- sandbox write restrictions
- permission differences
- manual script execution
- context loss across sessions

Moebius must store state in files so another agent can resume without relying on chat memory.

### 5. Model Benchmarks Are Useful But Not Absolute

Multiple reviewers disagreed on model rankings.

The user correctly observed:

- model-scored quality may not match user intent
- a lower-scored model may understand the user better in some scenarios
- synthetic benchmark differences may not prove real workflow value
- GPT-only sessions may sometimes solve things more directly than Hive

Moebius must prove value through real task outcomes, not just benchmark scores.

### 6. Hive Risks Becoming Too Broad

Hive has many useful capabilities, but if every new idea is pushed into Hive, it becomes:

- too important
- too broad
- hard to reason about
- likely to do everything poorly

Moebius should reduce pressure on Hive by making Hive a strong execution layer rather than the whole product.

## What Is Not Complete Yet

### P0 Not Complete

Needed:

- deterministic `scripts/moebius_run.py audit`
- `argus_audit.py`
- pytest coverage
- REPAIR fixture using real thenexuslife issue
- PASS fixture using synthetic closed issue

P0 should not call any LLM.

### P0.5 Not Complete

Needed:

- manual `.moebius/runs/<run-id>/` directory fixture
- `status` command that reads run files
- missing artifact reporting
- flexible ledger display

This validates the run directory before full runner work.

### P1 Not Complete

Needed:

- file-based runner
- append-only `ledger.jsonl`
- resumable state
- command surface for `run`, `resume`, `status`, `audit`

### P2 Not Complete

Needed:

- `atlas_resolve()` context lookup
- issue-tracking domain triage integration
- context pack generation
- Pilot plan import

### P3 Not Complete

Needed:

- Hive task packet format
- fallback chain recording
- model/provider failure classes
- worker result ingestion

### P4 Not Complete

Needed:

- SCMP deploy HumanGate packet
- deploy result ingestion
- production matrix evidence pack
- mixed rollout retry policy

### P5 Not Complete

Needed:

- IM or lightweight remote trigger
- attachment/source file handling
- final evidence report delivery

## Where Human Management May Still Be Needed

Human intervention should be rare but not eliminated.

### Required HumanGate

Stop for:

- production deploy
- rollback
- irreversible deletion
- destructive migration
- secrets/credentials/account changes
- payment or billing changes
- force-push/history rewrite
- first write operation in a repo Moebius has never touched before
- estimated paid API cost above `5 USD`
- estimated token budget above `500k` tokens for one run
- major ambiguity where two plausible interpretations produce different deliverables

### Human May Also Need To Decide

When:

- product requirements are genuinely underspecified
- legal/compliance/business judgment is required
- external systems are down and retries are exhausted
- Argus repeatedly returns `REPAIR` for the same failure cluster
- model outputs conflict and no objective check can break the tie
- deployment succeeded but business-side acceptance is subjective

### Human Should Not Need To Manage

For:

- reading files
- generating a plan
- local reversible edits inside confirmed repo/scope
- running tests
- retrying after provider 429
- switching fallback model
- collecting screenshots/logs
- updating issue records
- producing a final evidence report

## The Most Token-Expensive Phase

The planning phase is allowed to be the most expensive.

This is intentional.

Pilot can spend more tokens because:

- mistakes discovered during planning are cheaper than mistakes during deploy
- multiple models can catch missing constraints
- a good plan lets weaker/cheaper executors handle small tasks
- strong planning reduces user interruptions later

The high-token phase should include:

- user intent distillation
- context lookup
- fact/assumption separation
- impact surface mapping
- non-goal protection
- verification plan
- debug plan
- rollback/repair plan
- evidence plan
- multi-model challenge/review when risk justifies it
- final synthesis by the host

The high-token phase should not become:

- endless debate
- repeated restatement of the same plan
- model voting
- generic "both sides" analysis
- unbounded architecture brainstorming

## Known Limitations

### LLMs Can Misread User Intent

Moebius must preserve user intent explicitly in `IntentSpec`.

If a decision changes the deliverable, it must be recorded.

### LLMs Can Overclaim Completion

Argus exists because the executor should not be the only judge of done.

### Tooling Can Fail

Common failures:

- sandbox restrictions
- missing auth
- provider 429
- network issues
- stale deployment cache
- mixed production rollout
- browser verification flake
- session loss

Moebius must treat these as normal failure classes, not surprises.

### Benchmarks Are Not Ground Truth

Benchmarks guide routing but do not prove real value.

Real task outcomes decide whether a model or workflow is useful.

### Full Autonomy Is Unsafe Without Gates

HumanGate exists to protect:

- production state
- money
- secrets
- irreversible data
- wrong-repo writes

### Over-Architecture Is A Real Risk

Moebius must not start with:

- dashboard
- daemon
- IM integration
- full generic computer-use loop
- standalone Atlas service
- model-backed Argus

Those come later only if P0/P1 prove value.

## How To Make Sure This Works

### 1. Start With Real Fixtures

Use real tasks as golden paths.

First fixture:

```text
thenexuslife.com add five blogs
```

It is small but covers:

- domain lookup
- content changes
- homepage non-goal
- local verification
- deploy
- production verification
- issue closure

### 2. Require Positive And Negative Tests

For Argus audit:

- incomplete real issue must return `REPAIR`
- synthetic closed issue must return `PASS`

This prevents rules that only fail everything or pass everything.

### 3. Keep State In Files

Every run should survive session loss.

Use:

```text
.moebius/runs/<run-id>/
  intent.json
  context.json
  plan.md
  scope-contract.json
  evidence-pack.json
  argus-verdict.json
  ledger.jsonl
```

### 4. Use Flexible Ledger Before Freezing State

Do not overfit state enum in P0.

Use `ledger.jsonl` first. Freeze states after several fixtures.

### 5. Make Done Strict

Done requires:

- scope satisfied
- non-goals protected
- local checks passed
- production checks passed if deployed
- issue closed
- evidence paths durable
- no TODO placeholders
- final Argus `PASS`

### 6. Keep HumanGate Concrete

HumanGate must be implementable, not vague.

Use explicit thresholds:

- first write to unknown repo
- cost above `5 USD`
- token budget above `500k`
- production deploy/rollback
- irreversible or secret-impacting actions

### 7. Measure Human Interruption

Track:

- number of times user was asked
- whether the ask was a true HumanGate
- whether the agent could have continued safely

The goal is not zero questions. The goal is no unnecessary questions.

### 8. Measure Real Outcome

Track:

- task completion
- verification success
- evidence completeness
- issue closure quality
- repair cycles
- session recovery
- user final acceptance

## Long-Term Roadmap

### Stage 0: Spec And Audit

Purpose:

Prove that Moebius can judge done correctly.

Deliver:

- docs
- deterministic Argus audit
- REPAIR/PASS fixtures
- pytest

### Stage 1: Status And Run Directory

Purpose:

Prove resumable file state.

Deliver:

- `.moebius/runs/<run-id>/`
- `status`
- flexible ledger
- missing artifact report

### Stage 2: Planning Integration

Purpose:

Prove that messy user intent becomes a reliable plan.

Deliver:

- chat/session distill
- context lookup
- Pilot plan generation
- Argus preflight

### Stage 3: Execution Integration

Purpose:

Prove Moebius can safely dispatch small tasks.

Deliver:

- Hive task packets
- fallback chain
- worker result ingestion
- repair ticket loop

### Stage 4: Deploy Integration

Purpose:

Prove Moebius can handle production workflows.

Deliver:

- deploy HumanGate
- SCMP deploy result
- production matrix verification
- issue closure

### Stage 5: Remote Trigger

Purpose:

Let the user trigger work away from the terminal.

Deliver:

- IM/shortcut input
- attachment handling
- background status
- final evidence message

## What Future LMs Must Not Forget

1. The final goal is end-to-end autonomy with evidence, not another planning document.
2. The user wants fewer interruptions, not more verbose explanations.
3. Planning is allowed to be expensive; execution should be bounded and practical.
4. Hive is an executor/router, not the whole product.
5. Argus must prevent fake completion.
6. Issue closure is part of done.
7. Real tasks beat benchmark scores.
8. State must survive session loss.
9. HumanGate protects real blast radius, not agent uncertainty.
10. Do not build dashboard/daemon/IM before P0/P1 are stable.

## First Implementation Reminder

Start here:

```bash
python3 scripts/moebius_run.py audit --fixture thenexuslife-add-five-blogs
python3 scripts/moebius_run.py audit --fixture thenexuslife-add-five-blogs-closed
pytest tests/ -v
```

Expected:

- real thenexuslife issue returns `REPAIR`
- closed fixture returns `PASS`
- no LLM calls
- findings are specific and repairable

This is small, but it tests the core Moebius idea:

```text
Looks done is not enough. Prove done.
```
