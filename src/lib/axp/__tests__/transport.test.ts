/**
 * T 套件 —— 传输绑定与持久化 outbox（对应 spec/24 §12 传输绑定）
 * 运行：bun test
 */
import { describe, expect, it } from 'bun:test'
import {
  BINDING_CAPABILITIES,
  MAX_OUTBOX_ATTEMPTS,
  Outbox,
  TRANSPORT_BINDINGS,
  assertBinding,
  isTransportBinding,
  makeIdempotencyKey,
  planReconnect,
} from '../transport'

describe('T · 传输绑定与持久化 outbox（spec/24）', () => {
  it('T01 四种绑定齐备且能力矩阵完整', () => {
    expect(TRANSPORT_BINDINGS.length).toBe(4)
    for (const b of TRANSPORT_BINDINGS) {
      const caps = BINDING_CAPABILITIES[b]
      expect(typeof caps.persistent).toBe('boolean')
      expect(caps.maxPayload > 0).toBe(true)
    }
  })

  it('T02 绑定识别与非法绑定报错', () => {
    expect(isTransportBinding('binder')).toBe(true)
    expect(isTransportBinding('carrier-pigeon')).toBe(false)
    expect(() => assertBinding('carrier-pigeon')).toThrow('TRANSPORT_BINDING_UNSUPPORTED')
    expect(assertBinding('stdio')).toBe('stdio')
  })

  it('T03 幂等键对同一逻辑请求稳定（键序无关）', () => {
    const a = makeIdempotencyKey({ binding: 'stdio', method: 'tools/call', params: { x: 1, y: 2 } })
    const b = makeIdempotencyKey({ binding: 'stdio', method: 'tools/call', params: { y: 2, x: 1 } })
    expect(a).toBe(b)
  })

  it('T04 幂等键随参数变化', () => {
    const a = makeIdempotencyKey({ binding: 'stdio', method: 'tools/call', params: { x: 1 } })
    const b = makeIdempotencyKey({ binding: 'stdio', method: 'tools/call', params: { x: 2 } })
    expect(a === b).toBe(false)
  })

  it('T05 入队幂等：同键不重复投递', () => {
    const ob = new Outbox()
    const first = ob.enqueue({ binding: 'stdio', method: 'm', params: { a: 1 } })
    const second = ob.enqueue({ binding: 'stdio', method: 'm', params: { a: 1 } })
    expect(first.duplicate).toBe(false)
    expect(second.duplicate).toBe(true)
    expect(ob.size()).toBe(1)
  })

  it('T06 markSent 递增 attempts，ack 后移出 pending', () => {
    const ob = new Outbox()
    const { entry } = ob.enqueue({ binding: 'binder', method: 'm' })
    ob.markSent(entry.id)
    ob.markSent(entry.id)
    expect(ob.get(entry.id)!.attempts).toBe(2)
    ob.ack(entry.id)
    expect(ob.pending().length).toBe(0)
  })

  it('T07 断线重放：未确认条目按幂等键重放', () => {
    const ob = new Outbox()
    const { entry } = ob.enqueue({ binding: 'loopback-http', method: 'm' })
    expect(planReconnect(entry).action).toBe('replay')
  })

  it('T08 超过最大尝试次数不再重放', () => {
    const ob = new Outbox()
    const { entry } = ob.enqueue({ binding: 'stdio', method: 'm' })
    for (let i = 0; i < MAX_OUTBOX_ATTEMPTS; i++) ob.markSent(entry.id)
    const plan = planReconnect(ob.get(entry.id)!)
    expect(plan.action).toBe('drop')
    expect(plan.reason).toBe('OUTBOX_ATTEMPTS_EXCEEDED')
  })

  it('T09 已确认条目直接丢弃', () => {
    const ob = new Outbox()
    const { entry } = ob.enqueue({ binding: 'stdio', method: 'm' })
    ob.ack(entry.id)
    expect(planReconnect(ob.get(entry.id)!).action).toBe('drop')
  })

  it('T10 outbox 落盘往返保留状态与参数', () => {
    const ob = new Outbox()
    const { entry } = ob.enqueue({ binding: 'binder', method: 'm', params: { k: 'v' } })
    ob.markSent(entry.id)
    const restored = Outbox.fromJSON(ob.storageView())
    const r = restored.get(entry.id)!
    expect(r.attempts).toBe(1)
    expect(r.state).toBe('sent')
    expect(r.params).toEqual({ k: 'v' })
    expect(restored.size()).toBe(1)
  })
})
