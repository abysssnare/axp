/**
 * M 套件 —— MCP 互操作桥接（对应 spec/22 MCP 兼容附录）
 * 运行：bun test
 */
import { describe, expect, it } from 'bun:test'
import {
  IdempotencyStore,
  assertNoTokenPassthrough,
  collectInputResponses,
  estimateTokens,
  exportToolsList,
  kindToResultType,
  mapToolToBinding,
  negotiate,
  resultTypeToKind,
  toInputRequiredEnvelope,
} from '../mcp-bridge'
import type { McpTool } from '../mcp-bridge'

describe('M · MCP 互操作桥接（spec/22）', () => {
  it('M01 协商到核心版本 2026-07-28', () => {
    const r = negotiate(['2026-07-28'])
    expect(r.ok).toBe(true)
    expect(r.version).toBe('2026-07-28')
    expect(r.mode).toBe('core')
  })

  it('M02 仅支持旧版时转入降级适配', () => {
    const r = negotiate(['2025-11-25'])
    expect(r.ok).toBe(true)
    expect(r.mode).toBe('legacy')
  })

  it('M03 更早版本一律不支持并给出错误码', () => {
    const r = negotiate(['2025-06-18'])
    expect(r.ok).toBe(false)
    expect(r.code).toBe('MCP_VERSION_UNSUPPORTED')
    expect(r.version).toBe(null)
  })

  it('M04 尊重调用方请求的版本', () => {
    const r = negotiate(['2026-07-28', '2025-11-25'], '2025-11-25')
    expect(r.version).toBe('2025-11-25')
    expect(r.mode).toBe('legacy')
  })

  it('M05 resultType 缺失按 complete 处理', () => {
    expect(resultTypeToKind('input_required')).toBe('input-required')
    expect(resultTypeToKind(undefined)).toBe('result')
    expect(resultTypeToKind('complete')).toBe('result')
  })

  it('M06 kind → resultType 反向映射', () => {
    expect(kindToResultType('input-required')).toBe('input_required')
    expect(kindToResultType('result')).toBe('complete')
  })

  it('M07 只读工具自动允许但仍留审计', () => {
    const b = mapToolToBinding({ name: 'read', annotations: { readOnlyHint: true } })
    expect(b.gated).toBe(false)
    expect(b.permissions).toEqual(['tool:invoke'])
  })

  it('M08 destructive 工具默认 gated', () => {
    const b = mapToolToBinding({ name: 'write', annotations: { destructiveHint: true } })
    expect(b.gated).toBe(true)
  })

  it('M09 远端工具追加 net:fetch 权限', () => {
    const b = mapToolToBinding({ name: 'fetch' }, { remote: true })
    expect(b.permissions).toEqual(['tool:invoke', 'net:fetch'])
    expect(b.remote).toBe(true)
  })

  it('M10 MRTR 转 input-required 封皮', () => {
    const e = toInputRequiredEnvelope({
      id: 'axp-1',
      requestId: 'rpc-9',
      inputRequests: [{ method: 'elicitation/create' }],
    })
    expect(e.kind).toBe('input-required')
    expect(e.id).toBe('axp-1')
    expect(e.inputRequests[0].method).toBe('elicitation/create')
  })

  it('M11 收集输入响应齐全', () => {
    const { inputResponses, missing } = collectInputResponses(
      [{ method: 'elicitation/create' }, { method: 'sampling/createMessage' }],
      { 'elicitation/create': { ok: true }, 'sampling/createMessage': { text: 'hi' } },
    )
    expect(missing.length).toBe(0)
    expect(inputResponses['elicitation/create']).toEqual({ ok: true })
  })

  it('M12 缺项时报告 missing，不静默', () => {
    const { missing } = collectInputResponses(
      [{ method: 'elicitation/create' }, { method: 'sampling/createMessage' }],
      { 'elicitation/create': { ok: true } },
    )
    expect(missing).toEqual(['sampling/createMessage'])
  })

  it('M13 幂等存储：同 key 重放不重算', () => {
    const store = new IdempotencyStore()
    let calls = 0
    const first = store.run('req-1', () => {
      calls += 1
      return 'A'
    })
    expect(first.replayed).toBe(false)
    const second = store.run('req-1', () => {
      calls += 1
      return 'B'
    })
    expect(second.replayed).toBe(true)
    expect(second.value).toBe('A')
    expect(calls).toBe(1)
    expect(store.size()).toBe(1)
  })

  it('M14 逐 server 独立 token 且 audience 匹配即放行', () => {
    const r = assertNoTokenPassthrough({ targetAudience: 'bridge:memory', providedAudience: 'bridge:memory' })
    expect(r.ok).toBe(true)
  })

  it('M15 宿主全局 token 透传被拦', () => {
    const r = assertNoTokenPassthrough({
      hostTokenAudience: 'host-global',
      targetAudience: 'bridge:memory',
      providedAudience: 'host-global',
    })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.code).toBe('MCP_TOKEN_PASSTHROUGH')
  })

  it('M16 audience 不符被拦', () => {
    const r = assertNoTokenPassthrough({ targetAudience: 'bridge:memory', providedAudience: 'bridge:other' })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.code).toBe('MCP_AUDIENCE_MISMATCH')
  })

  it('M17 导出工具确定性排序（与输入顺序无关）', () => {
    const toolsA: McpTool[] = [{ name: 'zeta' }, { name: 'alpha' }]
    const pluginsA = [
      { id: 'com.example.b', status: 'active', tools: [{ name: 'only' }] },
      { id: 'com.example.a', status: 'active', tools: toolsA },
    ]
    const pluginsB = [
      { id: 'com.example.a', status: 'active', tools: [{ name: 'alpha' }, { name: 'zeta' }] },
      { id: 'com.example.b', status: 'active', tools: [{ name: 'only' }] },
    ]
    expect(exportToolsList(pluginsA).tools.map((t) => t.name)).toEqual(
      exportToolsList(pluginsB).tools.map((t) => t.name),
    )
  })

  it('M18 导出工具强制命名空间前缀', () => {
    const r = exportToolsList([{ id: 'com.example.a', status: 'active', tools: [{ name: 'tap' }] }])
    expect(r.tools[0].name).toBe('com.example.a/tap')
  })

  it('M19 超预算报 MCP_TOOL_BUDGET_EXCEEDED，不静默截断', () => {
    const long: McpTool = { name: 'big', description: 'x'.repeat(400) }
    const r = exportToolsList([{ id: 'com.example.a', status: 'active', tools: [long] }], {
      tokenBudget: 10,
    })
    expect(r.overBudget).toBe(true)
    expect(r.code).toBe('MCP_TOOL_BUDGET_EXCEEDED')
  })

  it('M20 token 估算按 o200k 近似', () => {
    expect(estimateTokens('abcd')).toBe(1)
    expect(estimateTokens('a'.repeat(400))).toBe(100)
  })
})
