#!/usr/bin/env python3
"""Lightweight guard for Hive .ai/plan/current.md ownership.

This does not make current.md transactional. It gives agents a shared claim,
status, and audit surface so parallel sessions can avoid blind overwrites.
"""

from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import json
import re
from pathlib import Path
from typing import Any


ROOT = Path(__file__).resolve().parents[1]
PLAN_DIR = ROOT / ".ai" / "plan"
CURRENT = PLAN_DIR / "current.md"
HANDOFF = PLAN_DIR / "handoff.md"
OWNER = PLAN_DIR / "current-owner.json"
AUDIT_LOG = PLAN_DIR / "current-audit.jsonl"
PROGRESS_DIR = PLAN_DIR / "progress"


def now_iso() -> str:
    return dt.datetime.now().astimezone().isoformat(timespec="seconds")


def sha256(path: Path) -> str | None:
    if not path.exists():
        return None
    return hashlib.sha256(path.read_bytes()).hexdigest()


def read_json(path: Path) -> dict[str, Any] | None:
    if not path.exists():
        return None
    return json.loads(path.read_text(encoding="utf-8"))


def write_json(path: Path, data: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def append_jsonl(path: Path, data: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("a", encoding="utf-8") as f:
        f.write(json.dumps(data, ensure_ascii=False, sort_keys=True) + "\n")


def parse_current() -> dict[str, str]:
    if not CURRENT.exists():
        return {}
    text = CURRENT.read_text(encoding="utf-8", errors="replace")
    fields: dict[str, str] = {}
    patterns = {
        "timestamp": r"^Timestamp:\s*(.+)$",
        "owner": r"^Owner:\s*(.+)$",
        "cli": r"^CLI:\s*(.+)$",
        "model": r"^Model:\s*(.+)$",
        "task": r"^Task:\s*(.+)$",
        "status": r"^Status:\s*(.+)$",
    }
    for key, pattern in patterns.items():
        match = re.search(pattern, text, re.MULTILINE)
        if match:
            fields[key] = match.group(1).strip()
    return fields


def prepend_handoff(entry: str) -> None:
    HANDOFF.parent.mkdir(parents=True, exist_ok=True)
    old = HANDOFF.read_text(encoding="utf-8") if HANDOFF.exists() else "# Handoff Log\n"
    if old.startswith("# Handoff Log\n"):
        new = "# Handoff Log\n\n" + entry.rstrip() + "\n\n" + old[len("# Handoff Log\n") :].lstrip()
    else:
        new = entry.rstrip() + "\n\n" + old
    HANDOFF.write_text(new, encoding="utf-8")


def cmd_status(_: argparse.Namespace) -> int:
    owner = read_json(OWNER)
    current = parse_current()
    print("Hive current.md status")
    print(f"- current_exists: {CURRENT.exists()}")
    print(f"- current_sha: {sha256(CURRENT) or '-'}")
    if CURRENT.exists():
        print(f"- current_mtime: {dt.datetime.fromtimestamp(CURRENT.stat().st_mtime).astimezone().isoformat(timespec='seconds')}")
    print(f"- current_owner_header: {current.get('owner', '-')}")
    print(f"- current_cli_header: {current.get('cli', '-')}")
    print(f"- current_model_header: {current.get('model', '-')}")
    print(f"- current_task_header: {current.get('task', '-')}")
    print(f"- current_status_header: {current.get('status', '-')}")
    if owner:
        print(f"- claimed_owner: {owner.get('owner', '-')}")
        print(f"- claimed_cli: {owner.get('cli', '-')}")
        print(f"- claimed_model: {owner.get('model', '-')}")
        print(f"- claimed_task_id: {owner.get('task_id', '-')}")
        print(f"- claimed_at: {owner.get('claimed_at', '-')}")
    else:
        print("- claimed_owner: none")
    return 0


def cmd_claim(args: argparse.Namespace) -> int:
    PLAN_DIR.mkdir(parents=True, exist_ok=True)
    PROGRESS_DIR.mkdir(parents=True, exist_ok=True)
    record = {
        "claimed_at": now_iso(),
        "task_id": args.task_id,
        "owner": args.owner,
        "cli": args.cli,
        "model": args.model,
        "status": args.status,
        "next_action": args.next_action,
        "current_sha_at_claim": sha256(CURRENT),
    }
    write_json(OWNER, record)
    append_jsonl(AUDIT_LOG, {"event": "claim", **record})
    entry = f"""## {record['claimed_at']} | agent={args.owner} | cli={args.cli} | model={args.model}
- TL;DR: Claimed top-level `.ai/plan/current.md` ownership for `{args.task_id}`.
- Next action: {args.next_action}
- Scope / boundary: Only this owner should overwrite `current.md`; parallel sessions should use `progress/<task-id>.md` and prepend handoff entries.
- Validation: current_sha_at_claim={record['current_sha_at_claim'] or '-'}
- Risk: If another session overwrites `current.md`, run `python3 scripts/handoff_current.py audit` before continuing."""
    prepend_handoff(entry)
    print(f"claimed current.md owner: {args.owner} ({args.cli}, {args.model}) task={args.task_id}")
    print(f"owner file: {OWNER}")
    return 0


def cmd_audit(_: argparse.Namespace) -> int:
    owner = read_json(OWNER)
    current = parse_current()
    findings: list[str] = []
    if not CURRENT.exists():
        findings.append("current.md missing")
    if not owner:
        findings.append("no current-owner.json claim found")
    if current and not current.get("owner"):
        findings.append("current.md has no Owner header")
    if current and not current.get("cli"):
        findings.append("current.md has no CLI header")
    if current and not current.get("model"):
        findings.append("current.md has no Model header")
    if owner and current.get("owner") and owner.get("owner") != current.get("owner"):
        findings.append(f"owner mismatch: claim={owner.get('owner')} current={current.get('owner')}")
    if owner and current.get("cli") and owner.get("cli") != current.get("cli"):
        findings.append(f"cli mismatch: claim={owner.get('cli')} current={current.get('cli')}")
    if owner and current.get("model") and owner.get("model") != current.get("model"):
        findings.append(f"model mismatch: claim={owner.get('model')} current={current.get('model')}")
    result = {
        "event": "audit",
        "ts": now_iso(),
        "current_sha": sha256(CURRENT),
        "current_header": current,
        "claimed_owner": owner,
        "findings": findings,
        "verdict": "CONFLICT_OR_INCOMPLETE" if findings else "OK",
    }
    append_jsonl(AUDIT_LOG, result)
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 1 if findings else 0


def main() -> int:
    parser = argparse.ArgumentParser(description="Guard Hive .ai/plan/current.md ownership")
    sub = parser.add_subparsers(dest="cmd", required=True)

    sub.add_parser("status", help="Show current owner and current.md header")

    claim = sub.add_parser("claim", help="Claim top-level current.md ownership")
    claim.add_argument("--task-id", required=True)
    claim.add_argument("--owner", required=True)
    claim.add_argument("--cli", required=True)
    claim.add_argument("--model", required=True)
    claim.add_argument("--status", default="in_progress")
    claim.add_argument("--next-action", required=True)

    sub.add_parser("audit", help="Check claim/header consistency")

    args = parser.parse_args()
    if args.cmd == "status":
        return cmd_status(args)
    if args.cmd == "claim":
        return cmd_claim(args)
    if args.cmd == "audit":
        return cmd_audit(args)
    raise AssertionError(args.cmd)


if __name__ == "__main__":
    raise SystemExit(main())
