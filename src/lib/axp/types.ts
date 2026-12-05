/**
 * AXP — Agent eXtension Protocol (智能体扩展协议) v1.1.0
 * 核心类型定义 —— 规范第 3/4/5/6/7 章的类型化投影
 *
 * 本文件是 AXP v1.1.0 规范的权威 TypeScript 契约。
 * 任何实现方（宿主 / 插件 / 工具链）都应基于本契约进行开发。
 */

/* ------------------------------------------------------------------ */
/* 3.1 插件标识                                                        */
/* ------------------------------------------------------------------ */

/** 反向域名式插件标识，如 "axp.core.memory"。全局唯一，注册后不可变更。 */
export type PluginIdentifier = string

/** 语义化版本号（SemVer 2.0.0），格式：MAJOR.MINOR.PATCH */
export type SemVer = string

/* ------------------------------------------------------------------ */
/* 4. 扩展点 (Extension Points)                                        */
/* ------------------------------------------------------------------ */

/** v1.1.0 规范定义的标准扩展点 */
export const EXTENSION_POINTS = {
  /** 记忆系统：写入 / 召回 / 遗忘 / 检索 */
  memory: 'agent.memory',
  /** 工具提供方：供智能体调用的结构化能力 */
  tool: 'agent.tool',
  /** 触发器：向总线注入外部事件的事件源 */
  trigger: 'agent.trigger',
  /** 策略审查：对敏感操作进行运行时拦截 */
  policy: 'agent.policy',
  /** 界面面板：向宿主 UI 注入面板组件 */
  ui: 'ui.panel',
} as const

export type ExtensionPoint = (typeof EXTENSION_POINTS)[keyof typeof EXTENSION_POINTS]

/** 扩展点声明 —— 插件清单 provides 数组的元素 */
export interface ExtensionDeclaration {
  /** 扩展点标识 */
  point: ExtensionPoint
  /** 实现契约的版本，如 "1.1" */
  contract: string
  /** 可选的能力修饰（见各扩展点契约章节） */
  features?: string[]
}

/* ------------------------------------------------------------------ */
/* 7. 权限模型 (Permission Model)                                      */
/* ------------------------------------------------------------------ */

/** v1.1.0 权限目录 —— 共 12 项运行时能力 */
export const PERMISSIONS = [
  'memory:read', // 读取记忆条目
  'memory:write', // 写入 / 修改记忆条目
  'memory:forget', // 删除 / 淘汰记忆条目
  'tool:invoke', // 调用其他插件声明的工具
  'trigger:emit', // 向事件总线发布自定义主题
  'trigger:subscribe', // 订阅任意主题（默认仅可订阅 axp:host:*）
  'policy:enforce', // 注册策略审查回调
  'ui:render', // 渲染界面面板
  'net:fetch', // 发起受限外联请求（需 policy 放行）
  'store:local', // 持久化私有键值数据
  'secret:read', // 读取宿主保管的作用域密钥
  'spawn:worker', // 派生隔离子任务
] as const

export type Permission = (typeof PERMISSIONS)[number]

/** 权限请求的三态结果 */
export type PermissionDecision = 'grant' | 'deny' | 'ask'

/* ------------------------------------------------------------------ */
/* 5. 生命周期 (Lifecycle)                                             */
/* ------------------------------------------------------------------ */

/** 插件生命周期状态机（规范 5.1） */
export const LIFECYCLE_STATES = [
  'registered', // 已注册：清单通过静态校验，尚未解析
  'resolved', // 已解析：依赖满足、权限获批，具备激活条件
  'active', // 活跃：宿主已调用 activate()，正在提供服务
  'degraded', // 降级：心跳超时或部分能力失效，等待恢复或熔断
  'error', // 错误：激活 / 运行期异常，已隔离并停止调度
  'disabled', // 禁用：被策略或用户显式停用，不再参与解析
] as const

export type LifecycleState = (typeof LIFECYCLE_STATES)[number]

/** 合法的状态迁移边（有向无环） */
export const LIFECYCLE_TRANSITIONS: Record<LifecycleState, LifecycleState[]> = {
  registered: ['resolved', 'disabled', 'error'],
  resolved: ['active', 'disabled', 'error'],
  active: ['degraded', 'disabled', 'error'],
  degraded: ['active', 'error', 'disabled'],
  error: ['resolved', 'disabled'],
  disabled: ['registered', 'resolved'],
}

/** 触发迁移的规范动作 */
export type LifecycleAction =
  | 'resolve' // 解析依赖与权限
  | 'activate' // 激活
  | 'deactivate' // 停用（回到 resolved）
  | 'recover' // 从降级恢复
  | 'fail' // 置为错误
  | 'quarantine' // 隔离禁用
  | 'reenable' // 重新启用
  | 'unregister' // 注销并清理

