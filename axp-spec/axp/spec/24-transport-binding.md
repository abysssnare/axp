# 24 · 传输绑定与持久化 outbox（规范性）

> 状态：Draft（AXP v2.0 演进第一波）· 适用 AXP v1.1+ · 最后更新 2026-12-04
> 本文件定义 AXP v2.0 的端侧**传输绑定**、**一次性请求 + 持久化 outbox**、**断线重放与幂等键**契约。
> 参考实现见参考内核 `src/lib/axp/transport.ts`；用例见 **T 套件（T01–T10）**；错误码见 `19-error-codes.md` §10。

## 1. 四种绑定

| 绑定 | 适用面 | 进程边界 | 说明 |
|---|---|---|---|
| `binder` | Android IPC | 跨进程 | 经 Binder 驱动；连接**不可持久**，进程被杀后须重建 |
| `loopback-http` | 回环 HTTP | 跨进程 | `127.0.0.1` 上的 Streamable HTTP；**可持久化**，须带会话标识 |
| `in-process` | 同进程直调 | 同进程 | 零拷贝直调，仅用于宿主内嵌能力，不跨进程 |
| `stdio` | 子进程管道 | 跨进程 | 子进程 `stdin`/`stdout`；进程退出即断，须重放 |

- 宿主 `MUST` 至少实现 `binder` 与 `loopback-http`（Android 优先架构的必要项）；
- 宿主 `SHOULD` 同时实现 `in-process` 与 `stdio`（桌面端与 mock 场景）；
- 未知绑定 `MUST` 报 `TRANSPORT_BINDING_UNSUPPORTED`；
- 跨边界通信 `MUST` 统一走 `28` 章的消息封皮，`MUST NOT` 由各绑定自造帧格式。

## 2. 绑定能力矩阵

| 绑定 | persistent | ordered | duplex | crossProcess | maxPayload（近似） |
|---|---|---|---|---|---|
| `binder` | 否 | 是 | 是 | 是 | 1 MiB |
| `loopback-http` | 是 | 否 | 否 | 是 | 4 MiB |
| `in-process` | 否 | 是 | 是 | 否 | 无硬上限 |
| `stdio` | 否 | 是 | 是 | 是 | 8 MiB |

- `persistent = 否` 的绑定 `MUST` 依赖 outbox 重放补偿不可靠性；
- `ordered = 否` 的绑定（`loopback-http`）`MUST NOT` 依赖到达顺序，须在封皮携带序号或幂等键；
- 单条消息超过 `maxPayload` `MUST` 被拆分为多条并各自携带幂等键，`MUST NOT` 静默截断。

## 3. 一次性请求 + 持久化 outbox

### 3.1 入队

跨边界的每一条一次性请求 `MUST` **先入 outbox 再投递**；投递成功前条目保持 `pending`。

```
pending --markSent--> sent --ack--> acked
```

- `pending`：已入队、未投递；`sent`：已投递、未确认；`acked`：已确认送达。
- 宿主 `MUST` 支持把 outbox 落盘（`storageView()` 结果），并在进程重启后重建（`fromJSON()`）；
- `pending()` `MUST` 仅返回未 `acked` 的条目，顺序按入队次序稳定。

### 3.2 幂等键

- 每一条请求 `MUST` 携带 `idempotencyKey`；
- 幂等键 `MUST` 对 `{binding, method, params}` 取**规范化 sha256**，保证「同语义不同字节序」得到同一键；
- 携带相同幂等键的重复入队 `MUST` 被幂等折叠，`MUST NOT` 重复投递。

### 3.3 断线重放

- 断线重连后，未 `acked` 的条目 `MUST` 按幂等键重放；
- 尝试次数达到 `MAX_OUTBOX_ATTEMPTS`（5）仍未确认 `MUST` 丢弃并报 `OUTBOX_ATTEMPTS_EXCEEDED`；
- 已 `acked` 的条目 `MUST` 直接丢弃，`MUST NOT` 重放。

### 3.4 与审计的关系

- 入队、重放、丢弃三个动作 `MUST` 各产生一条审计记录（见 `23-digest-pinning.md` §3）；
- 审计记录 `MUST` 携带 `idempotencyKey`，使「请求—重放—结果」在审计链上可串联。

## 4. 一致性

T 套件（T01–T10）覆盖：四种绑定齐备与能力矩阵、非法绑定报错、幂等键稳定性与参数敏感性、
入队幂等、`attempts` 递增、断线重放 / 超次丢弃 / 已确认丢弃、落盘往返。
