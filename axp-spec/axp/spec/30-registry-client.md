# 30. Registry 客户端

> 章号：30 ｜ 状态：Stable（v2.0）｜ 上游：spec/26（发现与 Registry 策展）、spec/10 §3（摘要）、spec/14（publisher 信任）
>
> 本章规定宿主作为客户端拉取远程 Registry 索引、核验签名、登记与摘要固定的流程。

## 1. 远程索引与验签

Registry 索引（`RegistryIndex`）由策展方发布并携带 `signature`。宿主拉取后**先验签**：无 `signature` 或发布者不在 `trustedPublishers` → 返回 `REGISTRY_INDEX_UNVERIFIED`，索引内条目一律不采信，且不得回退为「无签名即信任」。

验签通过后按 spec/26 §3 的三重过滤（已验签 / 信誉阈值 / AXP 版本）策展；`plugin/discover` 请求所得能力视图与索引条目保持一致，缓存遵循 `ttlMs` 与 `cacheScope`。

## 2. 摘要固定登记

登记一件插件时对规范化清单取 `digest` 并固化基线。重复登记时对变更分类：

| 变更字段 | 分类 | 处理 |
|---|---|---|
| `description` | 描述类 | 自动放行并更新基线 |
| `version` | 描述类 | 自动放行并更新基线 |
| `permissions` / `entry` / `provides` / `dependsOn` / `subscribes` | 材料类 | **挂起**人工确认（suspend） |
| `publisher` | 材料类 | **挂起** |

材料类变更在人工确认前维持原基线，不回退也不自动放行。

## 3. MCP 伪插件

被桥接的 MCP server 以「伪插件 (pseudo-plugin)」登记：id 由 `{transport, endpoint, audience}` 取确定性短摘要生成；默认声明 `tool:invoke`，联网绑定追加 `net:fetch`。伪插件与本地插件走同一权限裁决与审计路径，其摘要同样纳入固定与复验。

## 4. 可复现裁决

`gated` 调用的裁决记录 `{digest, policyVersion, grants, context, decision}`；重放同一记录必须得到同一结果。授权集或策略版本变化导致结果不同时，视为不可复现，需重新走人工确认。
