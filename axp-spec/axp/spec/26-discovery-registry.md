# 26 · 发现与 Registry（规范性）

> 状态：Draft（AXP v2.0 演进第一波）· 适用 AXP v1.1+ · 最后更新 2026-12-04
> 本文件定义 v2.0 的 **`plugin/discover` 等价 RPC、清单缓存、Registry v1 API 与签名策展**。
> 参考实现见参考内核 `src/lib/axp/discover.ts`；用例见 **D 套件（D01–D09）**；错误码见 `19-error-codes.md` §10。

## 1. `plugin/discover` 等价 RPC

方法名 `MUST` 为 `plugin/discover`，与 MCP 核心规范的 `server/discover` 字段对齐，便于同一份客户端代码跨协议复用。

| 字段 | 类型 | 语义 |
|---|---|---|
| `protocolVersion` | string | 本次协商采用的协议版本 |
| `supportedVersions` | string[] | 宿主支持的版本集合（按优先级） |
| `capabilities` | object | 能力开关（`tools` / `resources` / `prompts` / …） |
| `ttlMs` | number | 清单缓存有效期（毫秒） |
| `cacheScope` | `"host"` \| `"global"` | 缓存作用域 |
| `hostLevel` | string | 宿主一致性等级（`AXP-0` … `AXP-3`） |
| `extensions` | string[] | 支持的扩展寻址，如 `["com.axp/bridge"]` |

- 请求携带 `protocolVersion` 且**不在** `supportedVersions` 内 `MUST` 报 `UNSUPPORTED_PROTOCOL_VERSION`；
- 请求携带 `capabilities` 时，返回的能力 `MUST` 为请求集合与宿主集合的**交集**；
- `plugin/discover` `MUST` 只读，`MUST NOT` 触发任何副作用。

## 2. 清单缓存

- 宿主 `MUST` 以 `ttlMs` / `cacheScope` 声明缓存策略；
- 缓存有效期内的重复发现 `MUST` 直接复用，不重新枚举；
- 超过 `ttlMs` `MUST` 重新发现，`MUST NOT` 使用已过期清单做注册决策。

## 3. Registry v1 API 与策展

Registry 定位为**端侧策展层**：只收录已验签、已过 C/M/P/A 套件、标注了冷启动 / 常驻内存 / 耗电档位的条目。

| 字段 | 类型 | 语义 |
|---|---|---|
| `id` | string | 插件标识 |
| `version` | string | 版本 |
| `publisher` | string | 发布者 |
| `verified` | boolean | 是否经签名策展收录 |
| `reputation` | number | 信誉分 0–100 |
| `axpVersion` | string | 适用的 AXP 主版本，如 `"2.0"` |

策展过滤规则：

- `verifiedOnly` 时，未验签条目 `MUST` 被拒（`REGISTRY_NOT_VERIFIED`）；
- 低于 `minReputation` 的条目 `MUST` 被拒（`REGISTRY_REPUTATION_TOO_LOW`）；
- `axpVersion` 不匹配的条目 `MUST` 被拒（`REGISTRY_VERSION_MISMATCH`）；
- 结果 `MUST` 按**信誉降序 → id 升序**确定性排序，`MUST NOT` 依赖输入顺序。

## 4. 与桥接和包线的合流

- 被桥接的 MCP server 以伪插件登记进 Registry，同样受 `verified` / `reputation` 约束；
- Registry 清单查询 `SHOULD` 复用 `ttlMs` 缓存头，与 §2 一致；
- Registry 索引结构与 `10-distribution-index.md` 的 `10-index.schema.json` 保持兼容。

## 5. 一致性

D 套件（D01–D09）覆盖：发现字段完整性、方法名对齐、版本不支持报错、版本命中采用、
能力交集过滤、缓存有效期判定、验签过滤、信誉 / 版本过滤、确定性排序。
