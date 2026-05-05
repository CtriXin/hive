# Hive Route Diagnostic Policy

Date: 2026-04-25
Status: active rule

## Conclusion

Agents must not diagnose Hive GPT/channel availability by raw `curl` probes from a sandbox.

For Hive route problems, distinguish config resolution, health ping, and real dispatch. They answer different questions.

For dual-protocol routes, also distinguish `Anthropic /v1/messages` from `OpenAI /v1/chat/completions`. They are not interchangeable for cache behavior.

## Why This Exists

A prior session misdiagnosed `crs-oracle-gpt` as unusable because it used raw HTTP probes against `127.0.0.1`.

That was the wrong test:

- `127.0.0.1` probes can be blocked or misleading inside Codex/Claude sandbox sessions.
- Hive dispatch does not equal a naked `curl` from the current shell.
- MMS display names are not always Hive provider ids.
- Doctor/preflight can show stale inactive mappings that do not affect current tier dispatch.

## Name Mapping

`crs-oracle-gpt` is the MMS display name.

Hive config must use the provider id:

```text
uscrsopenai
```

Current expected routing:

| Model | Expected provider |
|---|---|
| `gpt-5.4` | `uscrsopenai` |
| `gpt-5.5` | `uscrsopenai` |
| `gpt-5.3-codex` | `uscrsopenai` |
| `qwen3.6-plus` | `newapi-personal-tokyo` |
| `glm-5.1` | `newapi-personal-tokyo` |
| `deepseek-v4-pro` | `newapi-personal-tokyo` |

## Diagnostic Layers

### Layer 1: Config Resolution

Question answered:

```text
Which model and provider will Hive choose?
```

Use Hive config loading and provider resolution. This is a static check. It does not prove the provider can answer.

Important interpretation rules:

- `/Users/xin/.hive/config.json` is the global config.
- `<repo>/.hive/config.json` can override global config.
- In this Hive repo, local `.hive/config.json` should normally stay `{}`.
- Stale mappings for blacklisted models are not active dispatch failures.

### Layer 2: Health Ping / Doctor

Question answered:

```text
Can the current process reach the provider probe endpoint?
```

This is useful but not final, especially for local or bridged routes.

Rules:

- Treat sandbox `127.0.0.1` failures as environment-sensitive.
- Do not tell the user a route is broken only because raw `curl` or doctor ping failed from a restricted session.
- If doctor reports stale mappings for inactive or blacklisted models, identify them as stale config hygiene, not active outage.

### Layer 3: Real Dispatch

Question answered:

```text
Can Hive actually dispatch a worker through this model/provider?
```

This is the authoritative runtime test.

Use Hive's own dispatch path:

- In Claude/MCP: call the Hive MCP tool `dispatch_single`.
- In CLI-only contexts: use the shortest available Hive smoke path that creates a real worker run.
- Do not invent a CLI command if only the MCP tool exists in that environment.
- `dispatch_single` preflight ping is advisory. A preflight warning means "probe inconclusive"; the real dispatch result is authoritative.

## Protocol / Cache Interpretation

For cache-sensitive incidents, ask one more question:

```text
Which protocol/path did the real request use?
```

Important interpretation rules:

- `claude=true` or other semantic labels are not enough; verify actual request path when possible
- if a route is `Anthropic-capable`, unexpected fallback to `chat/completions` is a routing/runtime regression
- if the same model is healthy on `messages` but poor on `chat/completions`, the primary signal is `route/protocol`
- if one model is poor on both paths while others are fine on `messages`, the remaining issue is likely `model-level`

## Required Agent Behavior

When a user reports "GPT channel is unavailable" or "provider cannot be used":

1. Check the effective config source first: global config plus any project `.hive/config.json`.
2. Identify the active tier models before inspecting old or blacklisted models.
3. Resolve active model to provider id.
4. Map display names to provider ids, especially `crs-oracle-gpt` -> `uscrsopenai`.
5. If static routing is correct, use a real Hive dispatch test in the available runtime.
6. If only sandbox probes fail, say the probe is inconclusive, not that the channel is dead.
7. If cache is part of the report, state whether the failure follows the path or follows the model.
8. Record the conclusion in handoff/progress docs if another Agent will continue.

## What Not To Do

Do not do this:

```text
curl 127.0.0.1:<port>
therefore GPT route is broken
```

Do not do this:

```text
doctor shows a blacklisted old model has stale mapping
therefore current Hive dispatch is broken
```

Do not do this:

```text
crs-oracle-gpt is not in Hive config
therefore Hive cannot use it
```

Correct interpretation:

```text
crs-oracle-gpt is a display name; Hive uses provider id uscrsopenai.
```

## User-Facing Output Rule

Do not make the user debug this manually.

Agents should run internal checks themselves and report:

```text
router OK / dispatch OK / dispatch failed with exact provider error
```

Only show a command if the user explicitly asks or if human execution is required.
