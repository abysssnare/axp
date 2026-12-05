/**
 * AXP v2.0 — MCP 桥接生命周期 (Bridge Lifecycle)
 * P1-3：规范 §15 续 —— 被桥接 MCP server 崩溃 → `degraded` → 重连 → `active`；
 * MRTR 挂起态以 `active` + `pendingInput` 标记（不新增第七态）；卸载时撤销连接与 token。
 *
 * 纯函数：不依赖数据库与 Next.js 运行时。
 * 规范依据：spec/31-bridge-lifecycle-memory.md。
 */

import { LIFECYCLE_TRANSITIONS } from './types'
import type { LifecycleState } from './types'

/** 重连退避基数（毫秒，spec/31 §2） */
export const BRIDGE_BACKOFF_BASE_MS = 1000
/** 重连最大尝试次数 */
export const BRIDGE_MAX_ATTEMPTS = 5
/** MRTR 挂起态默认超时（毫秒，spec/31 §3） */
export const BRIDGE_PENDING_INPUT_TTL_MS = 300000

/** 桥接失败后的状态迁移（spec/31 §1）：可降级则 `degraded`，否则 `error`；都不可达则维持原状态 */
export function transitionOnFailure(from: LifecycleState): { to: LifecycleState; allowed: boolean } {
  if (LIFECYCLE_TRANSITIONS[from].includes('degraded')) return { to: 'degraded', allowed: true }
  if (LIFECYCLE_TRANSITIONS[from].includes('error')) return { to: 'error', allowed: true }
  return { to: from, allowed: false }
}

export interface ReconnectPlan {
  action: 'retry' | 'giveup'
  delayMs: number
  code?: 'BRIDGE_RECONNECT_EXHAUSTED'
}

/** 断线重连计划（spec/31 §2）：指数退避；第 N 次仍失败即放弃并断桥 */
export function reconnectPlan(
  attempt: number,
  opts: { baseMs?: number; maxAttempts?: number } = {},
): ReconnectPlan {
  const base = opts.baseMs ?? BRIDGE_BACKOFF_BASE_MS
  const max = opts.maxAttempts ?? BRIDGE_MAX_ATTEMPTS
  if (attempt >= max) return { action: 'giveup', delayMs: 0, code: 'BRIDGE_RECONNECT_EXHAUSTED' }
  return { action: 'retry', delayMs: base * Math.pow(2, Math.max(0, attempt)) }
}

/** 重连成功 → 回到 `active`（spec/31 §2） */
export function onReconnected(): { to: 'active'; allowed: true } {
  return { to: 'active', allowed: true }
}

export interface PendingInputState {
  state: LifecycleState
  pendingInput: string | null
}

/** MRTR 挂起标记（spec/31 §3）：仅在 `active` 时挂起，保持六态不变 */
export function markPendingInput(
  cur: PendingInputState,
  requestId: string,
): PendingInputState | { code: string; detail: string } {
  if (cur.state !== 'active') {
    return { code: 'EBADSTATE', detail: 'pendingInput only on active, got ' + cur.state }
  }
  return { state: 'active', pendingInput: requestId }
}

/** 清除挂起标记（输入已收集 / 原请求已按同 id 重放） */
export function clearPendingInput(cur: PendingInputState): PendingInputState {
  return { state: cur.state, pendingInput: null }
}

/** 挂起超时（spec/31 §3）：超时即报 `BRIDGE_PENDING_INPUT_TIMEOUT` 并降级 */
export function expirePendingInput(
  cur: PendingInputState,
  elapsedMs: number,
  ttlMs: number = BRIDGE_PENDING_INPUT_TTL_MS,
): { expired: boolean; code?: 'BRIDGE_PENDING_INPUT_TIMEOUT'; to?: LifecycleState } {
  if (!cur.pendingInput) return { expired: false }
  if (elapsedMs < ttlMs) return { expired: false }
  return { expired: true, code: 'BRIDGE_PENDING_INPUT_TIMEOUT', to: 'degraded' }
}

export interface UninstallPlan {
  /** 与状态机对齐的有序步骤 */
  steps: string[]
  revokeToken: boolean
  clearNamespace: boolean
  closeOutbox: boolean
}

/** 卸载清理计划（spec/31 §4）：先 `disabled`，再撤 token / 清命名空间 / 关 outbox / 发 removed */
export function planUninstall(input: {
  pluginId: string
  hasToken?: boolean
  namespaceEntries?: number
}): UninstallPlan {
  return {
    steps: ['disable-plugin', 'revoke-token', 'clear-outbox', 'clear-namespace', 'emit-axp:plugin:removed'],
    revokeToken: !!input.hasToken,
    clearNamespace: true,
    closeOutbox: true,
  }
}
