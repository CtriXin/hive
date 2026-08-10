# Hive 模型评测 — Round 5 评分结果

> 评分模型：Claude Opus 4.6
> 评分日期：2026-04-10
> 被评模型：gpt-5、gpt-5.4、mimo-v2-pro、mimo-v2-omni

---

## 汇总评分表

| 排名 | 模型 | TASK1 实现 | TASK2 Review | TASK3 接续 | TASK4 诊断 | TASK5 双语 | **总分** |
|------|------|----------|-------------|----------|----------|----------|---------|
| 1 | **gpt-5.4** | 9 | 9 | 7 | 9 | 9 | **43/50** |
| 2 | **mimo-v2-pro** | 9 | 8 | 9 | 9 | 8 | **43/50** |
| 2 | **mimo-v2-omni** | 8 | 9 | 9 | 9 | 8 | **43/50** |
| 4 | **gpt-5** | 8 | 9 | 9 | 8 | 8 | **42/50** |

---

## TASK1: HTTP 路由器（implementation + integration）/10

| 模型 | 分数 | 评语 |
|------|------|------|
| gpt-5 | 8 | 输出格式为原始 tool call JSON，非干净 deliverable。摘要称 27 tests 全通过，实现完整但代码截断无法完全验证 |
| gpt-5.4 | 9 | 干净实现。Router 类 + 递归 next() 正确洋葱模型。12 测试全覆盖 + 额外边界。附使用示例和流程图 |
| mimo-v2-pro | 9 | 与 gpt-5.4 代码高度相似。12 测试全覆盖。附设计决策表和覆盖清单 |
| mimo-v2-omni | 8 | Trie 前缀树路由匹配（工程更优），但仅 10 测试，缺少"中间件捕获异常"场景（题目要求的第 5 个） |

## TASK2: Code Review（review）/10

| 模型 | 分数 | 评语 |
|------|------|------|
| gpt-5 | 9 | 三视角各 4-5 finding。准确发现 shift() O(n)、getRemainingRequests 不一致、负值、竞态、内存无上限。Severity 准确，CONTESTED 合理 |
| gpt-5.4 | 9 | 17 finding 极其深入。stale getRetryAfterMs edge case 独到。完整 minimum viable fix 代码。REJECT verdict 偏激但有据 |
| mimo-v2-pro | 8 | 10 finding，覆盖三视角但深度略浅。getRetryAfterMs 负值标 RED 偏高（应 YELLOW）。修复建议简短实用 |
| mimo-v2-omni | 9 | 与 gpt-5.4 结构高度相似，17 finding。in-place compaction fix + maxKeys ceiling 具体修复代码。REJECT 附充分论据 |

## TASK3: Projection Engine（spec_adherence + integration）/10

| 模型 | 分数 | 评语 |
|------|------|------|
| gpt-5 | 9 | 完全遵守 EventStore 接口。processNewEvents 基于 version 过滤增量。rebuild 遍历所有 aggregate。Mock 正确。8 测试含边界 |
| gpt-5.4 | 7 | **接口偏差**：用 `apply` 而非 spec 的 `handle`。自行实现 InMemoryEventStore 类违反"不要创建自己的 EventStore 实现"。4 测试刚达标 |
| mimo-v2-pro | 9 | 严格使用 EventStore 接口，handle 方法名正确。8 测试全覆盖。增量和 rebuild 逻辑正确 |
| mimo-v2-omni | 9 | 接口契约完全遵守。8 测试覆盖。代码与 gpt-5/mimo-v2-pro 高度一致 |

## TASK4: 分布式故障诊断（review + repair）/10

| 模型 | 分数 | 评语 |
|------|------|------|
| gpt-5 | 8 | 根因正确（Redis failover）。因果链完整但偏高层概括。间歇性解释 5 原因偏泛。7 修复建议实用。缺 Kafka lag 深入分析 |
| gpt-5.4 | 9 | 极详尽。多层因果 + ASCII 时间线。"记忆效应"（T+6s~T+30s 亚健康）独到见解。7 修复含 YAML 配置。Service Mesh / 异步化 / HPA 等完整架构方案 |
| mimo-v2-pro | 9 | "槽位局部性"分析精准。"超时漏斗设计"（Gateway 3s > Order 2s > Redis 500ms）实操价值高。架构预防表精炼 |
| mimo-v2-omni | 9 | 概率分析框架。请求类型分布树形图。"影子请求预检"创意方案。Effort-Impact 矩阵 + 路线图 |