/* ------------------------------------------------------------------ */
/* 6. 消息协议 (Message Contract)                                      */
/* ------------------------------------------------------------------ */

/** 总线消息封皮 —— 所有跨边界通信的统一信封（规范 6.1） */
export interface AxpMessage<T = unknown> {
  /** 消息 id（cuid / uuid），用于请求-响应关联 */
  id: string
  /** 消息类型：axp: 保留前缀为协议消息，plugin: 前缀为插件自定义 */
  type: string
  /** 发布者：插件 id 或 "host" */
  source: string
  /** 定向接收者；null 表示广播 */
  target: string | null
  /** 消息时间戳（ISO 8601） */
  timestamp: string
  /** 业务负载 */
  payload: T
}

/** 请求-响应模式下的响应封皮 */
export interface AxpResponse<T = unknown> extends AxpMessage<T> {
  /** 关联的请求 id */
  inReplyTo: string
  ok: boolean
  error?: { code: string; message: string }
}

/* ------------------------------------------------------------------ */
/* 事件总线主题命名空间（规范 8.2）                                      */
/* ------------------------------------------------------------------ */

export const EVENT_TOPICS = {
  /* 协议保留主题 */
  pluginRegistered: 'axp:plugin:registered',
  pluginResolved: 'axp:plugin:resolved',
  pluginActivated: 'axp:plugin:activated',
  pluginDeactivated: 'axp:plugin:deactivated',
  pluginDegraded: 'axp:plugin:degraded',
  pluginFailed: 'axp:plugin:failed',
  pluginRemoved: 'axp:plugin:removed',
  healthTick: 'axp:health:tick',
  /* 记忆扩展点主题 */
  memoryWritten: 'axp:memory:written',
  memoryRecalled: 'axp:memory:recalled',
  memoryForgotten: 'axp:memory:forgotten',
  /* 策略主题 */
  policyDenied: 'axp:policy:denied',
} as const

export type ReservedTopic = (typeof EVENT_TOPICS)[keyof typeof EVENT_TOPICS]

export type EventLevel = 'debug' | 'info' | 'warn' | 'error'

/* ------------------------------------------------------------------ */
/* 10. 健康检查 / 心跳（v1.1.0 新增）                                    */
/* ------------------------------------------------------------------ */

export interface HealthReport {
  pluginId: PluginIdentifier
  /** 健康分 0-100；低于 40 判定为 degraded */
  score: number
  /** 最近一次心跳时间 */
  lastHeartbeat: string
  /** 心跳间隔（毫秒）；连续 3 次未收到则降级 */
  intervalMs: number
  detail?: Record<string, unknown>
}

/* ------------------------------------------------------------------ */
/* 4. 插件清单 (axp.plugin.json)                                        */
/* ------------------------------------------------------------------ */

/** 插件清单 —— 每个插件分发的必备自描述文件（规范 4.1） */
export interface PluginManifest {
  /** 清单格式版本，固定 "axp-plugin/1.1" */
  $schema: string
  id: PluginIdentifier
  name: string
  version: SemVer
  description: string
  /** 期望的宿主引擎约束，如 ">=1.1.0 <2.0.0" */
  engine: string
  /** 入口模块（相对插件根目录） */
  entry: string
  /** 声明并需要获批的权限 */
  permissions: Permission[]
  /** 提供的扩展点实现 */
  provides: ExtensionDeclaration[]
  /** 依赖的其他插件（含版本范围） */
  dependsOn?: { id: PluginIdentifier; range: string }[]
  /** 事件订阅声明：未声明 trigger:subscribe 时仅可订阅列出的主题 */
  subscribes?: string[]
  /** 心跳间隔（毫秒），0 表示不参与心跳 */
  heartbeatMs?: number
  author?: { name: string; email?: string; url?: string }
  homepage?: string
  license?: string
  tags?: string[]
}

/** 注册表中的插件运行时记录 */
export interface PluginRecord {
  id: string
  pluginId: PluginIdentifier
  name: string
  version: SemVer
  description: string
  category: string
  status: LifecycleState
  permissions: Permission[]
  provides: ExtensionDeclaration[]
  dependsOn: string[]
  manifest: PluginManifest
  health: number
  loadOrder: number
  activations: number
  createdAt: string
  updatedAt: string
}

/** 总线事件的可序列化投递 */
export interface BusEvent {
  id: string
  topic: string
  source: string
  target: string | null
  payload: Record<string, unknown>
  level: EventLevel
  createdAt: string
}

