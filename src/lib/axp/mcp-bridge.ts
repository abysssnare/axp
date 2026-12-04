/**
 * AXP v1.1.0 — MCP 互操作桥接层 (MCP Interop Bridge)
 * P0-1：让 AXP 宿主挂载任意 MCP server，并把 AXP 插件导出给 MCP client
 *
 * 两个方向：
 *  - 入向：AXP 宿主作为 MCP client，把 MCP server 包装成 AXP 插件记录，
 *    tools / resources / prompts 映射为 AXP 扩展点与权限项；
 *  - 出向：active 插件能力导出为 MCP tools/list，供 Claude Desktop / Cursor 等消费。
 *
 * 纯函数 + 可注入存储：不依赖数据库与 Next.js 运行时。
 * 规范依据：spec/22（MCP 兼容附录）。
 */

import {
  DEFAULT_ACTIVE_TOOL_LIMIT,
  MCP_CORE_VERSION,
  MCP_LEGACY_VERSION,
  MCP_BRIDGE_EXTENSION,
  TOOLS_LIST_TOKEN_BUDGET,
} from './types'
import type { McpVersionMode } from './types'

export { MCP_CORE_VERSION, MCP_LEGACY_VERSION, MCP_BRIDGE_EXTENSION }

/** 宿主可协商的 MCP 版本集：核心 + 一个降级目标；更早版本一律不支持 */
export const SUPPORTED_MCP_VERSIONS: readonly string[] = [MCP_CORE_VERSION, MCP_LEGACY_VERSION]

export interface Negotiation {
  ok: boolean
  version: string | null
  mode: McpVersionMode
  code?: string
  detail?: string
}

/** 版本协商：server 声明集合 ∩ 宿主支持集，优先核心版本 */
export function negotiate(serverVersions: string[], requested?: string): Negotiation {
  const offered = serverVersions.filter((v) => SUPPORTED_MCP_VERSIONS.includes(v))
  if (!offered.length) {
    return {
      ok: false,
      version: null,
      mode: 'unsupported',
      code: 'MCP_VERSION_UNSUPPORTED',
      detail: 'server=' + serverVersions.join(',') + ' host=' + SUPPORTED_MCP_VERSIONS.join(','),
    }
  }
  const prefer = requested && offered.includes(requested) ? requested : undefined
  const pick = prefer ?? (offered.includes(MCP_CORE_VERSION) ? MCP_CORE_VERSION : MCP_LEGACY_VERSION)
  return { ok: true, version: pick, mode: pick === MCP_CORE_VERSION ? 'core' : 'legacy' }
}

/** MCP resultType → AXP 封皮 kind；缺失一律按 complete（规范 2026-07-28） */
export function resultTypeToKind(resultType: string | undefined): 'result' | 'input-required' {
  return resultType === 'input_required' ? 'input-required' : 'result'
}

/** AXP 封皮 kind → MCP resultType */
export function kindToResultType(kind: string): 'complete' | 'input_required' {
  return kind === 'input-required' ? 'input_required' : 'complete'
}

export interface McpToolAnnotations {
  readOnlyHint?: boolean
  destructiveHint?: boolean
  idempotentHint?: boolean
  openWorldHint?: boolean
}

export interface McpTool {
  name: string
  description?: string
  inputSchema?: Record<string, unknown>
  annotations?: McpToolAnnotations
}

export interface ToolBinding {
  extensionPoint: string
  permissions: string[]
  gated: boolean
  remote: boolean
}

/**
 * MCP 工具 → AXP 能力绑定（spec/22 表 6）：
 * 只读工具映射 tool:invoke 只读档；destructive / 写语义默认 gated；远端一律加 net:fetch。
 */
export function mapToolToBinding(tool: McpTool, opts: { remote?: boolean } = {}): ToolBinding {
  const a = tool.annotations ?? {}
  const remote = opts.remote ?? false
  const destructive = a.destructiveHint === true || a.readOnlyHint === false
  const permissions = ['tool:invoke']
  if (remote) permissions.push('net:fetch')
  return { extensionPoint: 'agent.tool', permissions, gated: destructive, remote }
}

export interface InputRequest {
  method: string
  params?: Record<string, unknown>
}

export interface InputRequiredEnvelope {
  id: string
  kind: 'input-required'
  source: string
  requestId: string
  inputRequests: InputRequest[]
}

/** MRTR：MCP 返回 input_required 时转 AXP 封皮，由权限代理裁决后再弹窗（不直接执行） */
export function toInputRequiredEnvelope(input: {
  id: string
  source?: string
  requestId: string
  inputRequests: InputRequest[]
}): InputRequiredEnvelope {
  return {
    id: input.id,
    kind: 'input-required',
    source: input.source ?? 'host',
    requestId: input.requestId,
    inputRequests: input.inputRequests,
  }
}

