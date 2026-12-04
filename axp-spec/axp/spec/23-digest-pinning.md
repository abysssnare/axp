# 23 · 清单摘要固定与 rug pull 防护（规范性）

> 状态：Stable（v1.1.0 P0 落地）· 适用 AXP v1.1.0 · 最后更新 2026-12-04
> 本文件定义安装期摘要基线、激活前复验、吊销与可导出审计链的契约。
> 错误码见 `19-error-codes.md`；桥接侧的 pinning 见 `22-mcp-bridge.md`。

## 1. 摘要算法

- 摘要 `MUST` 对**规范化**清单计算：对象键按字典序递归排序、数组保序；
- 摘要 `MUST` 为 `sha256:<64hex>` 形式，与 `10-distribution-index.md` 的索引口径一致；
- 规范化规则 `MUST` 唯一，避免「同语义不同字节 → 不同摘要」导致的误判。

## 2. 基线固化与激活前复验

| 阶段 | 动作 | 失败码 |
|---|---|---|
| 安装（registered） | 固化 `{id, version, publisher, digest, scheme, pinnedAt}` 基线 | 整包拒绝 |
| 解析（resolved） | 计算当前摘要与基线比对 | `DIGEST_DRIFT` |
| 激活（active）前 | 再次复验（防 TOCTOU） | 拒绝激活并发 `axp:plugin:*:digest-mismatch` |
| 热替换 | 复验新代摘要与 publisher | `HOT_SIGNATURE_FAILED` |

差异分类：描述类字段变更自动放行并更新基线；`schema` / 权限类变更 `MUST` 挂起人工确认。

## 3. 可导出审计链

- 所有跨边界调用 `MUST` 产生审计记录并落盘（fail-closed：落盘失败即拒绝该次调用）；
- 记录 `MUST` 以 `prevHash` 串联成哈希链，任一条被改写即可被校验定位断点；
- 宿主 `MUST` 支持导出签名链头（`chainId` / `length` / `head` / `genesis`）供 out-of-band 验签；
- 链断裂 `MUST` 报 `AUDIT_CHAIN_BROKEN`。

## 4. 吊销与撤销

- 命中 `publisher` / `id@version` / `id` 任一吊销项 `MUST` 拒绝（`INSTALL_REVOKED`）；
- 卸载 `MUST` 撤销该插件的 token 与 `agent.memory` 命名空间条目，并发
  `axp:plugin:*:uninstalled`。
