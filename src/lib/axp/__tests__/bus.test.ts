/**
 * B 套件 —— 持久化事件总线与审计留存（对应 spec/29）
 * 运行：bun test
 */
import { describe, expect, it } from 'bun:test'
import {
  AUDIT_RETENTION,
  DurableBus,
  MAX_SUBSCRIBER_QUEUE,
  checkPublish,
  checkSubscription,
  subscriptionKind,
  topicMatches,
  trimAuditChain,
} from '../bus'
import type { AxpMessage } from '../types'

const mk = (type: string, extra: Partial<AxpMessage> = {}): AxpMessage => ({
  id: 'm-' + Math.random().toString(36).slice(2),
  type,
  source: 'host',
  target: null,
  timestamp: '2026-12-05T00:00:00.000Z',
  payload: {},
  ...extra,
})

describe('B · 持久化事件总线与审计留存（spec/29）', () => {
  it('B01 订阅类型判定与主题匹配', () => {
    expect(subscriptionKind('axp:health:tick')).toBe('exact')
    expect(subscriptionKind('axp:plugin:*')).toBe('prefix')
    expect(subscriptionKind('*')).toBe('all')
    expect(topicMatches('axp:plugin:*', 'axp:plugin:activated')).toBe(true)
    expect(topicMatches('*', 'plugin:anything')).toBe(true)
    expect(topicMatches('axp:plugin:*', 'axp:health:tick')).toBe(false)
    expect(topicMatches('axp:health:tick', 'axp:health:tock')).toBe(false)
  })

  it('B02 保留主题发布权：插件被拒，内核与记忆/健康子域放行', () => {
    expect(checkPublish('axp:plugin:activated', { id: 'demo.plugin' }).ok).toBe(false)
    expect(checkPublish('axp:plugin:activated').ok).toBe(true)
    expect(checkPublish('axp:memory:written', { id: 'demo.plugin' }).ok).toBe(true)
    expect(checkPublish('plugin:custom', { id: 'demo.plugin' }).ok).toBe(true)
  })

  it('B03 订阅权：插件默认仅 axp:host:* 与清单声明主题', () => {
    const denied = checkSubscription({ subscriber: 'demo.plugin', pattern: 'axp:plugin:activated', isPlugin: true }) as {
      ok: boolean
      code?: string
    }
    expect(denied.ok).toBe(false)
    expect(denied.code).toBe('BUS_SUBSCRIPTION_DENIED')
    expect(checkSubscription({ subscriber: 'demo.plugin', pattern: 'axp:host:ping', isPlugin: true }).ok).toBe(true)
    expect(
      checkSubscription({
        subscriber: 'demo.plugin',
        pattern: 'axp:plugin:activated',
        isPlugin: true,
        declared: ['axp:plugin:activated'],
      }).ok,
    ).toBe(true)
    expect(checkSubscription({ subscriber: 'demo.plugin', pattern: '*', isPlugin: true }).ok).toBe(false)
  })

  it('B04 durable 发布未确证落盘即拒绝（fail-closed）', () => {
    const bus = new DurableBus()
    let hits = 0
    bus.subscribe(
      { id: 's1', subscriber: 'host', pattern: 'axp:plugin:*', kind: 'prefix', durable: false },
      () => {
        hits += 1
        return true
      },
    )
    const r = bus.publish(mk('axp:plugin:activated'), { durable: true })
    expect(r.ok).toBe(false)
    expect(r.code).toBe('BUS_PERSIST_FAILED')
    expect(hits).toBe(0)
    expect(bus.audit.length).toBe(0)
  })

  it('B05 durable 发布确证落盘后投递并写审计', () => {
    const persisted: string[] = []
    const bus = new DurableBus({
      sink: (m) => {
        persisted.push(m.id)
        return true
      },
    })
    const r = bus.publish(mk('axp:plugin:activated'), { durable: true })
    expect(r.ok).toBe(true)
    expect(r.seq).toBe(1)
    expect(persisted.length).toBe(1)
    expect(bus.audit.length).toBe(1)
    expect(bus.audit.verify().ok).toBe(true)
  })

  it('B06 仅投递给匹配订阅者，target 定向生效', () => {
    const bus = new DurableBus()
    const a: string[] = []
    const b: string[] = []
    bus.subscribe({ id: 'sa', subscriber: 'host', pattern: 'axp:plugin:*', kind: 'prefix', durable: false }, (m) => {
      a.push(m.type)
      return true
    })
    bus.subscribe(
      { id: 'sb', subscriber: 'demo.plugin', pattern: 'axp:plugin:activated', kind: 'exact', durable: false },
      (m) => {
        b.push(m.type)
        return true
      },
    )
    bus.publish(mk('axp:plugin:activated'))
    expect(a.length).toBe(1)
    expect(b.length).toBe(1)
    bus.publish(mk('axp:plugin:activated', { target: 'host' }))
    expect(a.length).toBe(2)
    expect(b.length).toBe(1)
  })

  it('B07 背压：订阅者拒收至队满，最旧消息被丢弃并计数', () => {
    const bus = new DurableBus()
    bus.subscribe({ id: 's1', subscriber: 'host', pattern: 'axp:health:*', kind: 'prefix', durable: false }, () => false)
    for (let i = 0; i < MAX_SUBSCRIBER_QUEUE + 3; i++) bus.publish(mk('axp:health:tick'))
    expect(bus.droppedCount()).toBe(3)
  })

  it('B08 断线重放与 axp:health:* last-value 缓存', () => {
    const bus = new DurableBus()
    const got: string[] = []
    bus.subscribe({ id: 's1', subscriber: 'host', pattern: 'axp:health:*', kind: 'prefix', durable: false }, (m) => {
      got.push(m.type)
      return true
    })
    bus.publish(mk('axp:health:tick'))
    expect(bus.lastValue('axp:health:tick')).toBeTruthy()
    bus.unsubscribe('s1')
    bus.publish(mk('axp:health:tick'))
    bus.subscribe({ id: 's2', subscriber: 'host', pattern: 'axp:health:*', kind: 'prefix', durable: false }, (m) => {
      got.push(m.type)
      return true
    })
    const rep = bus.replayFor('s2')
    expect(rep.delivered).toBe(2)
    expect(got.length).toBe(3)
  })

  it('B09 审计留存：裁剪至窗口内后链仍可验签', () => {
    const bus = new DurableBus()
    for (let i = 0; i < AUDIT_RETENTION + 5; i++) bus.publish(mk('axp:health:tick'))
    const trimmed = trimAuditChain(bus.audit, AUDIT_RETENTION)
    expect(trimmed.length).toBe(AUDIT_RETENTION)
    expect(trimmed.verify().ok).toBe(true)
  })
})
