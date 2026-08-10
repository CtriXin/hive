# Hive GBrain Handoff

日期：2026-04-12
状态：worker-ready
目标：在 `hive` 里接入一层轻量 `user profile` 记忆，用来补充现有 `project memory`

## 这份文档给谁看

给被 `hive` 调度的 worker agent，或者下次直接用 `hive` 跑这个任务时的执行 worker。

读完这份文档后，worker 应该能直接开工，不需要再回溯长对话。

## 一句话背景

`hive` 已经有 `project memory` / `lesson` / `recall` 体系；这次要做的是**平行的用户级画像层**，不是重造一套 memory 系统。

原则：

- 复用现有 memory 模式
- 只给 planner 注入非常轻量的 `user profile` 上下文
- 不碰 MMS 核心
- 不引入新的数据库
- 不让 extractor 失败影响主执行链路

## 现有骨架状态

### 1. `orchestrator/user-profile-store.ts`

现状：

- 基本完成
- 已有：
  - persistence
  - decay / freshness
  - upsert
  - confidence / similarity

缺口：

- 主要补测试，不要重写 store

### 2. `orchestrator/user-profile-extractor.ts`

现状：

- prompt template 已有
- `extractAndSaveUserProfile()` / `applyUserProfileUpdates()` 已有
- `callExtractorModel()` 还是 placeholder，当前只返回空 updates

缺口：

- 核心待实现：`callExtractorModel()`
- 必须通过 `orchestrator/sdk-query-safe.ts` 的 `safeQuery()` 调模型
- 推荐模型：`glm-5-turbo`
- 输出必须强容错

### 3. `orchestrator/user-profile-recall.ts`

现状：

- 基本完成
- 已有：
  - active/stale 过滤
  - relevance scoring
  - topN
  - compact formatter

缺口：

- 主要是接 planner
- 再补测试，确认只召回相关 top 2

### 4. `orchestrator/planner-runner.ts`

现状：

- 已有 `lessonContext`
- 已有 `memoryContext`
- 当前 prompt 组装如下：

```ts
const claudePrompt = `${PLAN_PROMPT_TEMPLATE}${plannerContext}${lessonContext}${memoryContext}\nUser goal: ${englishGoal}`;
```

缺口：

- 还没插 `userProfileContext`

## 当前实际注入点

文件：

- `orchestrator/planner-runner.ts`

附近代码已经有：

- `lessonContext`
- `memoryContext`
- `claudePrompt`

本次应该新增：

- `userProfileContext`

插入规则：

- 放在 `memoryContext` 后面
- 放在 `User goal:` 前面
- 不要打乱现有 `lesson -> memory -> user profile -> goal` 顺序

也就是最后应接近：

```ts
const claudePrompt =
  `${PLAN_PROMPT_TEMPLATE}${plannerContext}${lessonContext}${memoryContext}${userProfileContext}\nUser goal: ${englishGoal}`;
```

## 4 个任务（按顺序做）

### 任务 1：在 planner 注入 `userProfileContext`

目标：

- 在 `orchestrator/planner-runner.ts` 里复用 `user-profile-recall.ts`
- 为当前 goal 召回 top 2 用户画像
- 格式化成短上下文，注入 planner prompt

要求：

- 调用 `recallUserProfile(goal, { topN: 2 })`
- 调用 `formatUserProfileRecall(...)`
- 必须是 best-effort：失败时直接空字符串，不要影响 planner 主链路
- 不能全量塞 prompt，只能 top 2

### 任务 2：实现 `callExtractorModel()`

目标：

- 在 `orchestrator/user-profile-extractor.ts` 里把 placeholder 换成真实模型调用

要求：

- 使用 `orchestrator/sdk-query-safe.ts` 的 `safeQuery()`
- 模型固定先用：`glm-5-turbo`
- 用最保守的单轮、短输出方式
- 只要拿到结构化 JSON 就行，不要引复杂 agent 行为

推荐实现原则：

- model: `glm-5-turbo`
- maxTurns: 1
- timeout 保守
- 从结果文本中提取 JSON
- 任何失败都返回：

```ts
{ updates: [] }
```

必须容错的情况：

- 模型调用失败
- 返回非 JSON
- JSON 结构不合法
- `dimension` 非法
- `confidence` 越界

建议处理：

