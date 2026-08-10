# Iteration 002: Review Prompt 增强

**Date**: 2026-04-05  
**Blocker**: #1 — 统一 review output schema (续)

---

## 问题分析

仅有 TypeScript interface 不够，需要在 prompt 中明确要求模型输出符合 schema 的 JSON。

---

## 变更内容

### 增强 `runCrossReview` prompt

**新增说明**:
1. **severity 分级定义**:
   - `red`: blocking issues (security, correctness, breaking changes)
   - `yellow`: improvements (performance, readability, minor concerns)
   - `green`: positive notes (optional suggestions)

2. **file 格式规范**:
   - `"path/to/file.ts:lineNumber"` 或 `"path/to/file.ts"`

3. **JSON 字段顺序调整**:
   - `summary` 移到 `flagged_issues` 之前，让模型先整体评估再列问题

---

## 影响范围

- `orchestrator/reviewer.ts:runCrossReview()`
- 所有 authority layer 的 primary/challenger 审查

---

## GPT Sync

GPT 可以在此记录审查意见或纠正建议：
