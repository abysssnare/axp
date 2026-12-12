/**
 * AXP v2.0 — 持久化事件总线 (Durable Event Bus)
 * P1-3：规范第 7 章修订 —— 可持久化发布、订阅类型、背压与重放、
 * `axp:health:*` 的 last-value 缓存、审计留存与可导出签名链。
 *
 * 纯函数 + 内存存储：不依赖数据库与 Next.js 运行时，可在任意宿主 / CI 单独测试。
 * 规范依据：spec/29-durable-bus-audit.md。
 */

import { AuditChain } from './audit-chain'
import type { AxpMessage, BusSubscription, SubscriptionKind } from './types'

/** 重放缓冲上限（条，spec/29 §3） */
export const DEFAULT_RETENTION = 64

/** 单个订阅者队列上限；超限即按背压丢弃最旧消息（spec/29 §4） */
export const MAX_SUBSCRIBER_QUEUE = 32

/** 审计留存窗口（条，spec/29 §5） */
export const AUDIT_RETENTION = 512

/** 由主题模式推导匹配类型（spec/29 §2） */
export function subscriptionKind(pattern: string): SubscriptionKind {
  if (pattern === '*') return 'all'
  if (pattern.endsWith('*')) return 'prefix'
  return 'exact'
}

/** 主题匹配：精确 / 前缀 / 全集 */
export function topicMatches(pattern: string, topic: string): boolean {
  const kind = subscriptionKind(pattern)
  if (kind === 'all') return true
  if (kind === 'prefix') return topic.startsWith(pattern.slice(0, -1))
  return pattern === topic
}

/** 保留主题：`axp:*` 仅内核可发布，记忆与健康子域例外（spec/29 §1） */
export function isReservedTopic(topic: string): boolean {
  return topic.startsWith('axp:') && !topic.startsWith('axp:memory:') && !topic.startsWith('axp:health:')
}

export type CheckResult = { ok: true } | { ok: false; code: string; detail: string }

/** 发布权校验：插件不得占用内核保留主题（spec/29 §1） */
export function checkPublish(topic: string, publisher?: { id: string }): CheckResult {
  if (publisher && isReservedTopic(topic)) {
    return {
      ok: false,
      code: 'EPERM',
      detail: 'plugin "' + publisher.id + '" attempted reserved topic "' + topic + '"',
    }
  }
  return { ok: true }
}

/** 订阅权校验：插件默认仅可订阅 `axp:host:*` 与清单列出的主题（spec/29 §2） */
export function checkSubscription(input: {
  subscriber: string
  pattern: string
  isPlugin?: boolean
  declared?: string[]
}):
  | { ok: true; kind: SubscriptionKind }
  | { ok: false; code: 'BUS_SUBSCRIPTION_DENIED'; detail: string } {
  const kind = subscriptionKind(input.pattern)
  if (!input.isPlugin) return { ok: true, kind }
  const declared = input.declared ?? []
  if (input.pattern === '*') {
    return { ok: false, code: 'BUS_SUBSCRIPTION_DENIED', detail: 'wildcard "*" not declared in subscribes[]' }
  }
  if (
    input.pattern.startsWith('axp:') &&
    !input.pattern.startsWith('axp:host:') &&
    !declared.includes(input.pattern)
  ) {
    return {
      ok: false,
      code: 'BUS_SUBSCRIPTION_DENIED',
      detail: 'topic "' + input.pattern + '" not declared in subscribes[]',
    }
  }
  return { ok: true, kind }
}

export interface PublishOutcome {
  ok: boolean
  /** 本次发布的全局序号（失败时为 0） */
  seq: number
  delivered: number
  dropped: number
  code?: string
  detail?: string
}

interface Subscriber {
  sub: BusSubscription
  handler: (msg: AxpMessage) => boolean
  queue: AxpMessage[]
  lastSeq: number
}

/**
 * 持久化事件总线。
 * durable 发布遵循 fail-closed：未由 sink 确证落盘即拒绝投递（spec/29 §1）。
 */
export class DurableBus {
  readonly audit: AuditChain
  private readonly retention: number
  private readonly sink?: (msg: AxpMessage) => boolean
  private readonly buffer: (AxpMessage & { seq: number })[] = []
  private readonly subs = new Map<string, Subscriber>()
  private readonly lastValues = new Map<string, AxpMessage>()
  private seq = 0
  private droppedTotal = 0