- 非法条目直接丢弃
- `confidence` clamp 到 `0..1`
- 最终失败一律吞掉，返回空 updates

红线：

- 不能 throw 到主调用链
- 不能因为 extractor 失败让 run fail

### 任务 3：在 `driver.ts` 里做 run 结束后的异步提取

目标：

- 在 run 完结后，best-effort 触发 `extractAndSaveUserProfile(...)`

文件：

- `orchestrator/driver.ts`

建议接入位置：

- `emitProgress(finalPhase, finalReason);` 之后、`return { ... }` 之前

输入建议：

- `runId: spec.id`
- `goal: spec.goal`
- `finalSummary: currentState.final_summary || ''`
- `changedFiles: currentState.merged_task_ids` 对应的文件集合，若低成本能拿到
- `executionMode: effective/current mode`

要求：

- 异步 best-effort
- 失败只记日志，不影响 run finalization
- 不要让这一步参与 success/failure 判定

可接受模式：

- fire-and-forget `void extractAndSaveUserProfile(...).catch(...)`
- 或轻量 await + swallow error

但必须满足：

- extractor 挂了，run 仍正常结束

### 任务 4：补测试并验证 recall 逻辑

至少补这些测试：

- `user-profile-store`
  - init / load / save
  - stale / recency / active 过滤
  - upsert merge

- `user-profile-recall`
  - 空 profile
  - 有多条 profile，只取 top 2
  - stale profile 不召回
  - 相关 goal 命中高分

- `user-profile-extractor`
  - 非 JSON → 空 updates
  - 非法 dimension → 丢弃
  - confidence 越界 → clamp

- `planner-runner`
  - 确认 `userProfileContext` 被注入
  - 注入内容不会超过预期体量

## 明确红线

- 不能全量塞 prompt，必须 `topN: 2`
- 不能引入 `sqlite3` / `pglite`
- 不能改 MMS 核心文件
- 不能把 extractor 失败升级成 run 失败
- 不能重造 project memory，只做平行用户画像层

## 期望实现风格

- shortest correct path
- 尽量少改文件
- 优先复用已有 memory / recall 模式
- 先做 planner 注入和 extractor 容错，再谈更复杂优化

## 验收清单

完成标准：

1. `planner-runner.ts` 已注入 `userProfileContext`
2. `callExtractorModel()` 已接真实模型调用
3. run 结束后会 best-effort 提取用户画像
4. recall 最多只注入 top 2
5. extractor 失败不会影响主流程
6. `npm run build` 通过
7. 相关 targeted tests 通过

## 推荐验证命令

最少跑：

```bash
npm run build
```

如果新增了 targeted tests，优先跑这些：

```bash
npx vitest run tests/user-profile-store.test.ts
npx vitest run tests/user-profile-recall.test.ts
npx vitest run tests/user-profile-extractor.test.ts
```

如果修改了 planner 注入逻辑，再补：

```bash
npx vitest run tests/planner-runner-transport.test.ts
```

## 常见排错

### 1. planner prompt 太长

处理：

- 确认只召回 `topN: 2`
- 确认 formatter 输出是 compact bullets
- 不要把 evidence 全塞进去

### 2. extractor 返回垃圾文本

处理：

- 只抽取 JSON block
- 解析失败直接返回空 updates
- 不要重试太多次

### 3. run 结束被 extractor 拖慢

处理：

- 改成更明确的 best-effort async
- 不要让它阻塞 finalization

### 4. profile 一直不召回

排查：

- store 是否成功写入
- entry 是否 active / 非 stale
- goal 是否与 summary/detail 有关键词重合
- topN 是否被更高分条目占满

## 交付时 closeout 要写清楚

- 改了哪些文件
- planner 注入点怎么接的
- extractor 容错策略是什么
- run 结束触发是否阻塞主流程
- 跑了哪些测试
- 是否有 residual risks

## 可直接给 Hive 的 goal

```text
在 hive 的 planner 中接入 user profile 记忆层。按 gbrain/HIVE_HANDOFF.md 的 4 个任务顺序实现。先改 planner-runner.ts 的注入点，再实现 user-profile-extractor.ts 的模型调用，再在 driver.ts 加 run 结束后的 best-effort 提取逻辑，最后补测试并验证只召回相关 top 2。
```
