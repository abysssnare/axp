/**
 * N 套件 —— 扩展点命名空间与上下文预算（对应 spec/27 跨章约束）
 * 运行：bun test
 */
import { describe, expect, it } from 'bun:test'
import {
  CAPABILITY_NAMESPACE_PATTERN,
  DEFAULT_CONTEXT_BUDGET,
  buildCapabilityName,
  enforceContextBudget,
  validateCapabilityName,
  validateContextBudget,
} from '../namespace'
import type { BudgetItem } from '../namespace'

describe('N · 命名空间与上下文预算（spec/27）', () => {
  it('N01 合法四段式命名空间通过', () => {
    const r = validateCapabilityName('com.example/acme/memory/recall')
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.parts).toEqual(['com.example', 'acme', 'memory', 'recall'])
  })

  it('N02 段数不足被拒', () => {
    const r = validateCapabilityName('com.example/acme/recall')
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.code).toBe('NAMESPACE_INVALID')
  })

  it('N03 大写 / 空段 / 单段域被拒', () => {
    expect(validateCapabilityName('com.example/Acme/memory/recall').ok).toBe(false)
    expect(validateCapabilityName('com.example/acme/memory/').ok).toBe(false)
    expect(CAPABILITY_NAMESPACE_PATTERN.test('com/acme/memory/recall')).toBe(false)
  })

  it('N04 buildCapabilityName 组装四段名', () => {
    expect(
      buildCapabilityName({
        reverseDomain: 'com.example',
        publisher: 'acme',
        plugin: 'memory',
        capability: 'recall',
      }),
    ).toBe('com.example/acme/memory/recall')
  })

  it('N05 默认预算自洽', () => {
    expect(validateContextBudget(DEFAULT_CONTEXT_BUDGET).ok).toBe(true)
    expect(DEFAULT_CONTEXT_BUDGET.maxActiveCapabilities).toBe(12)
  })

  it('N06 预算不自洽时报错', () => {
    const r = validateContextBudget({ maxActiveCapabilities: 100, perCapabilityTokens: 320, totalTokens: 4000 })
    expect(r.ok).toBe(false)
  })

  it('N07 超激活上限转按需（onDemand=true）', () => {
    const items: BudgetItem[] = Array.from({ length: 15 }, (_, i) => ({
      name: 'c' + String(i).padStart(2, '0'),
      tokens: 1,
    }))
    const r = enforceContextBudget(items, {
      maxActiveCapabilities: 3,
      perCapabilityTokens: 10,
      totalTokens: 100,
      onDemand: true,
    })
    expect(r.ok).toBe(true)
    expect(r.kept.length).toBe(3)
    expect(r.dropped.length).toBe(12)
  })

  it('N08 超总预算且 onDemand=false 整批拒绝', () => {
    const items: BudgetItem[] = [
      { name: 'a', tokens: 100 },
      { name: 'b', tokens: 100 },
    ]
    const r = enforceContextBudget(items, {
      maxActiveCapabilities: 10,
      perCapabilityTokens: 200,
      totalTokens: 150,
      onDemand: false,
    })
    expect(r.ok).toBe(false)
    expect(r.code).toBe('CONTEXT_BUDGET_EXCEEDED')
  })

  it('N09 装载确定性（与输入顺序无关）', () => {
    const a: BudgetItem[] = [
      { name: 'b', tokens: 1 },
      { name: 'a', tokens: 1 },
    ]
    const b: BudgetItem[] = [
      { name: 'a', tokens: 1 },
      { name: 'b', tokens: 1 },
    ]
    expect(enforceContextBudget(a).kept.map((x) => x.name)).toEqual(
      enforceContextBudget(b).kept.map((x) => x.name),
    )
  })
})
