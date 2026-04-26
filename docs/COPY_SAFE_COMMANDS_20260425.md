# Copy-Safe Command Rules

Date: 2026-04-25
Status: active guidance

## Conclusion

Agent replies must prefer copy-safe commands.

Long absolute paths inside one command are fragile because terminal/chat rendering can visually wrap them and the copied text may contain unwanted newlines or spaces.

This is secondary to `docs/USER_FACING_COMMAND_POLICY_20260425.md`: first decide whether the command should be shown to the user at all. Most internal validation commands should be run by the agent, not handed to the user.

## User Pain

The user copied a command and got this broken form:

```text
python3 /Users/xin/auto-skills/shared-skills/handover/scripts/
handover_current.py status --root /Users/xin/auto-skills/CtriXin-repo/
hive
```

This is not a user error. It is a command formatting problem.

## Rules For Future Agents

### 0. Do not show internal commands unless necessary

Commands such as handoff `status`, handoff `audit`, JSON validation, syntax checks, and file existence checks are usually agent-internal.

Run them yourself and report the result.

Only show a command when the user explicitly asks, the agent lacks permission, or the command is a short intentional user-facing trigger.

### 1. Prefer `cd` + short relative commands

Bad:

```bash
python3 /very/long/path/to/script.py --root /another/very/long/path
```

Good:

```bash
cd /Users/xin/auto-skills/CtriXin-repo/hive
python3 scripts/handoff_current.py status
```

### 2. Use variables for long paths

Good:

```bash
H=/Users/xin/auto-skills/shared-skills/handover/scripts
R=/Users/xin/auto-skills/CtriXin-repo/hive
python3 "$H/handover_current.py" --root "$R" status
```

### 3. Use short wrappers for repeated commands

For handover guard, prefer a short wrapper such as:

```bash
hcur --root . status
hcur --root . audit
```

### 4. One action per code block when possible

Avoid putting a long chain of unrelated commands in one block when the user may copy only part of it.

### 5. If a command must be multi-line, use shell-safe line continuation

Good:

```bash
python3 "$H/handover_current.py" \
  --root "$R" \
  status
```

Do not rely on visual wrapping.

### 6. Keep CLI option order correct

For the shared handover guard:

```bash
python3 /Users/xin/auto-skills/shared-skills/handover/scripts/handover_current.py --root /path/to/repo status
```

`--root` belongs before the subcommand because the shared script defines it as a global argument.

## Handover Shortcut Installer

Use:

```bash
bash /tmp/install_handover_shortcuts.sh
```

Then from any repo:

```bash
hcur --root . status
hcur --root . audit
```

## Future LMs Must Not Forget

When giving commands to the user:

- do not force the user to copy long absolute paths
- provide a short wrapper or `cd` first
- avoid fragile wrapped lines
- test command order before presenting it
