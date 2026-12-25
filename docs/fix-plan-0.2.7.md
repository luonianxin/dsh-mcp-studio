# 修复方案：MCP Studio 兼容 DSH-next 并支持原生 MCP 工具编辑

## 背景

当前仓库版本为 `0.2.6`，运行时目标是 DSH `0.2.1-rc.2` 至 `0.3.0-0`。当前 DSH-next 安装包内置 DSH `0.2.2-rc.5`、Node.js `>=24.9.0`，与现有插件的运行时契约、版本化 Host 入口和安装校验需要重新核对。现有代码已经具备原生 MCP 来源的盘点、连接编辑和启停能力，但“安装出现未知问题”尚未由真实 DSH-next 安装结果定位，不能直接把某一处猜测当成根因。

## 目标

1. 找到并修复在 DSH-next 中安装/激活失败的真实原因，安装结果不再停留在 `unknown` 或模糊错误。
2. 支持在设置页编辑原生 Cordis 已注册的 MCP 工具来源连接配置；不泄露凭据，不允许 Agent 代替用户改配置。
3. 升级插件版本，生成新的版本化 Host 入口和 release 依赖目录，避免 Host 模块缓存继续执行旧后端。
4. 在真实 DSH-next 中验证安装、激活、设置入口、原生工具编辑、启停及重启后的持久化。

## 修复路线

### 1. 先定位安装问题

- 记录 DSH-next `2.0.24-next` 实际安装返回的 `application`、`warnings`、失败码和完整诊断。
- 核对包 manifest、`engines.dsh`、`exports`、`files`、`dsh.bundle.patch` 和 patch 中的 Host 入口是否满足 DSH-next 的 bundle loader。
- 检查 DSH-next 运行时提供的 `configEditor`、`pluginManager`、`tools` 和 settings slot 契约；不凭旧版 API 名称猜测。
- 保留现有版本化入口策略，但将版本路径、导出路径和分发清单一次性同步，避免只改根 `package.json` 造成旧模块缓存复用。

### 2. 巩固原生 MCP 编辑能力

- 以 `@deepseek-ai/dsh-mcp-client` 的 Cordis 注册项为唯一可信来源，按 `entryId` 与 namespace 做唯一匹配。
- 编辑表单支持 HTTP/Streamable HTTP 与 stdio：地址/命令、参数、工作目录、namespace，以及凭据的保留、替换、清除。
- 凭据只回传“已配置/未配置”和计数；保存错误统一脱敏；禁止 URL 内嵌用户名、密码和 fragment。
- 禁止编辑 disabled、home patch 或 command-line overlay 覆盖的条目；启停操作只允许用户在设置页执行。
- 保存成功后刷新 inventory，并明确提示“影响当前 profile 的所有会话”；若宿主返回 `restart-required`，展示重启提示。

### 3. 版本与分发

- 升级到 `0.2.7`（如定位结果需要更大范围的 API 迁移，再调整为对应的 next 兼容版本）。
- 生成 `host-0.2.7.js` 与 `release-0.2.7/`，同步 `package.json`、`exports`、`files`、`cordis.patch.yml`、CHANGELOG 和验证文档。
- 不删除现有用户数据、Studio 连接或 Agent 授权；仅当原生来源连接地址/命令/凭据发生变化时撤销该来源关联授权并提示重新确认。

### 4. 验证与回滚

- 自动回归：`pnpm run check`、`pnpm test`，补充 DSH-next manifest/patch/真实入口测试。
- 宿主验证：安装结果为 `application: applied` 且 `warnings: []`；新会话确认 settings slot、Host tool 和 `/api/mcpstudio` 均可用。
- UI 验证：编辑 HTTP、stdio、保留/替换/清除凭据、启停、disabled 拒绝、overlay 拒绝、重启提示和异常脱敏。
- 回滚：保留 `0.2.6` 的发布目录与入口，若 `0.2.7` 激活失败，恢复 patch 到旧入口，不改写 profile 原生 MCP 配置。

## 预期效果

- 插件安装失败时显示可定位的错误码和修复建议，而不是“未知问题”。
- 设置 → MCP 服务中可以看到“原生 MCP 来源”与已注册工具数量，点击“编辑配置”即可修改连接。
- 原生工具的 schema 可浏览，但不会被 MCP Studio 重复注册、不会被 Agent 越权调用。
- 保存后的配置写入当前 profile patch，启停状态和重启要求清晰可见。

## 当前待确认项

- DSH-next 实际安装返回的第一条失败错误及其触发阶段。
- DSH-next `configEditor.edit` 与 `pluginManager.setPluginEnabled` 的运行时签名是否与现有实现一致。
- 是否需要兼容同一 profile 中已安装的 `0.2.6` 旧入口并提供无损迁移。
