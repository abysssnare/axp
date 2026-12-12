/**
 * AXP v1.1.0 — 权限代理 (Permission Broker)
 * 规范第 7 章：能力目录 / 三态裁决 / 策略链
 */

import { PERMISSIONS, type Permission, type PermissionDecision } from './types'
import type { McpToolAnnotations } from './mcp-bridge'
import { canonicalize, sha256Hex } from './digest'

/** 静态校验清单中的权限声明是否合法 */
export function validatePermissions(declared: string[]): {
  ok: boolean
  unknown: string[]
} {
  const catalog = new Set<string>(PERMISSIONS)
  const unknown = declared.filter((p) => !catalog.has(p))
  return { ok: unknown.length === 0, unknown }
}

/**
 * 三态裁决。宿主的策略链按顺序执行：
 *  - 任一 deny → 立即拒绝
 *  - 全部 grant → 批准
 *  - 出现 ask 且无 deny → 升级为用户确认（演练场中默认批准）
 */
export function decide(
  granted: Permission[],
  required: Permission,
  policyChain: PermissionDecision[] = ['grant'],
): PermissionDecision {
  if (!granted.includes(required)) return 'deny'
  if (policyChain.includes('deny')) return 'deny'
  if (policyChain.includes('ask')) return 'ask'
  return 'grant'
}

/** 敏感权限集合：裁决为 ask 的默认场景 */
export const SENSITIVE_PERMISSIONS: Permission[] = [
  'net:fetch',
  'secret:read',
  'spawn:worker',
]

/** 权限的人类可读说明（UI 展示用） */
export const PERMISSION_DESCRIPTIONS: Record<Permission, string> = {
  'memory:read': '读取记忆条目',
  'memory:write': '写入 / 修改记忆条目',
  'memory:forget': '删除 / 淘汰记忆条目',
  'tool:invoke': '调用其他插件声明的工具',
  'trigger:emit': '向事件总线发布自定义主题',
  'trigger:subscribe': '订阅任意总线主题',
  'policy:enforce': '注册策略审查回调',
  'ui:render': '渲染界面面板',
  'net:fetch': '发起受限外联请求',
  'store:local': '持久化私有键值数据',
  'secret:read': '读取作用域密钥',
  'spawn:worker': '派生隔离子任务',
}

/* ------------------------------------------------------------------ */
/* 16. MCP 工具注解映射 / 可复现裁决 / 外部策略钩子（P1-3 扩展）           */
/*     规范依据：spec/22 表 6、spec/30 §4、spec/29 §6                     */
/* ------------------------------------------------------------------ */

/** MCP 工具注解 → 权限项与三态裁决（spec/22 表 6）：只读放行，destructive / 远端加固 */
export function decideMcpTool(
  annotations: McpToolAnnotations = {},
  opts: { remote?: boolean } = {},
): { permissions: Permission[]; gated: boolean; remote: boolean } {
  const remote = opts.remote ?? false
  const destructive = annotations.destructiveHint === true || annotations.readOnlyHint === false
  const permissions: Permission[] = ['tool:invoke']
  if (remote) permissions.push('net:fetch')
  return { permissions, gated: destructive, remote }
}

export interface DecisionRecord {
  /** 清单摘要（防 TOCTOU） */
  digest: string
  /** 策略链版本 */
  policyVersion: string
  /** 授权集合快照 */
  grants: Permission[]
  /** 请求上下文的规范化摘要 */
  context: string
  /** 裁决结果 */
  decision: PermissionDecision
}

/** 记录一次 gated 裁决：输入规范化摘要 + 三态结果，保证可复现（spec/30 §4） */
export function recordDecision(input: {
  digest: string
  policyVersion: string
  grants: Permission[]
  context?: Record<string, unknown>
  required: Permission
  policyChain?: PermissionDecision[]
}): DecisionRecord {
  const context = sha256Hex(canonicalize(input.context ?? null))
  const decision = decide(input.grants, input.required, input.policyChain)
  return {
    digest: input.digest,
    policyVersion: input.policyVersion,
    grants: input.grants.slice(),
    context,
    decision,
  }
}

/** 重放裁决：同一（摘要 / 策略版本 / 授权集 / 上下文）必得同一结果（spec/30 §4） */
export function replayDecision(
  record: DecisionRecord,
  required: Permission,
  policyChain?: PermissionDecision[],
): { reproducible: boolean; decision: PermissionDecision } {
  const decision = decide(record.grants, required, policyChain)
  return { reproducible: decision === record.decision, decision }
}

export interface PolicyHook {
  name: string
  available: boolean
  decide: () => PermissionDecision
}

/** 策略链执行（spec/29 §6）：可用钩子按序；deny / ask 短路；缺钩子即拒绝该次调用 */
export function runPolicyChain(hooks: PolicyHook[]):
  | { decision: PermissionDecision; trace: { hook: string; decision: PermissionDecision }[] }
  | { code: 'POLICY_HOOK_UNAVAILABLE'; detail: string } {
  const trace: { hook: string; decision: PermissionDecision }[] = []
  for (const h of hooks) {
    if (!h.available) return { code: 'POLICY_HOOK_UNAVAILABLE', detail: h.name }
    const d = h.decide()
    trace.push({ hook: h.name, decision: d })
    if (d === 'deny') return { decision: 'deny', trace }
    if (d === 'ask') return { decision: 'ask', trace }
  }
  return { decision: 'grant', trace }
}
