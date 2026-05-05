# Hive Anthropic-First Cache Guardrail

Date: 2026-04-27
Status: active rule

## Conclusion

Hive must preserve `Anthropic-first` protocol intent for dual-protocol routes.

If a route can legitimately serve `Anthropic /v1/messages`, Hive should not silently flatten it into `OpenAI /v1/chat/completions` just because both syntaxes exist.

## Why This Exists

Recent cache incidents showed two different failure shapes:

1. `route/protocol` failure
- the same model had cache on `/v1/messages`
- the same model had near-zero cache on `/v1/chat/completions`

2. `model-level` weakness
- some models still had poor cache even on `messages`

The operational mistake is to collapse both into one conclusion.

## Hive Rule

### Rule 1

Protocol choice is part of execution correctness, not just provider syntax.

### Rule 2

When upstream intent is `Anthropic-capable`, keep `messages` as the preferred path and treat `chat/completions` as fallback.

### Rule 3

Do not diagnose cache regressions from model name, vendor name, or semantic labels alone. Check the real request path.

### Rule 4

Do not blame sticky-session first when cache drops. First separate:

- wrong path
- provider/runtime transport conversion
- actual model-level cache weakness

## What Future Agents Must Remember

- `claude=true` or `usage_semantic="anthropic"` is not proof that the real request used `/v1/messages`
- `cache hit` is a routing/runtime quality signal, not just a billing curiosity
- `Anthropic-capable` and `OpenAI-compatible` on the same vendor do not imply equal cache behavior

## Required Checks

When touching dispatch, model proxy, route resolution, or bridge behavior:

1. identify whether the route is dual-protocol
2. identify whether upstream intent is `Anthropic-first`
3. verify actual request path in logs or run artifacts
4. confirm fallback still works if `messages` fails
5. if cache is bad, decide whether the signal follows the path or follows the model

## What Not To Do

Do not do this:

```text
Provider supports both syntaxes
therefore Hive can send either one
```

Do not do this:

```text
cache is low
therefore sticky is broken
```

Do not do this:

```text
semantic label says anthropic
therefore request path was /v1/messages
```

## Related Repos

This rule is shared with:

- `MMS`: launcher / provider / route export boundary
- `Pilot`: planning-time model-call transport
- `Moebius`: slot / contract / long-term default policy

When touching neighboring repos, keep the same mental model instead of inventing a Hive-only interpretation.
