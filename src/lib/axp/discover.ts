/**
 * AXP v2.0 — 发现与 Registry (Discovery & Registry)
 * P1：规范 §14 —— `plugin/discover` 等价 RPC、Registry v1 API、签名策展与信誉。
 *
 * 纯函数：不依赖数据库与 Next.js 运行时。
 * 规范依据：spec/26-discovery-registry.md。
 */

import type { DiscoverResult } from './types'

/** 发现方法名（对齐 MCP `server/discover`） */
export const AXP_DISCOVER_METHOD = 'plugin/discover'

/** 默认清单缓存有效期（毫秒，spec/26 §2） */
export const DEFAULT_DISCOVER_TTL_MS = 300000

export interface DiscoverHost {
  supportedVersions: string[]
  capabilities: Record<string, boolean>
  hostLevel: string
  extensions?: string[]
}

export interface DiscoverRequest {
  protocolVersion?: string
  capabilities?: string[]
}

export type DiscoverResponse =
  | { ok: true; result: DiscoverResult }
  | { ok: false; code: 'UNSUPPORTED_PROTOCOL_VERSION'; detail: string }

/** `plugin/discover`：返回宿主支持的版本、能力、缓存头与扩展寻址（spec/26 §1） */
export function discover(
  host: DiscoverHost,
  req: DiscoverRequest = {},
  opts: { ttlMs?: number } = {},
): DiscoverResponse {
  if (req.protocolVersion && !host.supportedVersions.includes(req.protocolVersion)) {
    return {
      ok: false,
      code: 'UNSUPPORTED_PROTOCOL_VERSION',
      detail: req.protocolVersion + ' not in [' + host.supportedVersions.join(', ') + ']',
    }
  }
  const protocolVersion = req.protocolVersion ?? host.supportedVersions[0] ?? ''
  const capabilities: Record<string, boolean> = {}
  for (const [k, v] of Object.entries(host.capabilities)) {
    if (!req.capabilities?.length || req.capabilities.includes(k)) capabilities[k] = v
  }
  return {
    ok: true,
    result: {
      protocolVersion,
      supportedVersions: host.supportedVersions.slice(),
      capabilities,
      ttlMs: opts.ttlMs ?? DEFAULT_DISCOVER_TTL_MS,
      cacheScope: 'host',
      hostLevel: host.hostLevel,
      extensions: (host.extensions ?? []).slice(),
    },
  }
}

/** 清单缓存是否仍在有效期内（spec/26 §2） */
export function isDiscoverCacheValid(result: DiscoverResult, ageMs: number): boolean {
  return ageMs >= 0 && ageMs < result.ttlMs
}

export interface RegistryEntry {
  id: string
  version: string
  publisher: string
  /** 是否经签名策展收录 */
  verified: boolean
  /** 信誉分 0–100 */
  reputation: number
  /** 适用的 AXP 主版本，如 "2.0" */
  axpVersion: string
}

/**
 * Registry 策展过滤（spec/26 §3）：只收录已验签、达信誉阈值、AXP 版本匹配的条目，
 * 结果按信誉降序 → id 升序确定性排序。
 */
export function filterRegistry(
  entries: RegistryEntry[],
  opts: { verifiedOnly?: boolean; minReputation?: number; axpVersion?: string } = {},
): { entries: RegistryEntry[]; rejected: { id: string; code: string }[] } {
  const kept: RegistryEntry[] = []
  const rejected: { id: string; code: string }[] = []
  for (const e of entries) {
    if (opts.verifiedOnly && !e.verified) {
      rejected.push({ id: e.id, code: 'REGISTRY_NOT_VERIFIED' })
      continue
    }
    if (opts.minReputation !== undefined && e.reputation < opts.minReputation) {
      rejected.push({ id: e.id, code: 'REGISTRY_REPUTATION_TOO_LOW' })
      continue
    }
    if (opts.axpVersion && e.axpVersion !== opts.axpVersion) {
      rejected.push({ id: e.id, code: 'REGISTRY_VERSION_MISMATCH' })
      continue
    }
    kept.push(e)
  }
  kept.sort((a, b) => b.reputation - a.reputation || a.id.localeCompare(b.id))
  return { entries: kept, rejected }
}
