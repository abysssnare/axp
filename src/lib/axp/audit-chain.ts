/**
 * AXP v1.1.0 — 审计哈希链 (Audit Hash Chain)
 * P0-2：审计落盘 / 可导出可验签
 *
 * 每条记录以 prevHash 串联，形成防篡改链：任意一条被改写，verify() 立即定位断点。
 * 纯函数 + 内存存储；宿主将 toJSON() 结果追加写入 SQLite / 文件，并可导出签名链头。
 * 规范依据：spec/01 §5.7、spec/07（总线审计）、spec/23 §3。
 */

import { createHash, randomUUID } from 'node:crypto'
import type { AuditRecord } from './types'

/** 创世摘要：链上第一条记录的 prevHash */
export const AUDIT_GENESIS = 'sha256:genesis'

/** 稳定序列化：对象键按字典序，数组保序 */
function canonical(v: unknown): string {
  if (Array.isArray(v)) return '[' + v.map(canonical).join(',') + ']'
  if (v !== null && typeof v === 'object') {
    const obj = v as Record<string, unknown>
    return '{' + Object.keys(obj).sort().map((k) => JSON.stringify(k) + ':' + canonical(obj[k])).join(',') + '}'
  }
  if (v === null) return 'null'
  return JSON.stringify(v)
}

/** 单条记录的链式摘要：prevHash + 规范化字段串接后 sha256 */
export function recordHash(input: {
  seq: number
  at: string
  kind: string
  subject: string | null
  payload: Record<string, unknown>
  prevHash: string
}): string {
  const body = JSON.stringify([
    input.seq,
    input.at,
    input.kind,
    input.subject,
    canonical(input.payload),
    input.prevHash,
  ])
  return 'sha256:' + createHash('sha256').update(body, 'utf8').digest('hex')
}

export type VerifyResult =
  | { ok: true; length: number }
  | { ok: false; code: 'AUDIT_CHAIN_BROKEN'; brokenAt: number }

/** 审计哈希链：追加写 + 完整性校验 + 可导出 */
export class AuditChain {
  private records: AuditRecord[] = []
  readonly chainId: string

  constructor(chainId: string = randomUUID()) {
    this.chainId = chainId
  }

  get length(): number {
    return this.records.length
  }

  /** 链尾摘要；空链返回创世摘要 */
  lastHash(): string {
    return this.records.length ? this.records[this.records.length - 1].hash : AUDIT_GENESIS
  }

  /** 追加一条审计记录并计算链式摘要 */
  append(input: {
    kind: string
    subject?: string | null
    payload?: Record<string, unknown>
    at?: string
  }): AuditRecord {
    const prevHash = this.lastHash()
    const rec: AuditRecord = {
      seq: this.records.length + 1,
      at: input.at ?? new Date().toISOString(),
      kind: input.kind,
      subject: input.subject ?? null,
      payload: input.payload ?? {},
      prevHash,
      hash: '',
    }
    rec.hash = recordHash(rec)
    this.records.push(rec)
    return rec
  }

  /** 全链校验：prevHash 串联 + 逐条摘要复算，返回首个断点 */
  verify(): VerifyResult {
    let prev = AUDIT_GENESIS
    for (const r of this.records) {
      if (r.prevHash !== prev) return { ok: false, code: 'AUDIT_CHAIN_BROKEN', brokenAt: r.seq }
      if (recordHash(r) !== r.hash) return { ok: false, code: 'AUDIT_CHAIN_BROKEN', brokenAt: r.seq }
      prev = r.hash
    }
    return { ok: true, length: this.records.length }
  }

  toJSON(): AuditRecord[] {
    return this.records.slice()
  }

  /** 从落盘记录恢复（SQLite / JSONL 读回后重建链） */
  static fromJSON(records: AuditRecord[], chainId?: string): AuditChain {
    const chain = new AuditChain(chainId)
    chain.records = records.slice()
    return chain
  }

  /** 可导出签名日志：链头 + 长度 + 创世摘要，供 out-of-band 验签 */
  export(genesis: string = AUDIT_GENESIS): {
    chainId: string
    length: number
    head: string
    genesis: string
  } {
    return { chainId: this.chainId, length: this.length, head: this.lastHash(), genesis }
  }
}
