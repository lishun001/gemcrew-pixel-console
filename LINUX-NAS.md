# 在 Linux 上自动连接 NAS

以下步骤适用于使用 systemd 的 Linux 主机。示例把 ArtPuzzle 共享只读挂载到 `/Volumes/ArtPuzzle`。

## 控制台入口与访问密码

打开控制台地址后，先输入团队访问密码。登录后顶部功能栏可切换「像素素材库」「关卡管理」「竞品关卡」，1v1 对比在竞品关卡中开启。一次登录可访问全部功能，服务重启后需重新登录。

把原 `server.py` 中 `PASSWORD_HASH` 引号内的 64 位 SHA-256 摘要单独写入 `level-data/password.sha256`，原关卡工具的密码即可用于登录整个网站。迁移已有数据时，在原工具停止编辑后复制 `levels.json` 和 `history.jsonl` 到同一目录。这些文件由运行账号持有，目录权限建议设为 `0700`，文件权限建议设为 `0600`。安装系统的 `zip` 命令后启动服务。

关卡图片通过服务读取 NAS 的 `GemCrew/pixel/`，竞品数据读取同一共享下的 `GemCrew/foodhunt/competitor-data.json`。现有记录里的 `/Volumes/ArtPuzzle/GemCrew/pixel/` 路径可以直接读取。关卡数据写入本地 `level-data/`，既有数据在启动时、有变更的保存前备份为 `level-data/数据备份/` 中的 ZIP。恢复时先停止服务，再从同一备份恢复关卡文件及历史记录。配置了 `LEVEL_DATA_DIR` 的手动启动使用该目录保存相同文件。请让一个服务实例负责同一份可编辑数据。

### 网络超时与操作有效期

控制台请求最多等待 5 秒，同一异步操作未结束时的重复提交会被忽略，不会排队或自动重试。保存请求先从登录保护的 `/api/action-permit` 获取一次性操作凭据，再通过 `X-GemCrew-Action` 请求头提交；凭据由服务器计时，5 秒失效。服务端在数据真正写入前检查有效期及连接状态，过期操作返回 408，缺少或重复使用的凭据返回 428。原有 `ETag` / `If-Match` 校验继续生效。

更新此版本后需刷新已打开的旧页面。已经进入原子保存流程的操作会完成历史和数据写入，不因断网拆分事务；客户端若超时，应刷新核实结果后手动重试。发布时必须同时包含 `action-guard.mjs` 和 `public/network-guard.js`；无需更改运行数据格式、密码或 systemd 配置。

### Colony Flow 关卡汇总

竞品关卡页面的“项目选择”支持 Food Hunt 和 Colony Flow。Food Hunt 继续读取 `GemCrew/foodhunt/competitor-data.json`；Colony Flow 读取同一 NAS 共享下的 **`GemCrew/colonyflow/colonyflow.html`**。例如当前挂载点为 `/Volumes/ArtPuzzle` 时，完整位置为 `/Volumes/ArtPuzzle/GemCrew/colonyflow/colonyflow.html`。将汇总 HTML 原文件复制到这个位置即可，不需要拆出 JSON 或图片。文件可离线打开，服务只提取其中的压缩 JSON，不执行 HTML 中的脚本。

可从 LevelAtlas 的 Colony Flow 离线图鉴重新生成汇总文件：

```bash
node scripts/export-colony-catalog.mjs /path/to/LevelAtlas/index.html /path/to/LevelAtlas/colonyflow.html
```

本次源数据共 2700 关，包含 3332793 个有效色块。导出时逐关核对尺寸、方块数、颜色数、像素范围和重复像素，并将 Colony 的列优先编号转为控制台使用的行优先编号；原配置颜色保持不变。汇总包含难度、机制和箱子数量摘要，原始完整玩法配置仍保留在 LevelAtlas 的 `index.html`。

两个项目的 1v1 共用 GEMCREW 关卡序列和图片，确认状态分别保存。原 Food Hunt 的 `compareReview` 保持兼容；Colony Flow 的确认保存在关卡记录的可选字段 `competitorReviews.colonyflow` 中，沿用现有版本检查、操作历史和备份，无需迁移旧记录。应用修改图和新建关卡仍会修改共用的 GEMCREW 关卡图片。

1v1 中的“加入美术需求”只保存竞品图片来源，按加入顺序追加到 `art-requests.json`，不复制 GEMCREW 关卡配置或制作图。竞品来源的 `image.project` 区分 `foodhunt` / `colonyflow`，旧记录未填写时按 Food Hunt 读取；`importSource: "competitor-compare"` 标记从 1v1 加入的需求。相同项目和竞品关号只加入一次，已加入时按钮按界面约定显示“已制作”（表示已加入需求）。保存沿用 ETag 检查、写入队列、保存前备份和原子替换，旧记录无需迁移，恢复时可从备份还原 `art-requests.json`。

上传前如已有旧版 `colonyflow.html`，先另存副本，再用临时文件上传完成后替换；需要恢复数据源时换回旧文件。页面切换项目会重新校验文件版本，源文件尚未上传或版本变化时会显示错误提示。

## 用脚本部署

在已安装 Node.js 的 Linux 服务器上进入项目目录，运行以下命令。

```bash
sudo bash deploy-linux.sh
```

网站默认以 `root` 运行，端口为 `14173`。在 `root` 终端可直接运行 `bash deploy-linux.sh`。首次运行时按提示填写 NAS 账号和密码。已有匹配的 `/etc/fstab` 自动挂载配置可以继续使用。用 `bash deploy-linux.sh --help` 查看指定运行用户、Node.js 路径、端口或共享地址的方法。

