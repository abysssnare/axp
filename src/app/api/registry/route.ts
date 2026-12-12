import { NextResponse } from 'next/server'
import { pullIndex, type PullOptions } from '@/lib/axp/registry-client'
import type { RegistryIndex } from '@/lib/axp/types'

export const dynamic = 'force-dynamic'

/** 演示索引：含 已验签 / 未验签 / 低信誉 / 旧版本 四类条目，用于验证策展（spec/30 §1） */
const DEMO_INDEX: RegistryIndex = {
  indexVersion: '1.0',
  axpVersion: '2.0',
  generatedAt: '2026-12-05T00:00:00.000Z',
  signature: { publisher: 'axp.core', alg: 'ed25519', value: 'demo-signature' },
  entries: [
    { id: 'axp.core.memory', version: '2.0.1', publisher: 'axp.core', digest: 'sha256:aaa', verified: true, reputation: 92, axpVersion: '2.0' },
    { id: 'com.example.notes', version: '1.4.0', publisher: 'example', digest: 'sha256:bbb', verified: true, reputation: 74, axpVersion: '2.0' },
    { id: 'dev.unverified', version: '0.1.0', publisher: 'unknown', digest: 'sha256:ccc', verified: false, reputation: 88, axpVersion: '2.0' },
    { id: 'legacy.old', version: '1.0.0', publisher: 'axp.core', digest: 'sha256:ddd', verified: true, reputation: 60, axpVersion: '1.1' },
  ],
}

/** GET /api/registry — 对演示索引执行 验签 + 策展 */
export async function GET() {
  const res = pullIndex(DEMO_INDEX, {
    trustedPublishers: ['axp.core'],
    verifiedOnly: true,
    minReputation: 50,
    axpVersion: '2.0',
  })
  return NextResponse.json(res, { status: res.ok ? 200 : 502 })
}

/** POST /api/registry — 提交自定义索引并策展 */
export async function POST(req: Request) {
  try {
    const body = (await req.json()) as { index?: RegistryIndex; opts?: PullOptions }
    if (!body.index) {
      return NextResponse.json(
        { error: { code: 'EBADREQ', message: '需要 index' } },
        { status: 400 },
      )
    }
    const res = pullIndex(body.index, body.opts ?? {})
    return NextResponse.json(res, { status: res.ok ? 200 : 502 })
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    return NextResponse.json({ error: { code: 'EREGISTRY', message } }, { status: 500 })
  }
}
