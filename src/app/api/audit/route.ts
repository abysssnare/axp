import { NextResponse } from 'next/server'
import { AuditChain } from '@/lib/axp/audit-chain'
import type { AuditRecord } from '@/lib/axp/types'

export const dynamic = 'force-dynamic'

/** 演示链：安装 → 激活 → 总线发布，三条可验签记录（spec/23 §3、spec/29 §5） */
function demoChain(): AuditChain {
  const chain = new AuditChain('axp-demo')
  chain.append({ kind: 'install', subject: 'axp.core.memory', payload: { by: 'host' } })
  chain.append({ kind: 'activate', subject: 'axp.core.memory', payload: { digest: 'sha256:aaa' } })
  chain.append({ kind: 'bus.publish', subject: 'axp:plugin:activated', payload: { id: 'evt-1' } })
  return chain
}

/** GET /api/audit — 演示审计链导出 + 验签 */
export async function GET() {
  const chain = demoChain()
  return NextResponse.json({
    export: chain.export(),
    verify: chain.verify(),
    records: chain.toJSON(),
  })
}

/** POST /api/audit — 对提交的记录验签（返回篡改定位断点） */
export async function POST(req: Request) {
  try {
    const body = (await req.json()) as { records?: AuditRecord[]; chainId?: string }
    if (!Array.isArray(body.records)) {
      return NextResponse.json(
        { error: { code: 'EBADREQ', message: 'records 必须是数组' } },
        { status: 400 },
      )
    }
    const chain = AuditChain.fromJSON(body.records, body.chainId)
    return NextResponse.json({ verify: chain.verify(), export: chain.export() })
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    return NextResponse.json({ error: { code: 'EAUDIT', message } }, { status: 500 })
  }
}
