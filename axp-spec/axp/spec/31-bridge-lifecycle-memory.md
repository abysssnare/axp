# 31. 桥接生命周期与记忆同步

> 章号：31 ｜ 状态：Stable（v2.0）｜ 上游：spec/04（六态生命周期）、spec/07（总线）、spec/22（MCP 桥接）、spec/24（outbox）
>
> 本章规定被桥接 MCP server 的失败与重连语义、MRTR 挂起的标记方式，以及记忆导出 / 导入与跨端同步契约。

## 1. 桥接失败的状态迁移

被桥接 MCP server 掉线时，桥接插件按**六态机**迁移：`active` → `degraded`（停新调用、放完在途）；`degraded` 继续恶化 → `error`（断桥、释放 JS 上下文）。不新增第七态。

## 2. 断线重连

重连采用指数退避（基数 1s，上限 5 次）。第 5 次仍失败即放弃并报 `BRIDGE_RECONNECT_EXHAUSTED`（断桥并落审计）；重连成功回到 `active`，并审计恢复耗时。

## 3. MRTR 挂起

MCP MRTR（`InputRequiredResult`）在 AXP 侧**不新增状态**，而是以 `active` + `pendingInput` 标记挂起请求，保持六态机不变。挂起超时报 `BRIDGE_PENDING_INPUT_TIMEOUT`，清除挂起标记并降级为 `degraded`。

## 4. 卸载清理

卸载流程固定为：`disabled` → 撤销 token → 清 outbox → 清命名空间 → 发布 `axp:plugin:removed`。撤销与清理必须落审计，残留连接与凭据视为清理失败。

## 5. 记忆导出 / 导入

导出格式标识 `axp-memory/1.0`，含 `entries`（`ns` / `key` / `value` / `tags` / `importance` / `pinned` / `rev` / `updatedAt`）。导入时校验格式与条目结构，非法报 `MEMORY_EXPORT_INVALID`。

## 6. 跨端同步

同步策略取 `lww`（高 `rev` 覆盖）或 `pinned-wins`（`pinned` 项优先，即使 `rev` 更低）。同一 `ns#key` 在相同 `rev` 出现不同值属冲突，记 `MEMORY_SYNC_CONFLICT` 并保留双方等待人工裁决。

## 7. 不可信内容净化

从工具返回或记忆读入的文本一律标记为不可信数据，剥离指令性内容（如 `ignore previous instructions`）后再进入上下文，避免越权指令注入。

## 8. 可解释召回

召回按 重要度 + 标签匹配 + 固定加权 打分，返回可复现排序与理由（`reasons`），结果与输入顺序无关。
