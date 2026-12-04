/**
 * AXP v1.1.0 — 摘要与完整性 (Digest & Integrity)
 * P0-3：清单摘要固定 / rug pull 防护
 *
 * 纯函数模块：不依赖数据库与 Next.js 运行时，可在任意宿主 / CI 中单独测试。
 * 规范依据：spec/10 §1/§3（安装期摘要与 publisher 校验）、spec/23（摘要固定）。
 */

import { createHash } from 'node:crypto'
import type { DigestBaseline, PluginManifest, SemVer } from './types'

/** 稳定序列化：对象键按字典序递归排序，数组保持顺序（等价 JSON 规范化） */
export function canonicalize(value: unknown): string {
  return JSON.stringify(sortDeep(value))
}

function sortDeep(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortDeep)
  if (value !== null && typeof value === 'object') {
    const obj = value as Record<string, unknown>
    const out: Record<string, unknown> = {}
    for (const key of Object.keys(obj).sort()) out[key] = sortDeep(obj[key])
    return out
  }
  return value
}

/** 带前缀的 sha256 摘要，形如 "sha256:<64hex>"（与 spec/10 §3 索引口径一致） */
export function sha256Hex(input: string): string {
  return 'sha256:' + createHash('sha256').update(input, 'utf8').digest('hex')
}

/** 清单摘要：对规范化后的清单取 sha256 */
export function digestManifest(manifest: PluginManifest | Record<string, unknown>): string {
  return sha256Hex(canonicalize(manifest))
}

/** 发布者标识：取清单声明的作者名；未声明时回退为 "self" */
export function publisherOf(manifest: PluginManifest | Record<string, unknown>): string {
  const author = (manifest as { author?: { name?: string } }).author
  return author?.name ?? 'self'
}

/** 安装期固化摘要基线；之后每次 resolved → active 前复验 */
export function createBaseline(
  manifest: PluginManifest,
  opts: { scheme?: 'apk-v3' | 'pinned'; pinnedAt?: string } = {},
): DigestBaseline {
  return {
    id: manifest.id,
    version: manifest.version as SemVer,
    publisher: publisherOf(manifest),
    digest: digestManifest(manifest),
    scheme: opts.scheme ?? 'pinned',
    pinnedAt: opts.pinnedAt ?? new Date().toISOString(),
  }
}

export type IntegrityFailure = {
  ok: false
  code:
    | 'INSTALL_DIGEST_MISMATCH'
    | 'INSTALL_PUBLISHER_MISMATCH'
    | 'INSTALL_REVOKED'
    | 'DIGEST_DRIFT'
  detail: string
}
export type IntegrityResult = { ok: true; digest: string } | IntegrityFailure

/** 激活前复验：publisher 变更优先报错，摘要漂移即拒绝并进 error（rug pull 防护，spec/23 §2） */
export function verifyBaseline(
  manifest: PluginManifest,
  baseline: DigestBaseline,
): IntegrityResult {
  if (publisherOf(manifest) !== baseline.publisher) {
    return {
      ok: false,
      code: 'INSTALL_PUBLISHER_MISMATCH',
      detail: baseline.publisher + ' != ' + publisherOf(manifest),
    }
  }
  const current = digestManifest(manifest)
  if (current !== baseline.digest) {
    return { ok: false, code: 'DIGEST_DRIFT', detail: baseline.digest + ' -> ' + current }
  }
  return { ok: true, digest: current }
}

/** 吊销检查：命中 publisher / id@version / id 任一即拒绝 */
export function checkRevoked(
  manifest: PluginManifest,
  revoked: string[] = [],
): { ok: true } | { ok: false; code: 'INSTALL_REVOKED'; detail: string } {
  const targets = [publisherOf(manifest), manifest.id + '@' + manifest.version, manifest.id]
  const hit = targets.find((t) => revoked.includes(t))
  if (hit) return { ok: false, code: 'INSTALL_REVOKED', detail: hit }
  return { ok: true }
}

/** 安装期综合门：吊销 → 摘要 → publisher，任一失败整包拒绝 */
export function guardInstall(
  manifest: PluginManifest,
  baseline: DigestBaseline,
  revoked: string[] = [],
): IntegrityResult {
  const rev = checkRevoked(manifest, revoked)
  if (!rev.ok) return rev
  return verifyBaseline(manifest, baseline)
}