  constructor(opts: { retention?: number; sink?: (msg: AxpMessage) => boolean; audit?: AuditChain } = {}) {
    this.retention = opts.retention ?? DEFAULT_RETENTION
    this.sink = opts.sink
    this.audit = opts.audit ?? new AuditChain()
  }

  get length(): number {
    return this.seq
  }

  /** 累计因背压丢弃的消息数（spec/29 §4） */
  droppedCount(): number {
    return this.droppedTotal
  }

  /** 发布：先落盘（durable）→ 审计 → 缓冲 → last-value → 投递给匹配订阅者 */
  publish(msg: AxpMessage, opts: { durable?: boolean; publisher?: { id: string } } = {}): PublishOutcome {
    const chk = checkPublish(msg.type, opts.publisher)
    if (!chk.ok) return { ok: false, seq: 0, delivered: 0, dropped: 0, code: chk.code, detail: chk.detail }

    if (opts.durable) {
      const persisted = this.sink ? this.sink(msg) : false
      if (!persisted) {
        return {
          ok: false,
          seq: 0,
          delivered: 0,
          dropped: 0,
          code: 'BUS_PERSIST_FAILED',
          detail: 'durable publish not confirmed persisted',
        }
      }
    }

    this.seq += 1
    const seq = this.seq
    this.audit.append({
      kind: 'bus.publish',
      subject: msg.type,
      payload: { id: msg.id, source: msg.source, target: msg.target, durable: opts.durable === true },
    })

    const rec = { ...msg, seq }
    this.buffer.push(rec)
    if (this.buffer.length > this.retention) this.buffer.shift()
    if (msg.type.startsWith('axp:health:')) this.lastValues.set(msg.type, msg)

    let delivered = 0
    let dropped = 0
    for (const s of this.subs.values()) {
      if (!topicMatches(s.sub.pattern, msg.type)) continue
      if (msg.target !== null && msg.target !== undefined && msg.target !== s.sub.subscriber) continue
      if (s.handler(msg)) {
        s.lastSeq = seq
        delivered += 1
      } else {
        s.queue.push(msg)
        s.lastSeq = seq
        if (s.queue.length > MAX_SUBSCRIBER_QUEUE) {
          s.queue.shift()
          dropped += 1
          this.droppedTotal += 1
        }
      }
    }
    return { ok: true, seq, delivered, dropped }
  }

  /** 注册订阅（带订阅权校验） */
  subscribe(
    sub: BusSubscription,
    handler: (msg: AxpMessage) => boolean,
    ctx: { isPlugin?: boolean; declared?: string[] } = {},
  ): { ok: true } | { ok: false; code: 'BUS_SUBSCRIPTION_DENIED'; detail: string } {
    const chk = checkSubscription({
      subscriber: sub.subscriber,
      pattern: sub.pattern,
      isPlugin: ctx.isPlugin,
      declared: ctx.declared,
    })
    if (!chk.ok) return chk
    this.subs.set(sub.id, { sub, handler, queue: [], lastSeq: 0 })
    return { ok: true }
  }

  unsubscribe(id: string): boolean {
    return this.subs.delete(id)
  }

  /** `axp:health:*` 的 last-value 缓存：新订阅者可直接取最新值（spec/29 §3） */
  lastValue(topic: string): AxpMessage | undefined {
    return this.lastValues.get(topic)
  }

  /** 断线重连后的重放：先冲刷积压队列，再补投订阅后未见的缓冲消息（spec/29 §3） */
  replayFor(subId: string): { delivered: number; drained: number } {
    const s = this.subs.get(subId)
    if (!s) return { delivered: 0, drained: 0 }
    const drained = s.queue.length
    s.queue = []
    let delivered = 0
    for (const r of this.buffer) {
      if (r.seq <= s.lastSeq) continue
      if (!topicMatches(s.sub.pattern, r.type)) continue
      if (s.handler(r)) {
        s.lastSeq = r.seq
        delivered += 1
      }
    }
    return { delivered, drained }
  }

  auditExport() {
    return this.audit.export()
  }
}

/** 审计留存：仅保留窗口内记录并以之为新起点重建链，保证裁剪后仍可验签（spec/29 §5） */
export function trimAuditChain(chain: AuditChain, retain: number = AUDIT_RETENTION): AuditChain {
  const recs = chain.toJSON()
  if (recs.length <= retain) return chain
  const kept = recs.slice(recs.length - retain)
  const out = new AuditChain(chain.chainId)
  for (const r of kept) out.append({ kind: r.kind, subject: r.subject, payload: r.payload, at: r.at })
  return out
}
