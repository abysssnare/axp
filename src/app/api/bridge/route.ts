import { NextResponse } from 'next/server'
import { mcpServerToPseudoPlugin } from '@/lib/axp/registry-client'
import { planUninstall, reconnectPlan } from '@/lib/axp/bridge-lifecycle'
import type { McpBridgeConfig } from '@/lib/axp/types'

export const dynamic = 'force-dynamic'

/** 演练场已挂载的 MCP server（内存态；伪插件登记与真实宿主同路径，spec/30 §3） */
const MOUNTED: McpBridgeConfig[] = [
  { transport: 'streamable-http', endpoint: 'https://mcp.example/rpc', audience: 'mcp.example' },
  { transport: 'stdio', endpoint: 'npx -y @modelcontextprotocol/server-filesystem' },
]

/** GET /api/bridge — 列出已挂载 server 的伪插件登记 */
export async function GET() {
  return NextResponse.json({
    mounted: MOUNTED.map((config) => ({ config, plugin: mcpServerToPseudoPlugin(config) })),
  })
}

/** POST /api/bridge — {action:'mount'|'unmount'|'reconnect'} */
export async function POST(req: Request) {
  try {
    const body = (await req.json()) as {
      action?: string
      config?: McpBridgeConfig
      attempt?: number
      pluginId?: string
    }
    if (body.action === 'mount' && body.config) {
      return NextResponse.json({ plugin: mcpServerToPseudoPlugin(body.config) }, { status: 201 })
    }
    if (body.action === 'unmount') {
      return NextResponse.json({
        plan: planUninstall({ pluginId: body.pluginId ?? 'mcp.demo', hasToken: true, namespaceEntries: 2 }),
      })
    }
    if (body.action === 'reconnect') {
      return NextResponse.json({ plan: reconnectPlan(body.attempt ?? 0) })
    }
    return NextResponse.json(
      { error: { code: 'EBADREQ', message: 'action 需为 mount / unmount / reconnect' } },
      { status: 400 },
    )
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    return NextResponse.json({ error: { code: 'EBRIDGE', message } }, { status: 500 })
  }
}
