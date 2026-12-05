/**
 * G 套件 —— MCP 工具注解映射 / 可复现裁决 / 外部策略钩子（对应 spec/29 §6、spec/30 §4）
 * 运行：bun test
 */
import { describe, expect, it } from 'bun:test'
import { decideMcpTool, recordDecision, replayDecision, runPolicyChain } from '../permissions'

describe('G · MCP 注解映射与可复现裁决（spec/29 §6、spec/30 §4）', () => {
  it('G01 只读 MCP 工具 → 仅 tool:invoke 且不 gated', () => {
    const r = decideMcpTool({ readOnlyHint: true })
    expect(r.permissions).toEqual(['tool:invoke'])
    expect(r.gated).toBe(false)
  })

  it('G02 destructive / 远端工具 → gated 且追加 net:fetch', () => {
    const r = decideMcpTool({ destructiveHint: true }, { remote: true })
    expect(r.gated).toBe(true)
    expect(r.permissions).toContain('net:fetch')
    expect(decideMcpTool({ readOnlyHint: false }).gated).toBe(true)
  })

  it('G03 裁决记录对同一输入可复现', () => {
    const a = recordDecision({
      digest: 'sha256:abc',
      policyVersion: 'p1',
      grants: ['tool:invoke'],
      context: { tool: 'echo' },
      required: 'tool:invoke',
    })
    const b = recordDecision({
      digest: 'sha256:abc',
      policyVersion: 'p1',
      grants: ['tool:invoke'],
      context: { tool: 'echo' },
      required: 'tool:invoke',
    })
    expect(a.decision).toBe('grant')
    expect(a.context).toBe(b.context)
  })

  it('G04 授权集变化后重放判定不可复现', () => {
    const rec = recordDecision({
      digest: 'sha256:abc',
      policyVersion: 'p1',
      grants: ['tool:invoke'],
      required: 'tool:invoke',
    })
    expect(replayDecision(rec, 'tool:invoke').reproducible).toBe(true)
    const replayed = replayDecision(rec, 'net:fetch')
    expect(replayed.reproducible).toBe(false)
    expect(replayed.decision).toBe('deny')
  })

  it('G05 策略链 deny 短路并留 trace', () => {
    const r = runPolicyChain([
      { name: 'p1', available: true, decide: () => 'grant' },
      { name: 'p2', available: true, decide: () => 'deny' },
      { name: 'p3', available: true, decide: () => 'grant' },
    ]) as { decision?: string; trace?: unknown[] }
    expect(r.decision).toBe('deny')
    expect(r.trace?.length).toBe(2)
  })

  it('G06 策略钩子缺失 → POLICY_HOOK_UNAVAILABLE', () => {
    const r = runPolicyChain([{ name: 'p1', available: false, decide: () => 'grant' }]) as {
      code?: string
      detail?: string
    }
    expect(r.code).toBe('POLICY_HOOK_UNAVAILABLE')
    expect(r.detail).toBe('p1')
  })
})