再次运行脚本时会沿用已有服务的 Node.js 路径、端口和监听地址。需要调整时，可以显式传入 `NODE_BIN`、`PORT` 或 `LAN_HOST`。

部署完成后，从客户端运行 SSH 转发命令，将 `用户名@Linux服务器` 换成实际登录地址，然后打开 [素材库](http://127.0.0.1:14173/)。

```bash
ssh -N -L 127.0.0.1:14173:127.0.0.1:14173 用户名@Linux服务器
```

### 用服务器 IP 访问

在 Linux 主机上指定网卡的内网 IPv4 地址。以下命令会重新部署服务，并限制网页只能浏览 `NAS_IMAGE_ROOT` 指定的素材目录。

```bash
sudo env LAN_HOST=192.168.3.151 bash deploy-linux.sh
```

同网段或路由可达的电脑可打开 [内网素材库](http://192.168.3.151:14173/)。能连通该端口的客户端可预览图片并修改共享使用标记。

## 美术需求参考图上传存储

单条新增美需和批量新增每一项均可选择本地图片作为左侧参考图。支持 PNG、JPEG、WebP 和 GIF，每张最大 10 MiB。选择的图片先暂存在 `LEVEL_DATA_DIR/art-reference-pending/`，提交需求后保存到专用 NAS 目录。后续上传时会清理超过 24 小时的临时文件。需求中保存上传图片的引用，参考图通过网站登录保护的接口读取。

先在 NAS 中创建 `ArtPuzzle/GemCrew/美术需求参考图`，并赋予服务使用的 NAS 账号该目录的读写权限。已有 `/etc/gemcrew/artpuzzle.credentials` 可用于连接，配置脚本只使用文件路径。凭据文件由 root 持有，权限设为 `0600` 或 `0400`。

已有 Linux 服务在首次启用上传时执行一次以下命令。

```bash
sudo bash scripts/setup-art-reference-storage.sh
```

脚本将 `//192.168.1.5/ArtPuzzle` 的 `GemCrew/美术需求参考图` 子目录独立挂载到 `/var/lib/gemcrew-art-references`，检查实际挂载来源与应用用户的写入权限，然后为服务添加 `ART_REFERENCE_DIR` 环境变量并重启。该挂载有单独的 systemd 单元，原素材目录继续使用已有只读挂载。服务通过 `RequiresMountsFor` 和 `BindsTo` 依赖参考图挂载，挂载单元停止时服务也会停止。NAS 连接失败时需恢复连接后启动服务。

首次完整部署也可使用以下命令启用相同配置。

```bash
sudo env SETUP_ART_REFERENCE_UPLOAD=1 bash deploy-linux.sh
```

后续普通发布会保留服务的参考图存储配置。团队发布技能只更新代码并重启服务，首次启用时仍需执行上述存储配置命令。使用其他共享或凭据文件时，可向配置脚本传入 `NAS_SHARE` 和 `NAS_CREDENTIALS_FILE`。`APP_USER` 默认从现有服务读取。

手动运行服务时，`ART_REFERENCE_DIR` 可指定已挂载且可写的专用参考图目录。Linux 服务在读写前会校验该目录所属的 CIFS/SMB3 挂载，挂载缺失或只读时会显示错误。未指定时使用 `NAS_MOUNT_POINT/GemCrew/美术需求参考图`。参考图文件在 NAS 保存，关卡与需求记录备份继续保存在 `level-data/数据备份/`。恢复需求记录时应同时保留 NAS 上对应参考图文件，NAS 目录使用团队现有备份方式。

## 手动配置系统挂载

1. 安装发行版提供的 `cifs-utils`，然后创建挂载目录和凭据文件。

   ```bash
   sudo mkdir -p /Volumes/ArtPuzzle
   sudo install -d -m 0700 /etc/gemcrew
   sudo touch /etc/gemcrew/artpuzzle.credentials
   sudo chmod 0600 /etc/gemcrew/artpuzzle.credentials
   sudoedit /etc/gemcrew/artpuzzle.credentials
   ```

   ```ini
   username=你的 NAS 账号
   password=你的 NAS 密码
   ```

2. 用 `sudoedit /etc/fstab` 添加以下一行。如果该挂载点已有条目，就更新现有条目。用 `id -u` 和 `id -g` 查看运行素材库的用户和组，把示例中的两个 `1000` 替换成实际值。

   ```fstab
   //192.168.1.5/ArtPuzzle /Volumes/ArtPuzzle cifs ro,credentials=/etc/gemcrew/artpuzzle.credentials,uid=1000,gid=1000,file_mode=0440,dir_mode=0550,_netdev,nofail,x-systemd.automount,x-systemd.mount-timeout=20s 0 0
   ```

3. 重新加载配置并启动自动挂载单元。

   ```bash
   sudo systemctl daemon-reload
   sudo systemctl start "$(systemd-escape --path --suffix=automount /Volumes/ArtPuzzle)"
   ```

## 启动素材库

在项目目录运行以下命令。

```bash
NAS_MOUNT_POINT=/Volumes/ArtPuzzle NAS_IMAGE_ROOT=/Volumes/ArtPuzzle/GemCrew/pixel npm start
```

如果素材库由 systemd 服务运行，把该服务里的 `NAS_MOUNT_POINT` 和 `NAS_IMAGE_ROOT` 更新为上面的路径，再重新加载并重启服务。

打开 [素材库](http://127.0.0.1:4173/) 会尝试读取素材目录并触发挂载。也可以点击右上角的「连接 NAS」，挂载确认后会进入目录选择器。「浏览挂载卷」从 `/Volumes` 打开。

连接失败时，可通过以下命令查看 Linux 挂载单元的错误。

```bash
systemctl status "$(systemd-escape --path --suffix=mount /Volumes/ArtPuzzle)"
```
