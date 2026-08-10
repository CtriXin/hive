# Operating Loop

## Current baseline

- iteration-001 model: qwen3.5-plus
- iteration-002 model: qwen3.5-plus

## Recommended loop

1. Codex writes:
   - goal
   - hard constraints
   - acceptance criteria
2. Execution model writes its own plan in `HANDOFF.md`
3. Execution model implements and runs tests/smoke
4. Codex reviews and fills `REVIEW_SCORECARD.md`
5. Next iteration switches model when useful

## Dispatch rule

Use **hybrid mode** by default:

- Codex defines the boundary
- execution model designs the internal plan
- execution model executes and validates
- Codex reviews, scores, and assigns next task

## Why this mode

- keeps scope under control
- still tests planning ability
- exposes honesty/testing quality
- avoids over-handholding

## Do not do

- do not give only vague goals with no acceptance criteria
- do not over-spec every step if the purpose is model evaluation
- do not mark smoke plan as completed without actual run output
