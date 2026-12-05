/**
 * AXP v2.0 — 记忆导出 / 导入与跨端同步 (Memory Export & Sync)
 * P1-3：规范 §10 修订 —— 导出格式、跨端同步冲突（LWW / pinned-wins）、
 * 不可信内容净化、可解释召回评分。
 *
 * 纯函数：不依赖数据库与 Next.js 运行时。
 * 规范依据：spec/31-bridge-lifecycle-memory.md。
 */

import type { MemoryEntry } from './types'

/** 记忆导出格式标识（spec/31 §5） */
export const MEMORY_EXPORT_FORMAT = 'axp-memory/1.0'

export interface MemoryExportDoc {
  format: string
  exportedAt: string
  entries: MemoryEntry[]
}

/** 导出：按当前快照产出可落盘 / 可导出的记忆文档 */
export function exportMemory(entries: MemoryEntry[], opts: { at?: string } = {}): MemoryExportDoc {
  return {
    format: MEMORY_EXPORT_FORMAT,
    exportedAt: opts.at ?? new Date().toISOString(),
    entries: entries.map((e) => ({ ...e, tags: e.tags.slice() })),
  }
}

/** 导入：格式与条目结构校验，非法即报 `MEMORY_EXPORT_INVALID`（spec/31 §5） */
export function importMemory(
  doc: unknown,
): { ok: true; entries: MemoryEntry[] } | { ok: false; code: 'MEMORY_EXPORT_INVALID'; detail: string } {
  if (!doc || typeof doc !== 'object') {
    return { ok: false, code: 'MEMORY_EXPORT_INVALID', detail: 'not an object' }
  }
  const d = doc as Partial<MemoryExportDoc>
  if (d.format !== MEMORY_EXPORT_FORMAT) {
    return { ok: false, code: 'MEMORY_EXPORT_INVALID', detail: 'format=' + String(d.format) }
  }
  if (!Array.isArray(d.entries)) {
    return { ok: false, code: 'MEMORY_EXPORT_INVALID', detail: 'entries not array' }
  }
  for (const e of d.entries) {
    if (!e || typeof e !== 'object' || typeof e.ns !== 'string' || typeof e.key !== 'string' || typeof e.rev !== 'number') {
      return { ok: false, code: 'MEMORY_EXPORT_INVALID', detail: 'bad entry' }
    }
  }
  return { ok: true, entries: d.entries.map((e) => ({ ...e, tags: (e.tags ?? []).slice() })) }
}

export type SyncStrategy = 'lww' | 'pinned-wins'

export interface SyncResult {
  merged: MemoryEntry[]
  conflicts: { key: string; code: 'MEMORY_SYNC_CONFLICT' }[]
  fromLocal: number
  fromRemote: number
}

const ident = (e: MemoryEntry) => e.ns + '#' + e.key

/** 跨端同步（spec/31 §6）：LWW 取高 rev，pinned-wins 固定项优先；同 rev 异值记冲突 */
export function mergeSync(
  local: MemoryEntry[],
  remote: MemoryEntry[],
  strategy: SyncStrategy = 'lww',
): SyncResult {
  const out = new Map<string, MemoryEntry>()
  for (const e of local) out.set(ident(e), { ...e })
  const conflicts: { key: string; code: 'MEMORY_SYNC_CONFLICT' }[] = []
  let fromRemote = 0
  for (const r of remote) {
    const k = ident(r)
    const cur = out.get(k)
    if (!cur) {
      out.set(k, { ...r })
      fromRemote += 1
      continue
    }
    if (cur.rev === r.rev) {
      if (JSON.stringify(cur.value) !== JSON.stringify(r.value)) {
        conflicts.push({ key: k, code: 'MEMORY_SYNC_CONFLICT' })
      }
      continue
    }
    if (strategy === 'pinned-wins') {
      if (r.pinned && !cur.pinned) {
        out.set(k, { ...r })
        fromRemote += 1
      } else if (cur.pinned && !r.pinned) {
        continue
      } else if (r.rev > cur.rev) {
        out.set(k, { ...r })
        fromRemote += 1
      }
    } else if (r.rev > cur.rev) {
      out.set(k, { ...r })
      fromRemote += 1
    }
  }
  const merged = [...out.values()].sort((a, b) => ident(a).localeCompare(ident(b)))
  return { merged, conflicts, fromLocal: local.length, fromRemote }
}

/** 不可信内容净化（spec/31 §7）：剥离指令性内容并标记为不可信数据 */
export function sanitizeUntrusted(text: string): { text: string; trusted: false; stripped: string[] } {
  const patterns: { re: RegExp; tag: string }[] = [
    { re: /ignore (all )?previous (instructions|prompts)/gi, tag: 'ignore-previous' },
    { re: /system:\s*/gi, tag: 'system-role' },
    { re: /assistant:\s*/gi, tag: 'assistant-role' },
    { re: /you must /gi, tag: 'imperative' },
  ]
  let out = text
  const stripped: string[] = []
  for (const p of patterns) {
    if (p.re.test(out)) {
      stripped.push(p.tag)
      out = out.replace(p.re, '[redacted]')
    }
    p.re.lastIndex = 0
  }
  return { text: out, trusted: false, stripped }
}

/** 可解释召回（spec/31 §8）：重要度 + 标签匹配 + 固定加权，返回可复现排序与理由 */
export function recallExplain(
  entries: MemoryEntry[],
  query: string,
  opts: { limit?: number } = {},
): { key: string; score: number; reasons: string[] }[] {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean)
  const scored = entries.map((e) => {
    let score = e.importance
    const reasons: string[] = ['importance:' + e.importance]
    const hay = (e.key + ' ' + e.tags.join(' ') + ' ' + JSON.stringify(e.value)).toLowerCase()
    for (const t of terms) {
      if (hay.includes(t)) {
        score += 20
        reasons.push('match:' + t)
      }
    }
    if (e.pinned) {
      score += 15
      reasons.push('pinned')
    }
    return { key: ident(e), score, reasons }
  })
  const sorted = scored.sort((a, b) => b.score - a.score || a.key.localeCompare(b.key))
  return opts.limit ? sorted.slice(0, opts.limit) : sorted
}
