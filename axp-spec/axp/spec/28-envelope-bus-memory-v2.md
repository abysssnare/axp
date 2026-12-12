# 28 · 封皮 / 总线 / 记忆的 v2.0 修订（规范性）

> 状态：Draft（AXP v2.0 演进第一波）· 适用 AXP v1.1+ · 最后更新 2026-12-04
> 本文件是 v2.0 对**消息封皮、事件总线、离线记忆**三章的修订建议，向后兼容 v1.1（延续 `09-versioning.md` 加法规则）。
> 参考实现见参考内核 `types.ts`（`AxpMessage` / `EVENT_TOPICS` / `memory-plugin`）。

## 1. 消息封皮修订

在 v1.1 封皮字段（`id` / `type` / `source` / `target` / `timestamp` / `payload`）基础上**只做加法**，新增：

| 字段 | 类型 | 语义 |
|---|---|---|
| `trace` | string | W3C Trace Context（`traceparent`），跨边界串联 OTel 链路 |
| `replyTo` | string | 请求—响应关联（替代并兼容 v1.1 的 `inReplyTo`） |
| `ttlMs` | number | 消息存活期，超期 `MUST` 丢弃并记审计 |
| `idempotencyKey` | string | 幂等键，与 `24` 章口径一致 |

- `kind` 枚举 `MUST` 标准化：`result` / `input-required` / `catalog` / `call` / `approval` / `subscribe` /
  `notify` / `discover` / `read` / `prompt` / `task:start` / `task:update`；
- 缺失 `kind` 时 `MUST` 按 `result` 解释（与 `22-mcp-bridge.md` 的 `resultType` 缺失语义一致）。

## 2. 总线修订

- 订阅与通知语义 `MUST` 对齐 MCP `subscriptions/listen`：单一流 + 订阅类型，`MUST NOT` 依赖重投保证；
- `axp:health:*` `MUST` 支持 **last-value 缓存**，订阅者接入即拿到最新值；
- 发布接口 `SHOULD` 支持 `publish(msg, { durable: true })`，`durable` 消息 `MUST` 落盘后才算发布成功；
- 审计落盘 `MUST` 满足 `retention`（默认 30 天）并在导出时给出签名链（`23-digest-pinning.md` §3）；
- 背压：订阅者队列超限 `MUST` 报错并降级，`MUST NOT` 无限缓存。

## 3. 记忆修订

- 跨端同步冲突策略 `MUST` 可插拔：默认 last-writer-wins，`SHOULD` 支持 CRDT 实现；
- 记忆条目 `SHOULD` 支持加密存储与**导出 / 导入**（导出格式 `MUST` 与 MCP 工具字段映射一致）；
- 导出为 MCP 工具时，`memory.write` / `memory.recall` / `memory.forget` 的字段 `MUST` 与
  `agent.memory` 契约一一对应（见 `22-mcp-bridge.md` §6）；
- 召回评分 `SHOULD` 输出可解释分量（`tags` / `importance` / `pinned` / 时间衰减）。

## 4. 兼容性

- 三章修订全部为**向后兼容的加法**，v1.1 宿主可继续工作；
- 新增字段在 v1.1 侧被忽略而非报错（延续 `20-compatibility-governance.md` §2「只做加法」）；
- 涉及 `kind` 枚举新增值的消息，向 v1.1 对端发送时 `MUST` 降级为 `result` 或 `notify`。
