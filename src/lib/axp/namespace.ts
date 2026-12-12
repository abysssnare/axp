/**
 * AXP v2.0 — 扩展点命名空间与上下文预算 (Namespace & Context Budget)
 * P1：规范 §5 / §7 / §10 跨章约束 —— 扩展点命名空间强制四段式，
 * 上下文预算成为清单必填字段。
 *
 * 纯函数：不依赖数据库与 Next.js 运行时。
 * 规范依据：spec/27-context-budget-namespace.md。
 */

import { estimateTokens } from './mcp-bridge'
import type { ContextBudget } from './types'

/**
 * 能力全限定名格式：{reverse-domain}/{publisher}/{plugin}/{capability}。
 * 与 MCP 扩展 vendor 前缀规则同构，从协议层消灭跨发布者同名冲突（spec/27 §1）。
 */
export const CAPABILITY_NAMESPACE_PATTERN =
  /^[a-z0-9]+(?:\.[a-z0-9-]+)+\/[a-z0-9-]+\/[a-z0-9-]+\/[a-z0-9-]+$/

/** 组装四段式能力全限定名 */
export function buildCapabilityName(p: {
  reverseDomain: string
  publisher: string
  plugin: string
  capability: string
}): string {
  return [p.reverseDomain, p.publisher, p.plugin, p.capability].join('/')
}

export type NamespaceCheck =
  | { ok: true; parts: string[] }
  | { ok: false; code: 'NAMESPACE_INVALID'; detail: string }

/** 校验四段式命名空间（spec/27 §1） */
export function validateCapabilityName(name: string): NamespaceCheck {
  if (!CAPABILITY_NAMESPACE_PATTERN.test(name)) {
    return { ok: false, code: 'NAMESPACE_INVALID', detail: name }
  }
  return { ok: true, parts: name.split('/') }
}

/** 默认上下文预算（spec/27 §2） */
export const DEFAULT_CONTEXT_BUDGET: ContextBudget = {
  maxActiveCapabilities: 12,
  perCapabilityTokens: 320,
  totalTokens: 4000,
  onDemand: true,
}

/** 校验清单声明的上下文预算自洽性（spec/27 §2） */
export function validateContextBudget(b: Partial<ContextBudget>): { ok: boolean; errors: string[] } {
  const errors: string[] = []
  const merged = { ...DEFAULT_CONTEXT_BUDGET, ...b }
  if (!(merged.maxActiveCapabilities > 0)) errors.push('maxActiveCapabilities 必须为正整数')
  if (!(merged.perCapabilityTokens > 0)) errors.push('perCapabilityTokens 必须为正整数')
  if (!(merged.totalTokens > 0)) errors.push('totalTokens 必须为正整数')
  if (merged.maxActiveCapabilities * merged.perCapabilityTokens > merged.totalTokens) {
    errors.push('maxActiveCapabilities × perCapabilityTokens 不得超过 totalTokens')
  }
  return { ok: errors.length === 0, errors }
}

export interface BudgetItem {
  name: string
  description?: string
  tokens?: number
}

export interface BudgetResult {
  ok: boolean
  kept: BudgetItem[]
  dropped: string[]
  tokens: number
  code?: string
}

/**
 * 上下文预算落地（spec/27 §2）：确定性排序（按 name）后按序装载，
 * 超激活上限 / 总预算 / 单能力上限时，按 `onDemand` 转按需加载或整批拒绝。
 */
export function enforceContextBudget(
  items: BudgetItem[],
  budget: ContextBudget = DEFAULT_CONTEXT_BUDGET,
): BudgetResult {
  const sorted = items.slice().sort((a, b) => a.name.localeCompare(b.name))
  const kept: BudgetItem[] = []
  const dropped: string[] = []
  let tokens = 0
  for (const it of sorted) {
    const t = it.tokens ?? estimateTokens(it.description ?? '')
    const overCount = kept.length >= budget.maxActiveCapabilities
    const overTokens = tokens + t > budget.totalTokens
    const overSingle = t > budget.perCapabilityTokens
    if (overCount || overTokens || overSingle) {
      if (budget.onDemand) {
        dropped.push(it.name)
        continue
      }
      return { ok: false, kept, dropped, tokens, code: 'CONTEXT_BUDGET_EXCEEDED' }
    }
    kept.push(it)
    tokens += t
  }
  return { ok: true, kept, dropped, tokens }
}