/* ------------------------------------------------------------------ */
/* 12. MCP 互操作桥接 / 完整性 / 审计链（v1.1.0 P0 扩展）                 */
/*     规范依据：spec/22（MCP 兼容附录）、spec/23（摘要固定）、spec/19   */
/* ------------------------------------------------------------------ */

/** 内核对外声明的 AXP 协议版本 */
export const AXP_PROTOCOL_VERSION = '1.1.0'

/** MCP 主兼容目标：核心规范版本（无状态请求 / 响应） */
export const MCP_CORE_VERSION = '2026-07-28'

/** MCP 降级适配目标：旧版握手 / Mcp-Session-Id / SSE 重连 */
export const MCP_LEGACY_VERSION = '2025-11-25'

/** 桥接以 MCP 官方扩展命名注册，不占用 io.modelcontextprotocol 前缀 */
export const MCP_BRIDGE_EXTENSION = 'com.axp/bridge'

/** 单个 tools/list 导出的 token 预算（o200k 口径近似） */
export const TOOLS_LIST_TOKEN_BUDGET = 4000

/** 默认激活能力数上限，超出部分转按需发现 */
export const DEFAULT_ACTIVE_TOOL_LIMIT = 12

/** 版本协商结果模式 */
export type McpVersionMode = 'core' | 'legacy' | 'unsupported'

/** MCP 桥接配置 —— 挂载一个 MCP server 的最小描述 */
export interface McpBridgeConfig {
  /** 传输绑定：本地子进程 / 回环 HTTP / 进程内 / 远程流式 HTTP */
  transport: 'stdio' | 'loopback-http' | 'in-process' | 'streamable-http'
  /** 远端端点；stdio 绑定为空 */
  endpoint?: string
  /** 该 server 独立 token 的作用域（禁与宿主全局 token 混用） */
  audience?: string
  /** 期望协商到的协议版本 */
  preferVersion?: string
}

/** 清单摘要基线 —— 安装期固化，激活前复验（防 rug pull） */
export interface DigestBaseline {
  id: string
  version: SemVer
  publisher: string
  /** 规范化清单的 sha256，形如 "sha256:<64hex>" */
  digest: string
  scheme: 'apk-v3' | 'pinned'
  pinnedAt: string
}

/** 审计哈希链记录 —— 追加写，prevHash 串联，篡改可检 */
export interface AuditRecord {
  seq: number
  at: string
  kind: string
  subject: string | null
  payload: Record<string, unknown>
  prevHash: string
  hash: string
}

/** v1.1.0 P0 扩展新增错误码（详见 spec/19-error-codes.md §9） */
export const P0_ERROR_CODES = [
  'MCP_VERSION_UNSUPPORTED',
  'MCP_TOKEN_PASSTHROUGH',
  'MCP_AUDIENCE_MISMATCH',
  'MCP_TOOL_BUDGET_EXCEEDED',
  'DIGEST_DRIFT',
  'AUDIT_CHAIN_BROKEN',
] as const

export type P0ErrorCode = (typeof P0_ERROR_CODES)[number]

/* ------------------------------------------------------------------ */
/* 13. MCP 互操作 v2.0 通用落盘形态（P1 扩展）                           */
/*     仅供外部工具读取的无依赖投影，保持与宿主实现解耦                   */
/* ------------------------------------------------------------------ */

/** 宿主导出的 outbox 落盘形态（spec/24 §3）：进程重启后据此重建待投递队列 */
export const AXP_OUTBOX_STORAGE = 'axp-outbox/1.0'

/* ------------------------------------------------------------------ */
/* 14. AXP v2.0 演进：传输绑定 / 发现 / 命名空间 / 上下文预算（P1 扩展）   */
/*     规范依据：spec/24（传输绑定）、spec/26（发现与 Registry）、        */
/*     spec/27（上下文预算与命名空间）；错误码见 spec/19 §10             */
/* ------------------------------------------------------------------ */

/** 内核对外声明的 AXP v2.0 协议版本 */
export const AXP_PROTOCOL_VERSION_V2 = '2.0.0'

/** 端侧传输绑定（spec/24 §1）：binder / loopback-HTTP / in-process / stdio */
export const TRANSPORT_BINDINGS = ['binder', 'loopback-http', 'in-process', 'stdio'] as const

export type TransportBinding = (typeof TRANSPORT_BINDINGS)[number]

/** 持久化 outbox 条目的状态（spec/24 §3） */
export type OutboxState = 'pending' | 'sent' | 'acked'

/** 一次性请求的持久化 outbox 条目；断线后按 idempotencyKey 重放 */
export interface OutboxEntry {
  /** 条目 id（本地唯一） */
  id: string
  /** 使用的传输绑定 */
  binding: TransportBinding
  /** 方法名，如 "tools/call" */
  method: string
  /** 请求参数 */
  params: Record<string, unknown>
  /** 幂等键：同一逻辑请求重放时保持不变 */
  idempotencyKey: string
  /** 已尝试投递次数 */
  attempts: number
  /** 状态 */
  state: OutboxState
  createdAt: string
}

