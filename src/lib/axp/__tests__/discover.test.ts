/**
 * D 套件 —— 发现与 Registry（对应 spec/26 §14 发现与 Registry）
 * 运行：bun test
 */
import { describe, expect, it } from 'bun:test'
import {
  AXP_DISCOVER_METHOD,
  DEFAULT_DISCOVER_TTL_MS,
  discover,
  filterRegistry,
  isDiscoverCacheValid,
} from '../discover'
import type { RegistryEntry } from '../discover'

const HOST = {
  supportedVersions: ['2.0.0', '1.1.0'],
  capabilities: { tools: true, resources: true, prompts: false },
  hostLevel: 'AXP-3',
  extensions: ['com.axp/bridge'],
}

const entry = (over: Partial<RegistryEntry> & { id: string }): RegistryEntry => ({
  version: '1.0.0',
  publisher: 'p',
  verified: true,
  reputation: 80,
  axpVersion: '2.0',
  ...over,
})

describe('D · 发现与 Registry（spec/26）', () => {
  it('D01 discover 返回版本 / 能力 / 缓存头', () => {
    const r = discover(HOST)
    expect(r.ok).toBe(true)
    if (r.ok) {
      expect(r.result.protocolVersion).toBe('2.0.0')
      expect(r.result.supportedVersions).toEqual(['2.0.0', '1.1.0'])
      expect(r.result.ttlMs).toBe(DEFAULT_DISCOVER_TTL_MS)
      expect(r.result.cacheScope).toBe('host')
      expect(r.result.extensions).toEqual(['com.axp/bridge'])
    }
  })

  it('D02 方法名与 MCP server/discover 对齐', () => {
    expect(AXP_DISCOVER_METHOD).toBe('plugin/discover')
  })

  it('D03 请求不支持的版本报 UNSUPPORTED_PROTOCOL_VERSION', () => {
    const r = discover(HOST, { protocolVersion: '3.0.0' })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.code).toBe('UNSUPPORTED_PROTOCOL_VERSION')
  })

  it('D04 请求版本命中则采用', () => {
    const r = discover(HOST, { protocolVersion: '1.1.0' })
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.result.protocolVersion).toBe('1.1.0')
  })

  it('D05 capabilities 按请求交集过滤', () => {
    const r = discover(HOST, { capabilities: ['tools'] })
    expect(r.ok).toBe(true)
    if (r.ok) expect(Object.keys(r.result.capabilities)).toEqual(['tools'])
  })

  it('D06 缓存有效期内有效、过期失效', () => {
    const r = discover(HOST)
    if (r.ok) {
      expect(isDiscoverCacheValid(r.result, 1000)).toBe(true)
      expect(isDiscoverCacheValid(r.result, DEFAULT_DISCOVER_TTL_MS + 1)).toBe(false)
    }
  })

  it('D07 Registry 只收录已验签条目', () => {
    const { entries, rejected } = filterRegistry(
      [entry({ id: 'a' }), entry({ id: 'b', verified: false, reputation: 90 })],
      { verifiedOnly: true },
    )
    expect(entries.map((e) => e.id)).toEqual(['a'])
    expect(rejected).toEqual([{ id: 'b', code: 'REGISTRY_NOT_VERIFIED' }])
  })

  it('D08 Registry 按信誉阈值与 AXP 版本过滤', () => {
    const { entries, rejected } = filterRegistry(
      [
        entry({ id: 'a', reputation: 30 }),
        entry({ id: 'b', reputation: 70, axpVersion: '1.1' }),
        entry({ id: 'c', reputation: 70 }),
      ],
      { minReputation: 50, axpVersion: '2.0' },
    )
    expect(entries.map((e) => e.id)).toEqual(['c'])
    expect(rejected.map((r) => r.code).sort()).toEqual([
      'REGISTRY_REPUTATION_TOO_LOW',
      'REGISTRY_VERSION_MISMATCH',
    ])
  })

  it('D09 Registry 确定性排序（信誉降序 → id 升序）', () => {
    const { entries } = filterRegistry([
      entry({ id: 'z', reputation: 70 }),
      entry({ id: 'a', reputation: 70 }),
      entry({ id: 'm', reputation: 90 }),
    ])
    expect(entries.map((e) => e.id)).toEqual(['m', 'a', 'z'])
  })
})
