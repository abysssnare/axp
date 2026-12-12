# 27 · 上下文预算与扩展点命名空间（规范性）

> 状态：Draft（AXP v2.0 演进第一波）· 适用 AXP v1.1+ · 最后更新 2026-12-04
> 本文件定义 v2.0 的两项**跨章约束**：扩展点命名空间强制四段式、上下文预算成为清单必填字段。
> 参考实现见参考内核 `src/lib/axp/namespace.ts`；用例见 **N 套件（N01–N09）**；错误码见 `19-error-codes.md` §10。

## 1. 扩展点命名空间

能力全限定名 `MUST` 为四段式：

```
{reverse-domain}/{publisher}/{plugin}/{capability}
```

- `reverse-domain` `MUST` 至少两段（如 `com.example`），`MUST` 全小写；
- `publisher` / `plugin` / `capability` `MUST` 为 `[a-z0-9-]` 且非空；
- 非法名 `MUST` 报 `NAMESPACE_INVALID`；
- 该格式与 MCP 扩展的 vendor 前缀规则同构，从协议层消灭跨发布者同名冲突；
- 出向导出（`22-mcp-bridge.md` §6）的全限定工具名 `{pluginId}/{toolName}` `SHOULD` 升级为四段式全名。

## 2. 上下文预算

上下文预算 `MUST` 成为清单必填字段，直接对标 MCP 的 `ttlMs` / 确定性排序要求。

| 字段 | 类型 | 语义 |
|---|---|---|
| `maxActiveCapabilities` | number | 默认激活能力数上限 |
| `perCapabilityTokens` | number | 单能力描述 token 上限 |
| `totalTokens` | number | 上下文总 token 上限 |
| `onDemand` | boolean | 超预算时是否转按需加载 |

默认值：

```jsonc
{ "maxActiveCapabilities": 12, "perCapabilityTokens": 320, "totalTokens": 4000, "onDemand": true }
```

约束：

- `MUST` 满足 `maxActiveCapabilities × perCapabilityTokens ≤ totalTokens`，否则清单校验失败；
- 装载 `MUST` 按能力名确定性排序（按 `name` 升序）后按序装入，`MUST NOT` 依赖声明顺序；
- 超出激活上限 / 总预算 / 单能力上限时：
  - `onDemand = true`：该能力转**按需发现**（记入 `dropped`），不占激活额度；
  - `onDemand = false`：整批拒绝并报 `CONTEXT_BUDGET_EXCEEDED`，`MUST NOT` 静默截断。

## 3. 与既有章节的关系

- 与 `04-capabilities.md`：能力声明 `MUST` 同时给出四段式全名与上下文预算；
- 与 `22-mcp-bridge.md`：导出 `tools/list` 的 token 预算口径与本章一致（o200k 近似）；
- 与 `26-discovery-registry.md`：Registry 条目 `SHOULD` 携带 `perCapabilityTokens` 上限，供策展过滤。

## 4. 一致性

N 套件（N01–N09）覆盖：四段式合法 / 非法判定、组装、默认预算自洽、预算不自洽报错、
超激活上限转按需、`onDemand=false` 整批拒绝、装载确定性。
