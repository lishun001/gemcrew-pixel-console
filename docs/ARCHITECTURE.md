# GemCrew 控制台代码结构

## 范围与原则

控制台使用 Node.js 20+ 和原生 HTML、CSS、JavaScript。素材库、关卡管理、竞品关卡、美术需求共用一个服务和一套登录。本次重构只调整模块职责与渲染实现，**不改变已有路由、数据格式、权限规则或业务含义**，不需要数据迁移。

## 模块地图

```text
server.mjs                     服务配置、依赖组合、鉴权顺序与 HTTP 路由
├─ site-auth.mjs               登录、会话、登录后跳转
├─ site-pages.mjs              页面清单、静态资源白名单、公共导航
├─ action-guard.mjs            一次性操作凭证、过期/断连检查
├─ http.mjs                    请求体上限、HTTP 错误、重定向
├─ storage-usage.mjs           运行记录和备份的大小统计
├─ asset-records.mjs           素材标记、反馈、修改轮次与写入队列
└─ levels.mjs                  关卡、美术需求 API 与业务编排
   ├─ level-store.mjs          关卡存储、备份、历史、恢复和串行队列
   ├─ level-images.mjs         NAS 图片解析、范围校验、图片输出
   └─ level-competitors.mjs    两个竞品项目与摘要/预览接口
      └─ competitor-catalog.mjs 后台线程解析、校验、版本缓存

public/app.js                  素材库加载、操作和弹窗编排
├─ asset-model.js              文件名字段、标记判断、筛选结果缓存
└─ asset-gallery.js            筛选控件、分页与图库渲染

public/levels/app.js           关卡页面状态、操作和弹窗编排
├─ level-model.js              旧/新关卡记录解释、筛选、统计、ID 查重
├─ level-card.js               单张关卡卡片
├─ image-preview.js            放大图、同色色块识别与高亮
├─ history-view.js             操作历史展示
└─ guide-inversions.js         机制、引导类型及倒挂判断

public/levels/competitor.js    竞品页面状态、筛选、对比和保存编排
├─ competitor-card.js          竞品卡片和 1v1 对比卡片
└─ competitor-preview.js       两竞品摘要、预览加载、缓存和像素绘制

public/levels/art-requests.js  美术需求状态、表单和保存编排
└─ art-request-images.js       参考图/制作图、图片信息和占位展示

public/levels/render-cards.js  三个关卡相关页面共用的分批渲染
public/network-guard.js        请求超时、重复操作保护与失败提示
public/storage-usage.js        公共导航中的记录空间展示
```

## HTTP 与访问边界

`server.mjs` 是服务组合入口，保持以下处理顺序：

1. 设置响应安全头，检查 Host、Origin 和跨站访问。
2. 处理登录与兼容跳转，再检查网站会话。
3. 发放或校验一次性操作凭证。
4. 分发关卡接口；素材接口另外检查 `X-GemCrew-Console`。
5. 分发素材、图片及静态资源，统一处理错误。

页面、接口、NAS 预览都受现有登录保护。静态文件仅允许 `site-pages.mjs` 的 `publicFiles` 中明确列出的资源。图片必须通过现有接口读取，服务端检查真实路径、目录范围、文件类型和符号链接边界；不得直接把任意文件路径变成公开资源。

## 关卡与美术需求的保存流程

`level-store.mjs` 为关卡和美术需求提供**同一个串行队列**。`levels.mjs` 的相关读写通过 `useData` 进入队列，以保证关联操作读取一致状态。不要按接口另建写入队列。

关卡保存顺序如下：

1. 等待初始化及前面的操作，恢复尚未完成的保存。
2. 检查操作仍有效；读取当前数据，核对 `If-Match` / ETag。
3. 计算变化、执行对应业务校验；无变化则直接返回。
4. 生成修改前 ZIP 备份。
5. 记录原历史长度，将新数据和历史记录原子写入 `pending-save.json`；提交前再次检查操作是否有效。
6. 按记录长度恢复/追加历史，原子更新关卡及可选的美术需求文件。
7. 删除 pending 文件，完成保存。