/** 发现结果（spec/26）：对齐 MCP `server/discover` 字段 */
export interface DiscoverResult {
  protocolVersion: string
  supportedVersions: string[]
  capabilities: Record<string, boolean>
  /** 清单缓存有效期（毫秒） */
  ttlMs: number
  cacheScope: 'host' | 'global'
  /** 宿主一致性等级 */
  hostLevel: string
  /** 支持的扩展寻址，如 ["com.axp/bridge"] */
  extensions: string[]
}

/** 上下文预算（spec/27）：清单必填字段，约束激活与导出规模 */
export interface ContextBudget {
  /** 默认激活能力数上限 */
  maxActiveCapabilities: number
  /** 单能力描述 token 上限 */
  perCapabilityTokens: number
  /** 上下文总 token 上限 */
  totalTokens: number
  /** 超预算时是否转按需加载（false 则整批拒绝） */
  onDemand: boolean
}

/** v2.0 P1 扩展新增错误码（详见 spec/19-error-codes.md §10） */
export const P1_ERROR_CODES = [
  'NAMESPACE_INVALID',
  'CONTEXT_BUDGET_EXCEEDED',
  'OUTBOX_ATTEMPTS_EXCEEDED',
  'UNSUPPORTED_PROTOCOL_VERSION',
  'TRANSPORT_BINDING_UNSUPPORTED',
  'REGISTRY_NOT_VERIFIED',
  'REGISTRY_REPUTATION_TOO_LOW',
  'REGISTRY_VERSION_MISMATCH',
] as const

export type P1ErrorCode = (typeof P1_ERROR_CODES)[number]

/* ------------------------------------------------------------------ */
/* 15. AXP v2.0 内核改造：持久化总线 / Registry 客户端 / 桥接生命周期 /    */
/*     记忆导出与跨端同步（P1-3 扩展）                                    */
/*     规范依据：spec/29（持久化总线与审计留存）、spec/30（Registry 客户端）、*/
/*     spec/31（桥接生命周期与记忆同步）；错误码见 spec/19-error-codes §11 */
/* ------------------------------------------------------------------ */

/** 订阅匹配类型（spec/29 §2）：精确 / 前缀 / 全集 */
export type SubscriptionKind = 'exact' | 'prefix' | 'all'

/** 持久化总线订阅声明（spec/29 §2） */
export interface BusSubscription {
  /** 订阅 id（宿主内唯一） */
  id: string
  /** 订阅者：插件 id 或 "host" */
  subscriber: string
  /** 主题模式：精确主题 / 以 "*" 结尾的前缀 / 单独 "*" 表示全集 */
  pattern: string
  /** 匹配类型（由 pattern 推导） */
  kind: SubscriptionKind
  /** 是否要求投递前落盘 */
  durable: boolean
}

/** 宿主导出的记忆条目（spec/31 §5）：离线、可加密、可跨端同步的最小单元 */
export interface MemoryEntry {
  /** 所属命名空间（插件 id / 四段式能力域） */
  ns: string
  key: string
  value: unknown
  tags: string[]
  /** 重要度 0–100，用于按需召回排序 */
  importance: number
  /** 是否固定（同步时优先保留） */
  pinned: boolean
  /** 单调修订号，用于跨端冲突判定 */
  rev: number
  updatedAt: string
}

/** Registry 远程索引（spec/30 §1）：签名策展后由宿主拉取 */
export interface RegistryIndex {
  indexVersion: string
  axpVersion: string
  generatedAt: string
  entries: {
    id: string
    version: string
    publisher: string
    digest: string
    verified: boolean
    reputation: number
    axpVersion: string
  }[]
  /** 索引发布者签名；缺失即视为未验签 */
  signature?: { publisher: string; alg: string; value: string }
}

/** v2.0 P1-3 扩展新增错误码（详见 spec/19-error-codes.md §11） */
export const P2_ERROR_CODES = [
  'BUS_SUBSCRIPTION_DENIED',
  'BUS_BACKPRESSURE_DROPPED',
  'BUS_PERSIST_FAILED',
  'REGISTRY_INDEX_UNVERIFIED',
  'BRIDGE_RECONNECT_EXHAUSTED',
  'BRIDGE_PENDING_INPUT_TIMEOUT',
  'MEMORY_EXPORT_INVALID',
  'MEMORY_SYNC_CONFLICT',
  'POLICY_HOOK_UNAVAILABLE',
] as const

export type P2ErrorCode = (typeof P2_ERROR_CODES)[number]
