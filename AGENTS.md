# GemCrew 控制台维护规范

本文件适用于维护像素素材库、关卡管理和竞品关卡的人及编码代理。项目前端为原生 HTML、CSS 和 JavaScript，后端使用 Node.js 20+，三个功能共用一个服务和一套网站登录。

## 改动范围

- 按当前需求改动和验证。先找到现有入口与数据流，再复用组件、样式和函数。相邻功能的重构、全文件格式化和新依赖分别处理。
- 保留现有路由、按钮和交互。涉及数据口径、权限、批量删除或部署方式时，先说明影响范围和验收方式。
- 新增界面沿用顶部导航、`public/console.css` 的颜色、按钮和弹窗样式。文案写清操作和状态，在桌面和手机宽度下均能使用。

## 维护入口

| 功能 | 代码位置 |
| --- | --- |
| 全站登录、路由和公共导航 | `site-auth.mjs`、`server.mjs`、`public/console.css` |
| 像素素材库、使用标记和素材反馈 | `public/index.html`、`public/app.js`、`public/styles.css`、`server.mjs` |
| 关卡管理、操作历史和备份 | `public/levels/index.html`、`public/levels/app.js`、`levels.mjs` |
| 竞品关卡和 1v1 对比 | `public/levels/competitor.html`、`public/levels/competitor.js`、`competitor-catalog.mjs` |
| 记录空间展示 | `public/storage-usage.js`、`server.mjs` 的 `/api/storage-usage` |

- 新增静态资源时，核对 `server.mjs` 的 `publicFiles`。新增 JavaScript 文件时纳入 `npm run check`；新增服务启动依赖时同步核对 `deploy-linux.sh` 的文件检查。
- 保留全站登录检查、素材接口的 `X-GemCrew-Console` 请求头校验，以及访问图片时的 NAS 路径范围校验。新增业务页面、接口和预览均走现有登录保护。
- 保留关卡列表的分批渲染和竞品数据的摘要、按可见范围加载预览。改动后检查首次进入、来回切换、筛选和长列表滚动。

## 数据与凭据

- `used-assets.json`、`asset-feedback.json` 和 `level-data/` 是运行数据。仓库跟踪的空 `used-assets.json` 是初始化文件。线上标记、反馈、关卡、历史和备份留在部署环境，发布时核对暂存区。
- 网站访问密码、密码摘要、SSH/NAS 凭据和含凭据的包存入各自的私有配置位置。Git、日志、截图和共享测试数据使用脱敏内容。
- 编辑关卡时沿用 `ETag` / `If-Match` 版本检查。收到 `409` 时提示用户刷新并确认，保留已有备份、操作历史和保存中断恢复逻辑。素材标记和反馈继续通过现有服务端写入队列保存。
- 修改记录格式时验证旧数据能继续读取，涉及迁移则说明备份、迁移及恢复方法。测试导入、保存、清理时使用独立的数据副本。
- NAS 由服务器只读挂载，通过 `NAS_MOUNT_POINT` 和 `NAS_IMAGE_ROOT` 配置。关卡记录保留图片路径，竞品源数据继续从 NAS 读取。个人电脑路径和线上凭据放在配置中。

## 验证与发布

1. 用 `npm start` 在本机验证本次改动，至少走一遍受影响的页面或操作。修改登录、写入、路径或列表加载时补测相应的登录拦截、并发冲突、异常输入或切换场景。
2. 代码变更运行 `npm run check` 和 `git diff --check`，改动 Linux 脚本时追加 `bash -n deploy-linux.sh`。提交前查看 `git status --short` 和已暂存的差异，只提交本次需求涉及的文件。
3. 收到发布指令后使用 `$gemcrew-linux-release` 更新既有 Linux 服务。首次部署或调整 NAS、端口、运行账号和 systemd 配置时按 [Linux 部署说明](LINUX-NAS.md) 操作。启动方式、依赖或健康检查有变化时，同步检查发布技能是否兼容。
4. 交接时写明改动、验证结果和未验证的事项。已发布的改动同时记录提交 SHA、内网入口和线上检查结果。
