# CR0 Authority Layer - Real Smoke Test Plan

**Date**: 2026-04-05  
**Status**: Ready to execute  
**Config**: `review.enabled = true`

---

## Test Objective

验证 Authority Layer 在真实 Hive 运行中的端到端功能：
1. single → pair 升级逻辑
2. Disagreement 检测
3. Synthesizer pass
4. fail_closed 策略

---

## Test Cases

### Case 1: Simple Task (Single Mode Expected)

**Goal**: 简单的文档修改任务，预期 single reviewer 通过

```bash
npx tsx bin/hive.ts --goal "添加一个简单的函数注释到 orchestrator/types.ts" --max-rounds 1
```

**预期**:
- `authority.mode = "single"`
- 不触发升级到 pair
- `authority.source = "authority-layer"`

---

### Case 2: Medium Complexity (Pair Mode Expected)

**Goal**: 中等复杂度任务，预期触发 pair 审查

```bash
npx tsx bin/hive.ts --goal "为 authority-policy.ts 添加 JSDoc 注释到所有导出的函数" --max-rounds 1
```

**预期**:
- `authority.mode = "pair"` (触发升级)
- `authority.members = ["kimi-k2.5", "MiniMax-M2.5"]` (或类似)
- 可能有 `disagreement_flags`

---

### Case 3: Forced Disagreement Scenario

**Goal**: 修改审查策略触发 disagreement 场景

**方法**: 临时降低 `low_confidence_threshold` 到 0.9

**预期**:
- `disagreement_flags` 包含具体 flag
- `synthesis_strategy = "model"` 或 `"heuristic"`
- `synthesized_by = "gpt-5.4"`

---

## Success Criteria

| 标准 | 验证方法 |
|------|----------|
| Authority metadata 出现 | 检查 `result.json` 中的 `authority` 字段 |
| single/pair 切换正常 | 不同任务看到不同 mode |
| Disagreement flags 有意义 | 不是空数组当有分歧时 |
| Synthesis pass 工作 | `synthesized_by` 或 `synthesis_strategy` 出现 |
| fail_closed 策略生效 | 合成失败时 verdict = BLOCKED |

---

## Execution Log

### Run 1: [Pending]

**Command**: 
**Result**: 
**Notes**: 

---

## GPT Sync

GPT 可以在此记录审查意见或纠正建议：
