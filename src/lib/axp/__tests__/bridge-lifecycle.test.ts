/**
 * K 套件 —— MCP 桥接生命周期（对应 spec/31 §1–§4）
 * 运行：bun test
 */
import { describe, expect, it } from 'bun:test'
import {
  BRIDGE_MAX_ATTEMPTS,
  BRIDGE_PENDING_INPUT_TTL_MS,
  clearPendingInput,
  expirePendingInput,
  markPendingInput,
  onReconnected,
  planUninstall,
  reconnectPlan,
  transitionOnFailure,
} from '../bridge-lifecycle'

describe('K · MCP 桥接生命周期（spec/31）', () => {
  it('K01 active 失败降级为 degraded', () => {
    expect(transitionOnFailure('active')).toEqual({ to: 'degraded', allowed: true })
  })

  it('K02 degraded 再失败收口为 error；disabled 不可迁移', () => {
    expect(transitionOnFailure('degraded')).toEqual({ to: 'error', allowed: true })
    expect(transitionOnFailure('registered')).toEqual({ to: 'error', allowed: true })
    expect(transitionOnFailure('disabled')).toEqual({ to: 'disabled', allowed: false })
  })

  it('K03 指数退避重连，超次放弃报 BRIDGE_RECONNECT_EXHAUSTED', () => {
    expect(reconnectPlan(0)).toEqual({ action: 'retry', delayMs: 1000 })
    expect(reconnectPlan(1).delayMs).toBe(2000)
    expect(reconnectPlan(2).delayMs).toBe(4000)
    const give = reconnectPlan(BRIDGE_MAX_ATTEMPTS)
    expect(give.action).toBe('giveup')
    expect(give.code).toBe('BRIDGE_RECONNECT_EXHAUSTED')
  })

  it('K04 重连成功回到 active', () => {
    expect(onReconnected()).toEqual({ to: 'active', allowed: true })
  })

  it('K05 MRTR 挂起仅限 active，且不新增第七态', () => {
    expect(markPendingInput({ state: 'active', pendingInput: null }, 'req-1')).toEqual({
      state: 'active',
      pendingInput: 'req-1',
    })
    const bad = markPendingInput({ state: 'degraded', pendingInput: null }, 'req-1') as { code?: string }
    expect(bad.code).toBe('EBADSTATE')
    expect(clearPendingInput({ state: 'active', pendingInput: 'req-1' })).toEqual({
      state: 'active',
      pendingInput: null,
    })
  })

  it('K06 挂起超时报 BRIDGE_PENDING_INPUT_TIMEOUT 并降级', () => {
    const r = expirePendingInput(
      { state: 'active', pendingInput: 'req-1' },
      BRIDGE_PENDING_INPUT_TTL_MS + 1,
    )
    expect(r.expired).toBe(true)
    expect(r.code).toBe('BRIDGE_PENDING_INPUT_TIMEOUT')
    expect(r.to).toBe('degraded')
    expect(expirePendingInput({ state: 'active', pendingInput: 'req-1' }, 1000).expired).toBe(false)
    expect(expirePendingInput({ state: 'active', pendingInput: null }, 1e9).expired).toBe(false)
  })

  it('K07 卸载清理计划：撤 token / 清命名空间 / 关 outbox', () => {
    const p = planUninstall({ pluginId: 'mcp.ab', hasToken: true, namespaceEntries: 3 })
    expect(p.revokeToken).toBe(true)
    expect(p.closeOutbox).toBe(true)
    expect(p.clearNamespace).toBe(true)
    expect(p.steps[p.steps.length - 1]).toBe('emit-axp:plugin:removed')
  })
})
