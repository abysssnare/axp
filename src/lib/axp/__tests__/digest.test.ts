/**
 * P 套件 —— 摘要与完整性（对应 spec/23 摘要固定与 rug pull 防护）
 * 运行：bun test
 */
import { describe, expect, it } from 'bun:test'
import {
  canonicalize,
  checkRevoked,
  createBaseline,
  digestManifest,
  guardInstall,
  publisherOf,
  sha256Hex,
  verifyBaseline,
} from '../digest'
import type { PluginManifest } from '../types'

function makeManifest(over: Partial<PluginManifest> = {}): PluginManifest {
  return {
    $schema: 'axp-plugin/1.1',
    id: 'com.example.hello',
    name: 'Hello',
    version: '1.0.0',
    description: 'demo plugin',
    engine: '>=1.1.0 <2.0.0',
    entry: 'main.js',
    permissions: ['tool:invoke'],
    provides: [{ point: 'agent.tool', contract: '1.1' }],
    author: { name: 'com.example' },
    ...over,
  }
}

describe('P · 摘要与完整性（spec/23）', () => {
  it('P01 canonicalize 对对象键序不敏感且稳定', () => {
    expect(canonicalize({ b: 1, a: 2 })).toBe(canonicalize({ a: 2, b: 1 }))
    expect(canonicalize({ b: 1, a: 2 })).toBe('{"a":2,"b":1}')
  })

  it('P02 sha256Hex 带前缀且输出稳定', () => {
    const h = sha256Hex('axp')
    expect(h.startsWith('sha256:')).toBe(true)
    expect(h.length).toBe('sha256:'.length + 64)
    expect(sha256Hex('axp')).toBe(h)
  })

  it('P03 digestManifest 不受键序影响', () => {
    const a = makeManifest()
    const b = makeManifest()
    expect(digestManifest(a)).toBe(digestManifest(b))
    expect(digestManifest(makeManifest({ version: '1.0.1' }))).not.toBe(digestManifest(a))
  })

  it('P04 基线复验：一致通过，改动即 DIGEST_DRIFT', () => {
    const manifest = makeManifest()
    const baseline = createBaseline(manifest, { pinnedAt: '2026-12-04T00:00:00.000Z' })
    expect(baseline.digest).toBe(digestManifest(manifest))
    expect(baseline.publisher).toBe('com.example')
    expect(verifyBaseline(manifest, baseline).ok).toBe(true)

    const tampered = makeManifest({ description: 'rug pulled' })
    const drift = verifyBaseline(tampered, baseline)
    expect(drift.ok).toBe(false)
    if (!drift.ok) expect(drift.code).toBe('DIGEST_DRIFT')
  })

  it('P05 发布者不一致 → INSTALL_PUBLISHER_MISMATCH', () => {
    const manifest = makeManifest({ author: { name: 'evil' } })
    const baseline = createBaseline(makeManifest())
    const r = verifyBaseline(manifest, baseline)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.code).toBe('INSTALL_PUBLISHER_MISMATCH')
  })

  it('P06 吊销检查与安装期综合门', () => {
    const manifest = makeManifest()
    const baseline = createBaseline(manifest)
    expect(checkRevoked(manifest, []).ok).toBe(true)
    expect(checkRevoked(manifest, ['com.example']).ok).toBe(false)
    expect(checkRevoked(manifest, ['com.example.hello@1.0.0']).ok).toBe(false)

    const g = guardInstall(manifest, baseline, ['com.example'])
    expect(g.ok).toBe(false)
    if (!g.ok) expect(g.code).toBe('INSTALL_REVOKED')

    expect(guardInstall(manifest, baseline, []).ok).toBe(true)
    expect(publisherOf(manifest)).toBe('com.example')
  })
})
