/**
 * R 套件 —— Registry 客户端与 MCP 伪插件（对应 spec/30）
 * 运行：bun test
 */
import { describe, expect, it } from 'bun:test'
import { createBaseline } from '../digest'
import {
  bridgePluginId,
  classifyManifestChange,
  mcpServerToPseudoPlugin,
  pullIndex,
  registerWithPinning,
  verifyRegistryIndex,
} from '../registry-client'
import type { McpBridgeConfig, PluginManifest, RegistryIndex } from '../types'

const manifest = (over: Partial<PluginManifest> = {}): PluginManifest => ({
  $schema: 'axp-plugin/1.1',
  id: 'demo.registry',
  name: 'Demo',
  version: '1.0.0',
  description: 'demo',
  engine: '>=1.1.0 <2.0.0',
  entry: 'impl.js',
  permissions: ['tool:invoke'],
  provides: [{ point: 'agent.tool', contract: '1.1' }],
  ...over,
})

const idx = (over: Partial<RegistryIndex> = {}): RegistryIndex => ({
  indexVersion: '1.0',
  axpVersion: '2.0',
  generatedAt: '2026-12-05T00:00:00.000Z',
  entries: [],
  ...over,
})

describe('R · Registry 客户端与 MCP 伪插件（spec/30）', () => {
  it('R01 可信发布者签名的索引通过验签', () => {
    const r = verifyRegistryIndex(
      idx({ signature: { publisher: 'axp.core', alg: 'ed25519', value: 'sig' } }),
      { trustedPublishers: ['axp.core'] },
    )
    expect(r.ok).toBe(true)
    expect((r as { publisher?: string }).publisher).toBe('axp.core')
  })

  it('R02 无签名索引 → REGISTRY_INDEX_UNVERIFIED', () => {
    const r = verifyRegistryIndex(idx()) as { ok: boolean; code?: string }
    expect(r.ok).toBe(false)
    expect(r.code).toBe('REGISTRY_INDEX_UNVERIFIED')
  })

  it('R03 发布者不在信任集 → REGISTRY_INDEX_UNVERIFIED', () => {
    const r = verifyRegistryIndex(
      idx({ signature: { publisher: 'evil', alg: 'ed25519', value: 'sig' } }),
      { trustedPublishers: ['axp.core'] },
    ) as { ok: boolean; code?: string }
    expect(r.ok).toBe(false)
    expect(r.code).toBe('REGISTRY_INDEX_UNVERIFIED')
  })

  it('R04 pullIndex 先验签再按 验签/信誉/版本 策展', () => {
    const index = idx({
      signature: { publisher: 'axp.core', alg: 'ed25519', value: 'sig' },
      entries: [
        { id: 'a', version: '1.0.0', publisher: 'pub', digest: 'sha256:x', verified: true, reputation: 90, axpVersion: '2.0' },
        { id: 'b', version: '1.0.0', publisher: 'pub', digest: 'sha256:y', verified: false, reputation: 90, axpVersion: '2.0' },
        { id: 'c', version: '1.0.0', publisher: 'pub', digest: 'sha256:z', verified: true, reputation: 20, axpVersion: '2.0' },
        { id: 'd', version: '1.0.0', publisher: 'pub', digest: 'sha256:w', verified: true, reputation: 80, axpVersion: '1.1' },
      ],
    })
    const r = pullIndex(index, {
      trustedPublishers: ['axp.core'],
      verifiedOnly: true,
      minReputation: 50,
      axpVersion: '2.0',
    })
    expect(r.ok).toBe(true)
    if (r.ok) {
      expect(r.entries.map((e) => e.id)).toEqual(['a'])
      expect(r.rejected.map((x) => x.id).sort()).toEqual(['b', 'c', 'd'])
    }
  })

  it('R05 首次登记固化摘要基线', () => {
    const r = registerWithPinning(manifest())
    expect(r.action).toBe('accept')
    expect(r.baseline.digest.startsWith('sha256:')).toBe(true)
  })

  it('R06 仅描述变更 → 自动更新基线', () => {
    const m1 = manifest()
    const m2 = manifest({ description: 'demo v2' })
    const chg = classifyManifestChange(m1, m2)
    expect(chg.severity).toBe('descriptive')
    const r = registerWithPinning(m2, { prior: { baseline: createBaseline(m1), manifest: m1 } })
    expect(r.action).toBe('update-baseline')
    expect(r.fields).toContain('description')
  })

  it('R07 权限 / 实现体变更 → 挂起人工确认', () => {
    const m1 = manifest()
    const m2 = manifest({ permissions: ['tool:invoke', 'net:fetch'] })
    const chg = classifyManifestChange(m1, m2)
    expect(chg.severity).toBe('material')
    const r = registerWithPinning(m2, { prior: { baseline: createBaseline(m1), manifest: m1 } })
    expect(r.action).toBe('suspend')
    expect(r.fields).toContain('permissions')
  })

  it('R08 MCP server 伪插件登记：确定性 id 与 net:fetch', () => {
    const cfg: McpBridgeConfig = {
      transport: 'streamable-http',
      endpoint: 'https://mcp.example/rpc',
      audience: 'mcp.example',
    }
    const p = mcpServerToPseudoPlugin(cfg)
    expect(p.isBridge).toBe(true)
    expect(p.permissions).toContain('net:fetch')
    expect(mcpServerToPseudoPlugin(cfg).pluginId).toBe(p.pluginId)
    expect(bridgePluginId({ transport: 'stdio' })).not.toBe(p.pluginId)
  })
})