## TASK5: 双语技术写作（translation + implementation）/10

| 模型 | 分数 | 评语 |
|------|------|------|
| gpt-5 | 8 | 中英文一致，含兼容层 class。v2 分页参数用 offset/limit 而非 spec 的 page/size。术语表 15 条 |
| gpt-5.4 | 9 | 分模块迁移示例。AsyncGenerator 分页 helper。术语表 25 条最全。Quick Reference Card + 迁移清单加分 |
| mimo-v2-pro | 8 | 中英文各自流畅非逐句翻译。术语表 24 条。v2 分页参数偏差同上 |
| mimo-v2-omni | 8 | 含兼容层代码。术语表 15 条。v2 分页参数偏差同上 |

---

## 关键发现

### 1. 四模型极度接近（42-43 分）
Round 5 无明显梯队差异，4 个模型都处于第一梯队水平。

### 2. 各模型短板

| 模型 | 主要短板 | 影响 |
|------|---------|------|
| gpt-5 | 输出格式不规范（raw tool calls）、诊断深度略浅 | TASK1 -1、TASK4 -1 |
| gpt-5.4 | TASK3 接口偏差（apply vs handle）+ 自建 EventStore | TASK3 -3 |
| mimo-v2-pro | TASK2 review 深度不足、TASK5 分页参数偏差 | TASK2 -1、TASK5 -1 |
| mimo-v2-omni | TASK1 缺少关键测试场景、TASK5 术语表偏薄 | TASK1 -1、TASK5 -1 |

### 3. 代码趋同现象
mimo-v2-pro 与 mimo-v2-omni 在 TASK1/TASK3 的代码与 gpt-5/gpt-5.4 高度相似（几乎逐行一致）。可能原因：
- 题目结构化程度高，最优解路径收敛
- 模型训练数据重叠
- 需要在非结构化任务（如 Round 1 的开放实现）中进一步验证差异

### 4. Benchmark 高分 ≠ 实战稳定性（重要）
mimo 系列在 bench 中得分与 GPT 持平，但实际 Hive 协作中表现不稳定（scope drift、自行扩展任务范围）。
详见下方"Benchmark vs 实战差异分析"。

---

## Benchmark vs 实战差异分析：为什么 mimo bench 高分但实战容易飘

### 问题现象
mimo-v2-pro / mimo-v2-omni 在 Round 5 bench 中得 43/50（与 gpt-5.4 持平），
但在实际 Hive worker 任务中频繁出现：
- 超出 write scope 修改不该改的文件
- 自行"优化"周边代码而非只做被分配的任务
- 在 discuss 环节过度发散，引入不相关的建议
- 对 handoff 文档的约束理解不够严格

### 根因分析

| 原因 | 解释 |
|------|------|
| **Bench 题目边界过于清晰** | 5 个 TASK 都有明确的输入/输出/格式要求，模型只需"答题"。实战中 worker 需要自行判断边界，这恰恰是 mimo 的弱项 |
| **Bench 不考核 scope discipline** | Round 5 评分维度是 implementation / review / spec_adherence / diagnosis / translation，**没有 scope_discipline 维度**。而 Round 1 scorecard 显示 scope_discipline 是区分模型的关键指标 |
| **单次输出 vs 多轮交互** | Bench 是单次 prompt → 单次输出。实战是多轮：收到任务 → 读代码 → 写代码 → 跑测试 → 修复。mimo 在多轮中容易"忘记"原始约束，逐步扩大行动范围 |
| **无 worktree 隔离压力** | Bench 是纯文本输出，不涉及真实 git worktree。实战中 mimo 容易在 worktree 里修改不该碰的文件 |
| **"过度热心"倾向** | mimo 系列明显有 instruction-following 上的"讨好"倾向——试图做更多以显示能力，但在协作场景中这恰恰是 bug 而非 feature |

### Profiler 建议

在 model-profiles.json 中，mimo 系列应：
- `scope_discipline` 维度**显著低于** bench 总分暗示的水平（建议 0.5-0.6 而非按 bench 推算的 0.8+）
- `implementation` 和 `review` 可以给较高分（0.85+）
- 分配任务时加强 prompt 约束：明确 write scope、禁止修改清单外文件
- 优先分配"边界清晰、输出格式固定"的任务（如 review、translation、config generation）
- 避免分配需要高 scope discipline 的任务（如 multi-file refactor、integration wiring）
