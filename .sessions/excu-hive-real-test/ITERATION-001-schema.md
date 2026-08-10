# Iteration 001: 统一 Review Output Schema

**Date**: 2026-04-05  
**Blocker**: #1 — 统一 review output schema

---

## 问题分析

GLM 在 adversarial review 中指出：
- `CommitteeMemberReview` 接口缺少明确的 JSON 输出模板
- 模型输出格式不一致会导致 disagreement 检测失效
- 需要明确的 schema 供 prompt 使用

---

## 变更内容

### 1. 增强 `disagreement-detector.ts`

**新增接口** `CommitteeMemberJsonOutput`:
```typescript
export interface CommitteeMemberJsonOutput {
  passed: boolean;
  confidence: number;
  summary?: string;
  flagged_issues?: Array<{
    severity: FindingSeverity;
    file: string;
    description: string;
  }>;
}
```

**增强文档**:
- 为 `CommitteeMemberReview` 添加详细 JSDoc 注释
- 添加 JSON 输出模板示例

### 2. 增强 Disagreement 检测

**新增检测 Flag**:
- `conclusion_opposite` — 一个 pass，一个 fail
- `severity_diff_ge_2` — 同一位置 severity 相差≥2 级
- `deterministic_vs_opinion` — 确定性层失败但审查员说 pass
- `fix_conflict` — 两个审查员对同一问题给出冲突修复建议 (NEW)

---

## 下一步

需要将 `CommitteeMemberJsonOutput` 模板实际用于 `runCrossReview` 的 prompt 中，确保模型输出符合 schema。

---

## GPT Sync

GPT 可以在此记录审查意见或纠正建议：
