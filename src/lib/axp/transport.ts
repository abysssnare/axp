/**
 * AXP v2.0 — 传输绑定与持久化 outbox (Transport Binding)
 * P1：规范 §12 —— binder / loopback-HTTP / in-process / stdio 四种绑定，
 * 一次性请求 + 持久化 outbox，断线重放与幂等键。
 *
 * 纯函数 + 内存存储：不依赖数据库与 Next.js 运行时，可在任意宿主 / CI 单独测试。
 * 规范依据：spec/24-transport-binding.md。
 */

import { canonicalize, sha256Hex } from './digest'
import { TRANSPORT_BINDINGS } from './types'
import type { OutboxEntry, TransportBinding } from './types'

export { TRANSPORT_BINDINGS }

/** 断线重放的最大尝试次数（spec/24 §3.3） */
export const MAX_OUTBOX_ATTEMPTS = 5

/** 绑定能力矩阵（spec/24 §1 表 1） */
export interface BindingCapabilities {
  /** 进程重启后连接是否可重建 */
  persistent: boolean
  /** 是否保证消息有序 */
  ordered: boolean
  /** 是否支持双向流 */
  duplex: boolean
  /** 是否跨进程 */
  crossProcess: boolean
  /** 单条消息字节上限（近似） */
  maxPayload: number
}

export const BINDING_CAPABILITIES: Record<TransportBinding, BindingCapabilities> = {
  binder: { persistent: false, ordered: true, duplex: true, crossProcess: true, maxPayload: 1024 * 1024 },
  'loopback-http': {
    persistent: true,
    ordered: false,
    duplex: false,
    crossProcess: true,
    maxPayload: 4 * 1024 * 1024,
  },
  'in-process': {
    persistent: false,
    ordered: true,
    duplex: true,
    crossProcess: false,
    maxPayload: Number.MAX_SAFE_INTEGER,
  },
  stdio: { persistent: false, ordered: true, duplex: true, crossProcess: true, maxPayload: 8 * 1024 * 1024 },
}

export function isTransportBinding(v: string): v is TransportBinding {
  return (TRANSPORT_BINDINGS as readonly string[]).includes(v)
}

/** 断言绑定合法，否则抛 `TRANSPORT_BINDING_UNSUPPORTED`（spec/24 §1） */
export function assertBinding(v: string): TransportBinding {
  if (!isTransportBinding(v)) {
    throw new Error('TRANSPORT_BINDING_UNSUPPORTED: ' + v)
  }
  return v
}

/** 幂等键：对 {binding, method, params} 取规范化 sha256，重放时保持稳定（spec/24 §3.2） */
export function makeIdempotencyKey(input: {
  binding: TransportBinding
  method: string
  params?: unknown
}): string {
  return 'idem_' + sha256Hex(canonicalize([input.binding, input.method, input.params ?? null]))
}

/**
 * 持久化 outbox：一次性请求先入队，投递成功再 ack；断线后按 idempotencyKey 重放。
 * 同一逻辑请求重复入队被幂等折叠，绝不重复投递。
 */
export class Outbox {
  private readonly byId = new Map<string, OutboxEntry>()
  private seq = 0

  /** 入队；同 idempotencyKey 已存在则返回既有条目（幂等） */
  enqueue(input: {
    binding: TransportBinding
    method: string
    params?: Record<string, unknown>
    idempotencyKey?: string
    at?: string
  }): { entry: OutboxEntry; duplicate: boolean } {
    const key =
      input.idempotencyKey ??
      makeIdempotencyKey({ binding: input.binding, method: input.method, params: input.params })
    for (const e of this.byId.values()) {
      if (e.idempotencyKey === key) return { entry: e, duplicate: true }
    }
    this.seq += 1
    const entry: OutboxEntry = {
      id: 'ob_' + this.seq,
      binding: input.binding,
      method: input.method,
      params: input.params ?? {},
      idempotencyKey: key,
      attempts: 0,
      state: 'pending',
      createdAt: input.at ?? new Date().toISOString(),
    }
    this.byId.set(entry.id, entry)
    return { entry, duplicate: false }
  }

  get(id: string): OutboxEntry | undefined {
    return this.byId.get(id)
  }

  /** 未确认条目，按入队顺序 */
  pending(): OutboxEntry[] {
    return [...this.byId.values()].filter((e) => e.state !== 'acked')
  }

  size(): number {
    return this.byId.size
  }

  /** 记一次投递尝试：pending → sent，attempts 递增 */
  markSent(id: string): OutboxEntry {
    const e = this.require(id)
    e.attempts += 1
    e.state = 'sent'
    return e
  }

  /** 确认送达：sent → acked */
  ack(id: string): OutboxEntry {
    const e = this.require(id)
    e.state = 'acked'
    return e
  }

  /** 持久化视图（可写入 SQLite / 文件），供进程重启后重放 */
  storageView(): OutboxEntry[] {
    return [...this.byId.values()].map((e) => ({ ...e }))
  }

  /** 从落盘记录恢复队列（同时校正内部序号） */
  static fromJSON(entries: OutboxEntry[]): Outbox {
    const out = new Outbox()
    for (const e of entries) {
      out.byId.set(e.id, { ...e })
      const n = Number(e.id.replace(/^ob_/, ''))
      if (Number.isFinite(n) && n > out.seq) out.seq = n
    }
    return out
  }

  private require(id: string): OutboxEntry {
    const e = this.byId.get(id)
    if (!e) throw new Error('ENOTFOUND: outbox entry ' + id)
    return e
  }
}

export type ReconnectAction = 'replay' | 'drop' | 'hold'

/** 断线重连后的处置决策（spec/24 §3.3）：未确认即重放，超次或已确认即丢弃 */
export function planReconnect(
  entry: OutboxEntry,
  opts: { maxAttempts?: number } = {},
): { action: ReconnectAction; reason: string } {
  const max = opts.maxAttempts ?? MAX_OUTBOX_ATTEMPTS
  if (entry.state === 'acked') return { action: 'drop', reason: 'already-acked' }
  if (entry.attempts >= max) return { action: 'drop', reason: 'OUTBOX_ATTEMPTS_EXCEEDED' }
  return { action: 'replay', reason: 'idempotent-replay' }
}
