# Iteration 003: Deterministic 层集成契约

**Date**: 2026-04-05  
**Blocker**: #3 — Deterministic 层 (smoke/build/test) 与 committee 交互契约

---

## 问题分析

GLM 在 adversarial review 中指出需要明确：
- smoke/build/test 结果如何与 committee 审查交互
- 确定性验证优先于模型意见的原则如何在代码中体现

---

## 变更内容

### 1. 现有架构分析

Hive 已有清晰的确定性层：

**driver.ts 中的验证流程**:
```
Step 3a: smokeVerifyWorktree() — 每任务构建验证
Step 3b: mergePassedTasks() — 只合并通过审查 + smoke 的任务
Step 3c: runVerificationSuite() — 合并后整体验证
```

**关键原则**:
- `smokeResults[taskId] === false` → 跳过合并 (line 718)
- 确定性失败不可被模型投票覆盖

### 2. Authority Layer 集成点

在 `runAuthorityReview()` 中：

```typescript
detectReviewDisagreement([primaryReview, challengerReview], {
  deterministic_failed: !workerResult.success,
});
```

**`deterministic_failed` 选项效果**:
- 如果确定性层失败 (smoke/build/test 不通过) 但审查员说 pass
- 触发 `deterministic_vs_opinion` flag
- 合成器必须尊重确定性结果

### 3. 数据流

```
workerResult.success (false)
       │
       ▼
deterministic_failed: true (传入 detectReviewDisagreement)
       │
       ▼
deterministic_vs_opinion flag (如果审查员说 pass)
       │
       ▼
合成器必须尊重确定性失败 → verdict = BLOCKED/REJECT
```

---

## 设计决策

1. **确定性层在 Authority 之上**
   - smoke/build/test 失败 → 不进入审查或审查后强制 fail
   - 当前实现：`workerResult.success` 作为信号

2. **审查意见不可覆盖确定性结果**
   - `deterministic_vs_opinion` flag 仅用于记录和诊断
   - 最终 verdict 由合成器根据确定性结果裁定

3. **未来扩展点**
   - 可在 `runAuthorityReview()` 开头添加显式 smoke 检查
   - 如果 smoke 失败，可跳过审查直接返回 BLOCKED

---

## 下一步

考虑是否在 authority review 开始前显式运行 smoke 检查，而不是仅在 disagreement 检测时作为信号使用。

---

## GPT Sync

GPT 可以在此记录审查意见或纠正建议：
