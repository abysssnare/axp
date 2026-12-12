import { NextResponse } from 'next/server'
import { recallMemory, sweepMemory, writeMemory } from '@/lib/axp/memory-plugin'
import { getPlugin } from '@/lib/axp/registry'
import { publish } from '@/lib/axp/event-bus'
import { EVENT_TOPICS } from '@/lib/axp/types'
import type { MemoryEntry } from '@/lib/axp/types'
import {
  MEMORY_EXPORT_FORMAT,
  exportMemory,
  importMemory,
  mergeSync,
  type SyncStrategy,
} from '@/lib/axp/memory-export'
import { db } from '@/lib/db'

export const dynamic = 'force-dynamic'

/**
 * GET /api/memory?q=&tag=&scope=&limit= — 召回记忆
 * 通过记忆插件（axp.core.memory）的 agent.memory 扩展点提供服务。
 */
/** 数据库行 → 记忆条目：rev 由末次访问时间与访问次数合成，用于跨端冲突判定（spec/31 §6） */
function toEntry(r: {
  scope: string
  key: string
  content: string
  tags: string
  importance: number
  pinned: boolean
  accessCount: number
  lastAccessedAt: Date
}): MemoryEntry {
  let tags: string[] = []
  try {
    const parsed: unknown = JSON.parse(r.tags)
    if (Array.isArray(parsed)) tags = parsed.map(String)
  } catch {
    tags = []
  }
  return {
    ns: r.scope,
    key: r.key,
    value: r.content,
    tags,
    importance: r.importance * 20,
    pinned: r.pinned,
    rev: Math.floor(new Date(r.lastAccessedAt).getTime() / 1000) + r.accessCount,
    updatedAt: new Date(r.lastAccessedAt).toISOString(),
  }
}

export async function GET(req: Request) {
  const sp = new URL(req.url).searchParams
  // GET /api/memory?op=export — 导出当前记忆快照（spec/31 §5）
  if (sp.get('op') === 'export') {
    const rows = await db.memoryEntry.findMany({ orderBy: { lastAccessedAt: 'asc' } })
    return NextResponse.json(exportMemory(rows.map((r) => toEntry(r))))
  }
  const memories = await recallMemory({
    q: sp.get('q') ?? undefined,
    tag: sp.get('tag') ?? undefined,
    scope: sp.get('scope') ?? undefined,
    limit: sp.get('limit') ? Number(sp.get('limit')) : undefined,
  })
  return NextResponse.json({ memories })
}

/** POST /api/memory — 写入记忆（body: key, content, tags?, importance?, pinned?） */
export async function POST(req: Request) {
  try {
    const body = (await req.json()) as {
      op?: 'import' | 'sync'
      doc?: unknown
      strategy?: SyncStrategy
      apply?: boolean
      key?: string
      content?: string
      tags?: string[]
      importance?: number
      pinned?: boolean
      scope?: string
    }

    // POST /api/memory {op:'import'|'sync'} — 导入与跨端同步（spec/31 §5–§6）
    if (body.op === 'import' || body.op === 'sync') {
      const parsed = importMemory(body.doc)
      if (!parsed.ok) {
        return NextResponse.json(
          { error: { code: parsed.code, message: parsed.detail } },
          { status: 400 },
        )
      }
      const rows = await db.memoryEntry.findMany()
      const local = rows.map((r) => toEntry(r))
      const result = mergeSync(local, parsed.entries, body.strategy ?? 'lww')
      let applied = 0
      if (body.apply) {
        for (const e of result.merged) {
          await writeMemory({
            key: e.key,
            content: typeof e.value === 'string' ? e.value : JSON.stringify(e.value),
            tags: e.tags,
            importance: Math.max(1, Math.min(5, Math.round(e.importance / 20))),
            pinned: e.pinned,
            scope: e.ns,
          })
          applied += 1
        }
      }
      return NextResponse.json({ format: MEMORY_EXPORT_FORMAT, ...result, applied })
    }

    if (!body.key?.trim() || !body.content?.trim()) {
      return NextResponse.json(
        { error: { code: 'EBADREQ', message: 'key 与 content 为必填项' } },
        { status: 400 },
      )
    }

    // 运行期权限复核：记忆插件必须处于 active 且持有 memory:write
    const plugin = await getPlugin('axp.core.memory')
    if (!plugin || plugin.status !== 'active') {
      await publish({
        topic: EVENT_TOPICS.policyDenied,
        source: 'host',
        payload: {
          pluginId: 'axp.core.memory',
          required: 'memory:write',
          reason: `插件状态为 ${plugin?.status ?? '未注册'}，非 active`,
        },
        level: 'warn',
      })
      return NextResponse.json(
        {
          error: {
            code: 'EPERM',
            message: '记忆插件未激活：请先在演练场激活 axp.core.memory（规范 §7 运行期复核）',
          },
        },
        { status: 403 },
      )
    }
    if (!plugin.permissions.includes('memory:write')) {
      return NextResponse.json(
        { error: { code: 'EPERM', message: '插件未声明 memory:write' } },
        { status: 403 },
      )
    }

    const memory = await writeMemory({
      key: body.key.trim(),
      content: body.content.trim(),
      tags: body.tags,
      importance: body.importance,
      pinned: body.pinned,
      scope: body.scope,
    })
    return NextResponse.json({ memory }, { status: 201 })
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    return NextResponse.json({ error: { code: 'EWRITE', message } }, { status: 500 })
  }
}

/** PUT /api/memory — 触发 sweep 淘汰 */
export async function PUT() {
  const victims = await sweepMemory()
  return NextResponse.json({ swept: victims.length, victims })
}