/** 收集用户输入并重放：同一 AXP id 关联、新 JSON-RPC id，保证幂等与审计串联 */
export function collectInputResponses(
  requests: InputRequest[],
  answers: Record<string, unknown>,
): { inputResponses: Record<string, unknown>; missing: string[] } {
  const inputResponses: Record<string, unknown> = {}
  const missing: string[] = []
  for (const r of requests) {
    if (Object.prototype.hasOwnProperty.call(answers, r.method)) {
      inputResponses[r.method] = answers[r.method]
    } else {
      missing.push(r.method)
    }
  }
  return { inputResponses, missing }
}

/** 幂等存储：同一逻辑请求 id 重放必得同一结果（可复现裁决 + 审计串联） */
export class IdempotencyStore {
  private readonly seen = new Map<string, unknown>()

  has(key: string): boolean {
    return this.seen.has(key)
  }

  get(key: string): unknown {
    return this.seen.get(key)
  }

  /** 若 key 已执行过则直接返回缓存结果；否则执行并缓存 */
  run<T>(key: string, fn: () => T): { value: T; replayed: boolean } {
    if (this.seen.has(key)) return { value: this.seen.get(key) as T, replayed: true }
    const value = fn()
    this.seen.set(key, value)
    return { value, replayed: false }
  }

  size(): number {
    return this.seen.size
  }
}

/** token 隔离：宿主全局 token 绝不透传给被桥接 server（spec/22 §4、spec/18） */
export function assertNoTokenPassthrough(input: {
  hostTokenAudience?: string | null
  targetAudience: string
  providedAudience?: string | null
}): { ok: true } | { ok: false; code: string; detail: string } {
  // 优先拦「宿主全局 token 被复用」——这是一票否决的透传，而非普通 audience 不符
  if (
    input.hostTokenAudience &&
    input.providedAudience &&
    input.hostTokenAudience === input.providedAudience
  ) {
    return {
      ok: false,
      code: 'MCP_TOKEN_PASSTHROUGH',
      detail: 'host token reused for bridged server ' + input.targetAudience,
    }
  }
  if (input.providedAudience && input.providedAudience !== input.targetAudience) {
    return {
      ok: false,
      code: 'MCP_AUDIENCE_MISMATCH',
      detail: input.providedAudience + ' != ' + input.targetAudience,
    }
  }
  return { ok: true }
}

/** token 估算：o200k 近似（字符 / 4），用于导出预算与上下文控制 */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4)
}

export interface ExportTool {
  name: string
  description: string
  inputSchema: Record<string, unknown>
  annotations: McpToolAnnotations
}

export interface ExportResult {
  tools: ExportTool[]
  ttlMs: number
  cacheScope: string
  tokens: number
  overBudget: boolean
  code?: string
}

/**
 * 出向导出：active 插件能力 → MCP tools/list。
 * 强制确定性排序（按 pluginId → toolName），带 ttlMs / cacheScope，超预算报错而非静默截断。
 */
export function exportToolsList(
  plugins: { id: string; status: string; tools?: McpTool[] }[],
  opts: { tokenBudget?: number; activeLimit?: number; ttlMs?: number } = {},
): ExportResult {
  const tokenBudget = opts.tokenBudget ?? TOOLS_LIST_TOKEN_BUDGET
  const activeLimit = opts.activeLimit ?? DEFAULT_ACTIVE_TOOL_LIMIT
  const active = plugins
    .filter((p) => p.status === 'active')
    .slice()
    .sort((a, b) => a.id.localeCompare(b.id))

  const tools: ExportTool[] = []
  outer: for (const p of active) {
    for (const t of (p.tools ?? []).slice().sort((a, b) => a.name.localeCompare(b.name))) {
      if (tools.length >= activeLimit) break outer
      const a = t.annotations ?? {}
      tools.push({
        // 强制命名空间 {pluginId}/{toolName}，杜绝跨 server 同名仿冒
        name: p.id + '/' + t.name,
        description: t.description ?? '',
        inputSchema: t.inputSchema ?? { type: 'object' },
        annotations: {
          readOnlyHint: a.readOnlyHint === true,
          destructiveHint: a.destructiveHint === true,
          idempotentHint: a.idempotentHint === true,
          openWorldHint: a.openWorldHint === true,
        },
      })
    }
  }

  const tokens = estimateTokens(JSON.stringify(tools))
  const overBudget = tokens > tokenBudget
  return {
    tools,
    ttlMs: opts.ttlMs ?? 60000,
    cacheScope: 'host',
    tokens,
    overBudget,
    ...(overBudget ? { code: 'MCP_TOOL_BUDGET_EXCEEDED' } : {}),
  }
}
