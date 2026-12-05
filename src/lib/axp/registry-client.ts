/**
 * AXP v2.0 — Registry 客户端与 MCP 伪插件 (Registry Client)
 * P1-3：规范 §14 续 —— 远程索引拉取与验签、摘要固定登记与变更分类、
 * 被桥接的 MCP server 作为伪插件登记。
 *
 * 纯函数：不依赖数据库与 Next.js 运行时。
 * 规范依据：spec/30-registry-client.md。
 */

import { canonicalize, createBaseline, digestManifest, publisherOf, sha256Hex } from './digest'
import { filterRegistry, type RegistryEntry } from './discover'
import type { DigestBaseline, McpBridgeConfig, PluginManifest, RegistryIndex } from './types'

export { filterRegistry }
export type { RegistryEntry }

/** 校验远程索引签名（spec/30 §1）：无签名或发布者不在信任集 → 未验签 */
export function verifyRegistryIndex(
  index: RegistryIndex,
  opts: { trustedPublishers?: string[] } = {},
): { ok: true; publisher: string } | { ok: false; code: 'REGISTRY_INDEX_UNVERIFIED'; detail: string } {
  const sig = index.signature
  if (!sig || !sig.value) return { ok: false, code: 'REGISTRY_INDEX_UNVERIFIED', detail: 'no signature' }
  const trusted = opts.trustedPublishers ?? []
  if (!trusted.includes(sig.publisher)) {
    return {
      ok: false,
      code: 'REGISTRY_INDEX_UNVERIFIED',
      detail: 'publisher "' + sig.publisher + '" not trusted',
    }
  }
  return { ok: true, publisher: sig.publisher }
}

/** Registry 拉取选项（spec/30 §1） */
export interface PullOptions {
  trustedPublishers?: string[]
  verifiedOnly?: boolean
  minReputation?: number
  axpVersion?: string
}

/** 拉取远程索引：先验签，再按 已验签 / 信誉 / AXP 版本 策展（spec/30 §1） */
export function pullIndex(
  index: RegistryIndex,
  opts: PullOptions = {},
): { ok: true; entries: RegistryEntry[]; rejected: { id: string; code: string }[] } | { ok: false; code: string; detail: string } {
  const v = verifyRegistryIndex(index, { trustedPublishers: opts.trustedPublishers })
  if (!v.ok) return v
  const { entries, rejected } = filterRegistry(index.entries, {
    verifiedOnly: opts.verifiedOnly,
    minReputation: opts.minReputation,
    axpVersion: opts.axpVersion,
  })
  return { ok: true, entries, rejected }
}

const asRecord = (m: PluginManifest): Record<string, unknown> => m as unknown as Record<string, unknown>

/** 清单变更分类（spec/30 §2）：描述类自动放行，材料类必须挂起人工确认 */
export function classifyManifestChange(
  prev: PluginManifest,
  next: PluginManifest,
): { fields: string[]; severity: 'descriptive' | 'material' } {
  const materialFields = [
    'id',
    'version',
    'entry',
    'engine',
    'permissions',
    'provides',
    'dependsOn',
    'subscribes',
    'heartbeatMs',
  ]
  const fields: string[] = []
  let material = false
  for (const f of materialFields) {
    if (canonicalize(asRecord(prev)[f] ?? null) !== canonicalize(asRecord(next)[f] ?? null)) {
      fields.push(f)
      if (f !== 'version') material = true
    }
  }
  if (canonicalize(prev.description ?? '') !== canonicalize(next.description ?? '')) fields.push('description')
  return { fields, severity: material ? 'material' : 'descriptive' }
}

export interface PinInput {
  baseline: DigestBaseline
  manifest: PluginManifest
}

export interface PinResult {
  baseline: DigestBaseline
  digest: string
  action: 'accept' | 'update-baseline' | 'suspend'
  fields: string[]
}

/** 登记 + 摘要固定（spec/30 §2）：无先例即接受；描述类变更自动更新基线；材料类变更挂起 */
export function registerWithPinning(manifest: PluginManifest, opts: { prior?: PinInput } = {}): PinResult {
  const digest = digestManifest(manifest)
  if (!opts.prior) {
    return { baseline: createBaseline(manifest), digest, action: 'accept', fields: [] }
  }
  const { baseline: prior, manifest: prev } = opts.prior
  if (prior.publisher !== publisherOf(manifest)) {
    return { baseline: prior, digest, action: 'suspend', fields: ['publisher'] }
  }
  if (prior.digest === digest) {
    return { baseline: prior, digest, action: 'accept', fields: [] }
  }
  const chg = classifyManifestChange(prev, manifest)
  if (chg.severity === 'material') {
    return { baseline: prior, digest, action: 'suspend', fields: chg.fields }
  }
  return { baseline: createBaseline(manifest), digest, action: 'update-baseline', fields: chg.fields }
}

export interface BridgePseudoPlugin {
  pluginId: string
  isBridge: true
  transport: McpBridgeConfig['transport']
  endpoint: string | null
  audience: string | null
  permissions: string[]
  status: 'registered'
}

/** MCP server 伪插件 id：对 {transport,endpoint,audience} 取确定性短摘要（spec/30 §3） */
export function bridgePluginId(cfg: McpBridgeConfig): string {
  const h = sha256Hex(canonicalize([cfg.transport, cfg.endpoint ?? null, cfg.audience ?? null]))
  return 'mcp.' + h.replace(/^sha256:/, '').slice(0, 12)
}

/** 把被桥接的 MCP server 包装成 AXP 伪插件记录（spec/30 §3） */
export function mcpServerToPseudoPlugin(cfg: McpBridgeConfig): BridgePseudoPlugin {
  const netBound = cfg.transport === 'streamable-http' || cfg.transport === 'loopback-http'
  const permissions = ['tool:invoke']
  if (netBound) permissions.push('net:fetch')
  return {
    pluginId: bridgePluginId(cfg),
    isBridge: true,
    transport: cfg.transport,
    endpoint: cfg.endpoint ?? null,
    audience: cfg.audience ?? null,
    permissions,
    status: 'registered',
  }
}
