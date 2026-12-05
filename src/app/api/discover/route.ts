import { NextResponse } from 'next/server'
import { discover, type DiscoverHost } from '@/lib/axp/discover'

export const dynamic = 'force-dynamic'

/** 演练场宿主能力声明：核心版本 2026-07-28 + 降级 2025-11-25（spec/26 §1） */
const HOST: DiscoverHost = {
  supportedVersions: ['2026-07-28', '2025-11-25'],
  capabilities: { tools: true, resources: true, prompts: true, subscriptions: true, bridge: true },
  hostLevel: 'AXP-3',
  extensions: ['com.axp/bridge', 'com.axp/digest-pinning'],
}

/** GET /api/discover?version=2026-07-28&capabilities=tools,bridge — plugin/discover 等价端点 */
export async function GET(req: Request) {
  const url = new URL(req.url)
  const version = url.searchParams.get('version') ?? undefined
  const caps = url.searchParams.get('capabilities')
  const res = discover(HOST, {
    protocolVersion: version,
    capabilities: caps ? caps.split(',').filter(Boolean) : undefined,
  })
  return NextResponse.json(res, { status: res.ok ? 200 : 426 })
}
