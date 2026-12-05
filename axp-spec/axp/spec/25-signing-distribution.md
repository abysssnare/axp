# 25 · 签名、完整性与分发（规范性）

> 状态：Draft（AXP v2.0 演进第一波）· 适用 AXP v1.1+ · 最后更新 2026-12-04
> 本文件吸收 Package 线的 `10-distribution-index.md`、`18-security-model.md` 与 `23-digest-pinning.md`，
> 定义 v2.0 的**双验签模式、publisher 信任链、吊销、回滚与热更验签**。
> 参考实现见参考内核 `digest` 模块与 Android 宿主 `SignaturePolicy`；Android 侧用例见 I 套件（I01–I08）。

## 1. 双验签模式

| 模式 | 适用 | 校验内容 | 失败码 |
|---|---|---|---|
| `apk-v3` | 生产 APK | APK Signature Scheme v3 证书链 + 轮换 lineage | `INSTALL_SIGNATURE_FAILED` |
| `pinned` | 可审计简化版 | publisher 白名单 + 清单摘要 + 吊销 | `INSTALL_PUBLISHER_MISMATCH` |

- `pinned` 模式 `MUST` 在文档与 manifest 显式标注**「pinning 模式，非完整 PKI」**，避免被误认为完整信任链；
- 两种模式 `MUST` 共享同一份「安装期固化 → 激活前复验」流程，不得因模式不同而放松复验；
- 默认模式 `SHOULD` 为 `pinned`，生产分发 `SHOULD` 升级为 `apk-v3`。

## 2. manifest digest 与 publisher 信任链

- 摘要口径 `MUST` 与 `23-digest-pinning.md` §1 一致：规范化 sha256，形如 `sha256:<64hex>`；
- publisher 信任链条目 `MUST` 记录 `{publisher, keyId, validFrom, validTo, revoked}`；
- 安装期 `MUST` 固化基线 `{id, version, publisher, digest, scheme, pinnedAt}`；
- 激活前 `MUST` 复验（防 TOCTOU），publisher 变更优先报 `INSTALL_PUBLISHER_MISMATCH`，摘要漂移报 `DIGEST_DRIFT`；
- 差异分类：描述类字段变更自动放行并更新基线；`schema` / 权限类变更 `MUST` 挂起人工确认。

## 3. 吊销与回滚

- 吊销命中 `publisher` / `id@version` / `id` 任一 `MUST` 拒绝（`INSTALL_REVOKED`）；
- 回滚 `MUST` 复验目标版本的摘要与 publisher，与安装期基线一致方可回滚；
- 回滚到被吊销版本 `MUST` 拒绝；
- 卸载 `MUST` 撤销该插件的 token、`agent.memory` 命名空间条目与桥接连接。

## 4. 热更 on-every-load

- `on-every-load` 热更 `MUST` 每次装载都验签，`MUST NOT` 缓存上一次验签结论；
- 提权、更换发布者、新增组件 `id` 三种变更 `MUST` 拒绝；
- 失败 `MUST` 自动回滚，且**回滚同样验签**（失败报 `HOT_SIGNATURE_FAILED`）；
- 热替换 `MUST` 保留 `state.preserve` 中的状态，`MUST NOT` 因换签丢失。

## 5. 一致性

- 静态：摘要规范化与基线复验由 P 套件（P01–P06）与 N 套件共同保证口径唯一；
- Android 侧：`SignaturePolicy`（`apk-v3` / `pinned`）与 `AuditChain` 由 I 套件在 Java core 上验证；
- 与桥接的关系：被桥接 MCP server 的 `tools/list` 同样做摘要 pinning（见 `22-mcp-bridge.md` §6）。
