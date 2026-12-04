/**
 * A 套件 —— 审计哈希链（对应 spec/23 §3 可导出可验签审计）
 * 运行：bun test
 */
import { describe, expect, it } from 'bun:test'
import { AUDIT_GENESIS, AuditChain, recordHash } from '../audit-chain'
import type { AuditRecord } from '../types'

describe('A · 审计哈希链（spec/23）', () => {
  it('A01 追加记录生成递增 seq 与串联 prevHash', () => {
    const chain = new AuditChain('test-chain')
    const r1 = chain.append({ kind: 'plugin.install', subject: 'com.example.hello' })
    const r2 = chain.append({ kind: 'plugin.activate', subject: 'com.example.hello' })
    expect(r1.seq).toBe(1)
    expect(r2.seq).toBe(2)
    expect(r1.prevHash).toBe(AUDIT_GENESIS)
    expect(r2.prevHash).toBe(r1.hash)
    expect(chain.length).toBe(2)
  })

  it('A02 未篡改全链校验通过', () => {
    const chain = new AuditChain()
    for (let i = 0; i < 5; i++) chain.append({ kind: 'tick', payload: { i } })
    expect(chain.verify()).toEqual({ ok: true, length: 5 })
  })

  it('A03 payload 被改写即定位断点', () => {
    const chain = new AuditChain()
    chain.append({ kind: 'invoke', payload: { tool: 'demo.echo' } })
    chain.append({ kind: 'invoke', payload: { tool: 'demo.tap' } })
    const records = chain.toJSON()
    records[0].payload.tool = 'demo.hacked'
    const broken = AuditChain.fromJSON(records).verify()
    expect(broken.ok).toBe(false)
    if (!broken.ok) {
      expect(broken.code).toBe('AUDIT_CHAIN_BROKEN')
      expect(broken.brokenAt).toBe(1)
    }
  })

  it('A04 prevHash 被改写即定位断点', () => {
    const chain = new AuditChain()
    chain.append({ kind: 'a' })
    chain.append({ kind: 'b' })
    const records = chain.toJSON()
    records[1].prevHash = 'sha256:forged'
    const broken = AuditChain.fromJSON(records).verify()
    expect(broken.ok).toBe(false)
    if (!broken.ok) expect(broken.brokenAt).toBe(2)
  })

  it('A05 落盘往返与可导出签名链头', () => {
    const chain = new AuditChain('c1')
    chain.append({ kind: 'install' })
    chain.append({ kind: 'activate' })
    const round = AuditChain.fromJSON(JSON.parse(JSON.stringify(chain.toJSON())), 'c1')
    expect(round.verify()).toEqual({ ok: true, length: 2 })
    const exp = chain.export()
    expect(exp.chainId).toBe('c1')
    expect(exp.length).toBe(2)
    expect(exp.head).toBe(chain.lastHash())
    expect(exp.genesis).toBe(AUDIT_GENESIS)

    // recordHash 是纯函数：同输入必得同摘要
    const rec = chain.toJSON()[0] as AuditRecord
    expect(recordHash(rec)).toBe(rec.hash)
  })
})
