# HANDOFF — excu+hive real test

**Round**: 011  
**Date**: 2026-04-06  
**Model**: kimi-for-coding  

---

## Goal (Round 011)

1. **Goal A**: 给 `RunState` 添加正式 typed `_smokeResults` 字段，去掉 `driver.ts` 中的 `as any` workaround
2. **Goal B**: 补一个更高保真的 test，覆盖 repair → re-smoke → merge gating → Phase 4 next_action

---

## Changes

### Goal A — Type Safety for `_smokeResults` ✅

**Problem**: `driver.ts` 中多处使用 `(currentState as any)._smokeResults` 来访问 smoke 验证结果，缺乏类型安全。

**Solution**: 在 `RunState` 接口中添加正式的可选字段 `_smokeResults?: Record<string, boolean>`，并更新 `driver.ts` 中所有 5 处使用点去掉 `as any` cast。

**Files Changed**:
- `orchestrator/types.ts`: 添加 `_smokeResults?: Record<string, boolean>` 字段，附带 JSDoc 说明
- `orchestrator/driver.ts`: 更新 5 处使用点 (lines 1211, 1264, 1268, 1349, 1557)

**Before**:
```typescript
const inheritedSmokeResults = (currentState as any)._smokeResults as Record<string, boolean> ?? {};
```

**After**:
```typescript
const inheritedSmokeResults = currentState._smokeResults ?? {};
```

### Goal B — Flow Simulation Test (Not Integration Test) ✅

**Honest Assessment**: 尝试编写真正的 `executeRun()` integration test 失败。

**Attempts made**:
- `vi.mock` with hoisted factory + external mock registry → spawnWorker returned undefined
- `globalThis` registry pattern → spawnWorker returned undefined  
- Direct implementation function → same issue

**Root cause**: Vitest 的 `vi.mock` hoisting 机制使得动态配置 mock 极为困难。`spawnWorker` 在 repair branch 中被调用，mock 始终返回 undefined，导致无法进入完整的 repair → re-smoke → merge 链。

**Final Solution**: 诚实降级为 **helper-level flow simulation** test：
- 直接测试 `mergePassedTasks` helper 的 smoke gating 逻辑
- 模拟 Phase 4 决策逻辑（与 driver.ts 中实际代码一致）
- 验证 `RunState._smokeResults` typed access

**Files Changed**:
- `tests/repair-flow-simulation.test.ts`: 新增 7 个单元测试（原 `repair-integration.test.ts` 重命名并修正表述）

**What the tests actually prove**:
1. `mergePassedTasks` 在 `smokeResults[task]=true` 时允许 merge
2. `mergePassedTasks` 在 `smokeResults[task]=false` 时阻止 merge（即使 review 通过）
3. `mergePassedTasks` 在无 smoke 数据时允许 merge（向后兼容）
4. `mergePassedTasks` 在 review 失败时阻止 merge（无论 smoke 结果）
5. Phase 4 决策逻辑：当 `allReviewsPassed && allSmokeChecksPassed` 时可以 finalize
6. Phase 4 决策逻辑：当 smoke 失败时需要 repair
7. `RunState._smokeResults` 可以 typed 访问，无需 `as any`

**What the tests do NOT prove**:
- 真实的 `executeRun()` 调用流程
- 真实的 repair branch 进入和 `spawnWorker` 调用
- 真实的 smoke verification 在 repair worktree 上的运行
- 真实的 merge 后 Phase 4 使用刷新后 `_smokeResults` 的完整链

---

## Files Changed

| File | Change |
|------|--------|
| `orchestrator/types.ts` | 添加 `_smokeResults?: Record<string, boolean>` 到 `RunState` 接口 |
| `orchestrator/driver.ts` | 去掉 5 处 `(currentState as any)._smokeResults`，改用 typed access |
| `tests/repair-flow-simulation.test.ts` | **重命名**（原 `repair-integration.test.ts`），7 个 helper-level 单元测试 |

---

## Validation

```bash
npm run build
npm run test -- tests/model-defaults.test.ts tests/repair-merge-gating.test.ts tests/reviewer-authority.test.ts tests/disagreement-detector.test.ts tests/repair-flow-simulation.test.ts
```

41 tests passed (5 test files)  
Build: 0 errors

---

## Summary

- ✅ `_smokeResults` 现在有正式类型定义，不再需要 `as any` workaround
- ⚠️ Test coverage 是 **helper-level simulation**，不是 **integration test**
- ✅ 没有改动业务逻辑
- ✅ 没有顺手重构
- ✅ Test 文件名和描述诚实反映了实际测试范围

---

## Review Required?

**Yes** — 建议 Codex review：
1. `RunState` 接口变更是否符合项目类型设计规范
2. 当前 test coverage（helper simulation 而非 integration）是否可接受
3. 是否有遗漏的 `as any` workaround 需要清理

---

## Previous Rounds

- Round 010: 修复 `mergeMmsModels()` 透传 `avoid_tags` 到 model config
