# Release 后自动更新商店 PR

正式包继续由 GitHub Actions 云端测试、打包和发布。本流程只更新商店安装地址，不需要升级插件版本，也不会重写已发布的 0.2.8 附件。

## 一次性配置

在源仓库的 [Actions Secrets 设置](https://github.com/luonianxin/dsh-mcp-studio/settings/secrets/actions) 新建 Repository secret：

- 名称：`MARKETPLACE_TOKEN`。
- 值：能够写入 `luonianxin/awesome-dsh-plugin`，并向公开上游 `awesome-dsh-plugin/awesome-dsh-plugin` 创建、更新 PR 的 GitHub Token。
- 对当前两个公开仓库，可以使用设置有效期的 classic PAT，权限选择 `public_repo`。不需要为私有仓库授予 `repo` 全量权限。
- fine-grained PAT 对非自己拥有的公开仓库投稿、跨 owner 操作存在限制；不要仅凭能够读取或写入 fork 就认定它能创建上游 PR。采用此类型前需要核实两项操作均获准。
- Token 只填入 GitHub Secret，不要发到聊天、写入代码或提交日志。到期后替换同名 Secret。

默认 `GITHUB_TOKEN` 仅用于读源仓库；它无法写入另一个仓库。`MARKETPLACE_TOKEN` 缺失时，任务明确报错，不会假装投稿成功。MCP 连接里配置的 Token 不会自动成为 Actions Secret。

仓库需要允许 GitHub Actions 运行。发布任务的 `contents: write` 权限只用于本仓库 Tag 和 Release；投稿任务自身的默认 Token 是 `contents: read`，跨仓库操作使用上述 Secret。

## 触发方式

1. 原 `Publish release` 完成测试、包校验和正式 Release 发布后，显式调用 `Update marketplace PR`。GitHub 默认 Token 创建 Release 不会再次触发普通 Release workflow，因此必须保留这条直接调用链。
2. 在网页或其他客户端正式发布 Release 时，`release: published` 也会触发投稿。
3. 重跑投稿而不重新构建：进入 [Update marketplace PR](https://github.com/luonianxin/dsh-mcp-studio/actions/workflows/marketplace.yml)，点击 Run workflow，填写稳定版 Tag，例如 `v0.2.8`。留空时处理最新正式版。

同一仓库的投稿任务串行执行。普通推送和手动运行使用触发时的代码提交；Release 事件从 `main` 取脚本，以兼容不包含投稿脚本的旧 Tag。

## 投稿行为

脚本校验正式稳定版 Release、Tag 中的插件 manifest、`.tgz` 及 `SHA256SUMS.txt`，下载并核验 SHA-256，同时检查安装包内部的名称、版本及 `dsh.bundle`。任一不一致都停止投稿。

商店首次投稿从上游当前默认分支创建 fork 分支，只改 `data/plugins/luonianxin__dsh-mcp-studio.yml` 的 `tarball`。描述、图标、分类和生成的 README 保留。

自动化通过开放 PR 的实际文件和安装地址识别本插件，不依赖分支命名：

- 同版本 PR 已存在：复用，返回其链接。
- 旧版本 PR 尚待审：在原分支追加本条目更新，更新 PR 标题和说明。
- 已合并或待审版本高于目标：跳过旧 Release，避免降级。
- 上游已使用该地址：无需再提 PR。
- 分支混入其他文件、搜索结果不完整或存在多个本插件开放 PR：停止并提示人工处理。

首次分支名为 `automation/mcp-studio-v版本号`。更新旧 PR 时保留它原来的分支名。流程不会自动合并商店 PR；商店维护者合并并完成站点构建后才会上架。

## 发布失败与恢复

新版本先创建固定 Tag 和草稿 Release，上传包与校验和，全部成功后才转为正式版。草稿上传失败时重跑 `Publish release`：按固定 Tag 重建并替换草稿附件，然后公开。已经正式发布的 Release 附件不覆盖。

如果 Release 已成功，只有投稿失败，修复 Secret、权限或冲突后单独重跑 `Update marketplace PR` 即可。无需删除 Release 或重新发布同版本。

Actions Summary 会显示 `created-pr`、`updated-pr`、`existing-pr`、`already-current`、`skipped-newer` 或 `skipped-newer-pr`，以及适用时的 PR 链接。日志中的 403 只能证明相应请求被拒绝，应核对实际权限与仓库策略，不据此断言缓存了旧 Token。

## 本地验证

```powershell
npm install --ignore-scripts --package-lock=false
npm run check
npm test
node --check scripts/submit-marketplace.mjs
```

新增测试使用离线模拟 API，覆盖创建、重跑、任意命名的已有 PR、旧 PR 更新、待审新版保护、校验失败和混入其他文件等场景。`Check release automation` 在相关 PR 与 main 推送时运行这些测试，不使用投稿 Secret。