启动时先恢复 pending，再生成启动备份。恢复会截断尚未完成的历史尾部，避免重复追加。若历史长度已经小于记录偏移，则停止恢复，保留数据供排查。pending 已提交的保存由恢复流程完成，不能只删 pending 来“取消”。

独立美术需求修改在同一队列中校验 ETag、备份并原子写入；制作状态与该需求的历史写在一起。把制作图应用到关卡时，关卡和美术需求通过同一 pending 记录更新。冲突返回 `409`，前端提示用户重新确认，不静默覆盖。

## 素材记录的队列

`asset-records.mjs` 保留两条独立串行队列：

- `usageWrites`：已使用标记，保存到 `used-assets.json`。
- `feedbackWrites`：不可使用、修改反馈、修改轮次与历史，保存到 `asset-feedback.json`。

每次从最新文件读取后修改，再写临时文件并原子替换。队列失败不会阻塞后续手动操作。复制路径前等待反馈写入，目录扫描时沿用图片修改时间核对反馈轮次。不要绕过队列直接写这些文件。

## 前端状态与流畅性

页面入口负责网络、弹窗和保存后的状态同步；模型模块负责可重复计算的记录解释；卡片模块负责 DOM。将新业务逻辑优先放在对应模型或功能模块，不把页面入口继续扩展成所有功能的实现集合。

- 素材库保持每页 48 张；缓存当前目录的文件名索引和最后一次筛选结果，翻页复用结果。标记/反馈改变要使筛选缓存失效，切换目录释放旧索引。搜索按动画帧合并渲染。
- `render-cards.js` 按帧分批追加卡片，每帧最多 48 张并控制时间预算。新渲染取消旧任务，避免旧筛选结果继续追加；需要时保持旧网格高度以稳定滚动位置。
- 竞品先读摘要，再按可见范围分批获取预览，每批最多 64 关。预览缓存按项目及 revision 隔离，并限制容量；旧请求完成后不能填入新版本缓存。
- 文件名元数据使用有限缓存。不要为优化重复计算而无限保留历史目录、旧图片或完整 DOM。
- `network-guard.js` 保留超时和重复操作保护：忽略重复提交，不在网络恢复后自动重放编辑。图片后台预览与用户保存动作分别管理。

## 运行数据与代码分开

以下是运行数据，**不得纳入 Git 提交或用本地空文件覆盖线上内容**：

- `level-data/levels.json`、`history.jsonl`、`art-requests.json`。
- `level-data/pending-save.json`、`level-data/数据备份/`。
- `used-assets.json`、`asset-feedback.json` 的实际使用记录；仓库已有空初始化文件不代表线上数据。
- 网站密码摘要、SSH/NAS 凭据及其他私有配置。

NAS 只读挂载，保存记录引用图片路径；竞品源文件继续从 NAS 读取。本地验证用临时目录的合成数据或独立副本，禁止把真实密码、凭据、业务记录放进测试代码、日志和截图。

## 新功能与维护入口

| 需求 | 优先修改位置 |
| --- | --- |
| 关卡筛选、统计、记录解释 | `public/levels/level-model.js` |
| 卡片外观或按钮 | 对应 `*-card.js`、`public/levels/style.css` |
| 引导机制和倒挂规则 | `public/levels/guide-inversions.js` |
| 竞品预览和绘制 | `public/levels/competitor-preview.js` |
| 关卡/美术需求接口 | `levels.mjs`，复用现有存储与图片模块 |
| 素材标记和反馈保存 | `asset-records.mjs` |
| 访问控制或服务分发 | `server.mjs`、`site-auth.mjs` |
| 公共导航和静态资源注册 | `site-pages.mjs`、`public/console.css` |

新增浏览器模块要同时注册 `site-pages.mjs` 静态白名单；所有新增 JavaScript 模块纳入 `package.json` 的 `npm run check`；服务启动所需文件纳入 `deploy-linux.sh` 检查清单，并核对发布流程兼容。页面入口资源版本应一起更新。

每步改动先保存可回退基线，再验证对应操作及登录、冲突、取消、异常输入。保持小范围提交，回退代码不等于回退运行数据。完整重构范围、阶段和回退说明见 [REFACTOR.md](REFACTOR.md)。
