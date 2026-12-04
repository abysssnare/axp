# 22 · MCP 互操作桥接（规范性）

> 状态：Stable（v1.1.0 P0 落地）· 适用 AXP v1.1.0 · 最后更新 2026-12-04
> 本文件定义 AXP 宿主与 MCP 核心规范 **2026-07-28** 的双向桥接契约：版本协商、原语映射、
> MRTR 重放、token 隔离与工具导出预算。参考实现见参考内核 `mcp-bridge` 模块；
> 错误码见 `19-error-codes.md`。

## 1. 定位：MCP 负责连接世界，AXP 负责管住设备

AXP 与 MCP 不是竞争关系，而是分工：

- **MCP**：跨组织的网络工具总线。2026-07-28 版把协议改写为「无状态请求 / 响应 + 扩展」，
  移除握手与 `Mcp-Session-Id`，新增必实现的 `server/discover`、MRTR 与 `subscriptions/listen`。
- **AXP**：宿主内的执行治理层。生命周期、健康熔断、权限三态、强制审计、依赖拓扑、
  离线记忆由宿主裁决。

桥接层是两者唯一的连接点，分两个方向：

| 方向 | 角色 | 落点 |
|---|---|---|
| 入向 | AXP 宿主作为 MCP client | 每个 MCP server 包装为一个 AXP 插件记录（伪插件） |
| 出向 | AXP 宿主作为 MCP server | active 插件能力导出为 `tools/list`，供 MCP client 消费 |

桥接层 `MUST NOT` 绕过内核裁决：它只做协议转换，生命周期 / 权限 / 审计一律仍走 AXP 内核。

## 2. 版本协商

宿主 `MUST` 支持以下版本集，其它版本 `MUST` 以 `MCP_VERSION_UNSUPPORTED` 拒绝：

| 版本 | 模式 | 处理 |
|---|---|---|
| 2026-07-28 | core | 直接使用；无 `initialize` 握手，优先 `server/discover` |
| 2025-11-25 | legacy | 走降级适配器：`initialize` 握手、支持 `Mcp-Session-Id`、SSE 重连 |
| ≤ 2025-06-18 | unsupported | 拒绝，报 `MCP_VERSION_UNSUPPORTED` |

协商优先核心版本；调用方显式请求且落在支持集内时尊重请求值。后续 MCP 版本按
`20-compatibility-governance.md` 的「核心 + Stable 扩展」策略增量适配。

## 3. 原语映射

| MCP 概念 | AXP 扩展点 | AXP 权限项 | 封皮 kind | 备注 |
|---|---|---|---|---|
| `server/discover` | `bridge.discover` | 无（只读元数据） | `discover` | 结果含 `ttlMs`，缓存到 registry |
| `tools/list` | `bridge.catalog` | `tool:invoke`（只读档） | `catalog` | 摘要 pinning，超预算拒注册 |
| `tools/call`（只读） | `tool.invoke` | `tool:invoke` | `call` / `result` | 自动允许，仍留审计 |
| `tools/call`（destructive） | `tool.invoke` | `tool:invoke` + `gated` | `call` → `approval` | 首次与策略变更时问用户 |
| `resources/read` | `resource.read` | `store:local` + 域能力 | `read` | SAF 域需 `axp://` 域适配 |
| `prompts/get` | `prompt.render` | `ui:render` | `prompt` | 模板内容视为不可信 |
| `InputRequiredResult` | `bridge.input-required` | `gated` 或 `policy:enforce` | `input-required` | 同 AXP `id` 重放 |
| `subscriptions/listen` | `bridge.subscribe` | `trigger:subscribe` | `subscribe` / `notify` | 断流降级，不保证重投 |
| `tasks/get` / `tasks/update` | `task.*` | `spawn:worker`（受限） | `task:start` / `task:update` | 映射为受 Doze 约束的后台作业 |

`resultType` 与 AXP `kind` `MUST NOT` 一对一硬绑：桥接层做双向转换，
`input_required` ↔ `input-required`，其余一律 `complete` ↔ `result`。

## 4. MRTR 与幂等重放

服务端需要用户输入时 `MUST` 返回 `resultType: "input_required"`。桥接契约：

1. 桥接器 `MUST NOT` 直接弹窗，而是转 `kind: "input-required"` 封皮进总线；
2. 权限代理按 `gated` 裁决并收集输入；
3. 以**同一 AXP `id`**、新 JSON-RPC `id` 重放原请求并携带 `inputResponses`；
4. 同一 `id` 在 `idempotencyKey` 未变时 `MUST` 重放得到同一结果与同一裁决。

## 5. token 隔离

- 每个被桥接 server `MUST` 使用独立 token 与独立 `audience`；
- 宿主全局 token `MUST NOT` 透传给任何被桥接 server（`MCP_TOKEN_PASSTHROUGH`）；
- `audience` 与目标资源不符 `MUST` 拒绝（`MCP_AUDIENCE_MISMATCH`）；
- token `MUST NOT` 进入总线载荷与审计记录，只以 `secret:read` 裁决结果交桥接器内存使用。

## 6. 出向导出与预算

- 工具 `MUST` 以 `{pluginId}/{toolName}` 全限定名导出，禁止裸名（杜绝同名仿冒）；
- 导出 `MUST` 确定性排序（pluginId → toolName），并对齐 `ttlMs` / `cacheScope`；
- 单个 `tools/list` 的 token 预算 `MUST` ≤ 4000（o200k 近似口径），默认激活能力
  `MUST` ≤ 12 个，超出转按需发现；超预算 `MUST` 报 `MCP_TOOL_BUDGET_EXCEEDED`，`MUST NOT` 静默截断；
- `agent.memory` `SHOULD` 导出为 `memory.write` / `memory.recall` 等工具。

## 7. 一致性

桥接用例见「M 套件」（M01–M20）与「I 套件」（完整性），与 `12-host-conformance.md`
的 C / S 套件在 CI 中并列执行。
