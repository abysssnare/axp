# 29. 持久化事件总线与审计留存

> 章号：29 ｜ 状态：Stable（v2.0）｜ 上游：spec/01 §5.7（总线）、spec/07（审计）、spec/23 §3（哈希链）
>
> 本章把 v1.1.0 第 7 章的同步发布语义升级为可持久化、可背压、可重放的总线契约，并定义审计留存窗口。

## 1. 持久化发布

总线提供 `publish(msg, { durable })`。`durable = true` 时宿主**必须先**把消息交由持久化 sink（SQLite / 文件 / outbox）并收到成功回执，再投递给订阅者；sink 缺失或落盘失败时 **fail-closed**：整个发布被拒绝并返回 `BUS_PERSIST_FAILED`，**禁止**「先投递、后落盘」。

保留主题规则（沿用第 7 章）：`axp:*` 仅内核可发布；插件仅可发布 `plugin:*` 与记忆、健康子域（`axp:memory:*` / `axp:health:*`）。越权发布报 `EPERM`。

## 2. 订阅类型与订阅权

主题模式支持三种匹配：

| 类型 | 写法 | 语义 |
|---|---|---|
| 精确 | `axp:health:tick` | 仅该主题 |
| 前缀 | `axp:plugin:*` | 以 `*` 结尾，匹配该前缀下全部主题 |
| 全集 | `*` | 匹配任意主题 |

插件默认仅可订阅 `axp:host:*`；订阅其他 `axp:*` 主题或全集 `*` 需在清单 `subscribes[]` 中声明，否则报 `BUS_SUBSCRIPTION_DENIED`。

## 3. 重放与 last-value

- 订阅者在断线重连后调用重放：总线按维护的环形缓冲（`DEFAULT_RETENTION`，默认 64 条）补投「订阅之后未见」的消息。
- `axp:health:*` 支持 last-value 缓存：新订阅者无需等待下一条心跳，直接取最新值。

## 4. 背压（backpressure）

订阅者处理函数返回 `false` 表示拒收（背压）。被拒消息进入订阅者队列；队列长度超过 `MAX_SUBSCRIBER_QUEUE`（默认 32）时丢弃最旧消息并累计 `droppedCount`，对应 `BUS_BACKPRESSURE_DROPPED`。

## 5. 审计留存

所有发布写入审计哈希链（spec/23 §3）。审计留存窗口 `AUDIT_RETENTION`（默认 512 条）超出后按环形裁剪；裁剪**必须**以保留下来的记录为新起点重建链，保证裁剪后仍可通过验签。审计视图以 `axp:audit:*` 语义暴露，链头可导出签名供外部验证。

## 6. 策略钩子

总线携带的外部策略钩子（`policy:enforce`）按序执行；任一钩子不可用即拒绝该次潜在敏感调用并报 `POLICY_HOOK_UNAVAILABLE`，**禁止**静默降级为放行。`gated` 裁决记录输入摘要与策略版本，保证可复现。

## 7. 与 MCP 的关系

MCP 2026-07-28 的 `subscriptions/listen` 只规定传输级订阅，不规定留存与审计。本章的审计留存、背压与重放是端侧宿主治理层的补充，经 spec/22 桥接层对外可见。
