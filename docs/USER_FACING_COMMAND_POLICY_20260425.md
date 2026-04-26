# User-Facing Command Policy

Date: 2026-04-25
Status: active guidance

## Conclusion

Agents should not casually output internal validation or housekeeping CLI commands to the user.

The user wants to talk to the LLM, not become the shell runner for agent-internal workflow checks.

## Core Rule

Only show a command to the user when one of these is true:

- the user explicitly asks for the command
- the command must be run by the human because the agent lacks permission or access
- the command is a short intentional user-facing trigger, similar to an `mk`-style command
- the command is needed for safety approval, deployment, or an external HumanGate
- the command is the final minimal action the user chose to run manually

Otherwise, the agent should run the command itself and report the result.

## Do Not Show By Default

Do not show internal commands such as:

- handoff `status`
- handoff `audit`
- ownership guard checks
- JSON validation
- syntax checks
- file existence checks
- `git status` unless the user asks or it changes a decision
- repetitive verification commands that the agent can execute

Instead say:

```text
我已验证：handover guard 正常，verdict=OK。
```

## Allowed User-Facing Command Shape

If a command must be shown, it should be:

- short
- copy-safe
- clearly named
- one purpose only
- explained in one sentence

Good:

```bash
mk deploy thenexuslife
```

Good:

```bash
bash /tmp/moebius_start.sh
```

Bad:

```bash
python3 /long/path/to/internal/guard.py --root /another/long/path audit
```

## Agent Responsibility

For internal workflow commands, the agent should:

1. run them directly
2. inspect the result
3. summarize only the outcome
4. record details in handoff/progress docs if needed

## Relationship To Copy-Safe Commands

`docs/COPY_SAFE_COMMANDS_20260425.md` still applies when a command must be shown.

This policy comes first:

1. decide whether the user should see a command at all
2. if yes, make it copy-safe

## Future LMs Must Not Forget

- Do not make the user execute agent-internal validation.
- Do not output long command blocks as a substitute for doing the work.
- Prefer result summaries over CLI instructions.
- If a command is only for agent confidence, run it yourself.
