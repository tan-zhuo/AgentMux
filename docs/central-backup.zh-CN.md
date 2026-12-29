# AgentMux 中央服务、迁移与恢复

要让工作群在电脑关机后继续推进，请把 **独立服务** 放在常开的主机上。桌面、手机和浏览器可以连接同一服务。日常换设备只需连接原服务，无需导入备份。

| 使用方式 | 记录保存位置 | 关掉客户端之后 |
| --- | --- | --- |
| 独立服务 `--serve` | 服务主机的数据目录 | 已经启动的任务、交接、定时备份继续。需要审批的步骤仍会等待 |
| 桌面本机或桌面共享 | 运行桌面核心的电脑 | 退出核心会停掉编排和定时备份。已经在主机上托管的终端会话可能继续运行 |
| 安卓本机 | 应用私有目录 | 依赖后台服务。系统停止服务会中断编排，卸载可清除记录和同目录备份 |

每个核心有独立历史。切换连接不会自动搬迁、合并本机记录，也不会同步主机之间的代码。主机列表里的“本机”始终指运行核心的机器。迁移前请检查原工作区、SSH 密钥路径、模型和员工 CLI 在新机上是否仍然可用。

## 1. 连接常开的核心

下面假定已使用包含此功能的版本。命令里的路径和地址需按实际机器调整。示例先只监听回环地址，在本机核对服务。跨设备时改用受保护的内网地址和防火墙，或配置 HTTPS 反向代理。

```sh
export AGENTMUX_DATA_DIR="$HOME/agentmux-central"
# 使用独立挂载盘时，先挂载、确认目录可写，再在首次配置备份前设置
# export AGENTMUX_BACKUP_DIR=/mnt/protected/agentmux
./agentmux --serve --addr 127.0.0.1:8642 --tls
```

1. 将服务交给进程管理器常驻，确保退出 SSH 或注销后仍会运行。仓库中的 `scripts/install-server.sh` 支持 Linux 用户级 systemd。自定义目录需写入服务环境，单独在终端设置不会自动传入 systemd。使用脚本前请核对目标发行版已包含该功能。
2. 核对证书指纹。令牌来自服务日志或数据目录的 `serve-token`，可由 `AGENTMUX_TOKEN` 覆盖。保护日志、令牌和服务器账号。一个令牌代表完整操作权限，包括执行命令、读取记录和设置备份。当前适合一名操作者的多台设备，尚无独立人员账号和分级管理权限。
3. 在桌面或安卓的「设置 → 连接与服务 → 连接模式」选择远程服务，或用浏览器打开该服务，输入访问令牌。在「设置 → 数据与备份」确认当前核心及其数据位置。换设备后用相同地址和令牌登录，查看同一工作群、任务和知识库。卸载连接端不会清除独立服务的记录。
4. 原有数据库会在打开时抽查加密数据，优先使用匹配的系统钥匙串或原目录的 `master.key`。如果原密钥不可用，请解锁原钥匙串、恢复对应密钥文件或在原用户环境制作加密备份，不要替换密钥后强行启动。每个数据目录只允许一个核心运行。若同机桌面已占用目录，给常驻服务使用独立目录并按下文迁移。不能让两个核心共用一个网络盘上的 SQLite 文件。回到本机模式仍可使用本机历史。

网络端的密钥生成、修改计划、手动备份和分块下载需要 Authorization Bearer 令牌，且使用 HTTPS 或直接本机回环连接。使用 HTTPS 反向代理时，只有在核心仅监听回环、可信本机代理覆盖 `X-Forwarded-Proto` 为实际协议的情况下，才可设置 `AGENTMUX_TRUST_PROXY_TLS=1`。不能让客户端自行控制转发头。不要用明文 HTTP 在网络上传递令牌。

## 2. 设置定时加密备份

打开「设置 → 数据与备份」，选择频率和保留份数，生成并保存恢复密钥，确认后开启。等待“最近成功”出现并下载一份加密包做恢复演练。

- 恢复密钥只显示一次。请放在离线介质或密码管理器中，与备份分开保管。核心的自动备份计划只保存公钥。丢失恢复私钥就无法解密旧备份。持有私钥和加密包的人可以读取备份中的记录和已存凭据。
- 可选每 1、6、12、24 或 168 小时一次，保留 1–100 份，初始建议值为每 24 小时、14 份。首次启用立即备份。核心约每 30 秒检查，到期停机则下次启动补做一次，失败约 5 分钟后重试。暂停后仍可手动备份。两种方式共用保留份数。
- 默认保存在数据目录下的 `backups/`。同盘副本无法应对硬盘故障。请把加密包另存到独立设备，或提前将 `AGENTMUX_BACKUP_DIR` 设置为已挂载、绝对路径、非符号链接的专用目录。该路径需在此后的启动中保持一致。备份盘有隐藏标记，掉盘或标记缺失会报错，重新挂载后可点「立即备份」。不会回退到本机磁盘。没有默认向第三方云端上传。
- 新快照写入并登记成功后，才清理该计划超出保留数的旧文件。不要手改文件名、计划或标记。导出时需要足够的本机临时空间存放数据库快照和 SQLite 日志。校验及恢复也需足够空间。中途断电后，再检查磁盘空间和最近成功时间。
- 若必须换盘或更换遗失的恢复密钥，先确保原库正常可读。停掉核心，把数据目录的 `backup-policy.json` 改为一个未使用的留存文件名，保留旧加密包和对应私钥。再指定新位置、重新登记计划并校验新备份。旧文件需自行管理。

无界面环境可停掉使用该目录的核心后运行以下命令。密钥文件名必须未被占用，父目录需存在且位于数据目录和备份盘之外。`init` 会启用定时计划并生成第一份备份。以后在线备份使用设置页，离线手动备份使用 `now`。

```sh
export AGENTMUX_DATA_DIR="$HOME/agentmux-central"
./agentmux --backup init --key-file /media/offline/recovery.key --interval-hours 6 --keep 14
./agentmux --backup now
```

## 3. 迁移本机历史或从故障恢复

先停止派发新任务，等已启动工作结束，再在原核心手动备份。若原机已损坏，请选取最近一份**来源可信**的完整备份。加密校验可以识别损坏和错误密钥，不能证明发送者身份。请先使用生成备份时的版本恢复，核对后再升级。

```sh
archive=/mnt/protected/agentmux/REPLACE_WITH_BACKUP_NAME.age
key=/media/offline/recovery.key
dest="$HOME/agentmux-restored"
./agentmux --backup verify --file "$archive" --key-file "$key" &&
./agentmux --backup restore --file "$archive" --key-file "$key" --dest "$dest"
```

`verify` 和 `restore` 都会解密并检查 SQLite 完整性、结构、关联和受保护的数据。命令输出快照时间、消息数、协作记录数和知识库文件数。`--key-file -` 支持从标准输入读取密钥。目标目录的上级需存在，目标本身必须尚不存在。失败时检查错误信息，确认恢复成功后再启动，避免在错误路径创建空库。

```sh
AGENTMUX_DATA_DIR="$HOME/agentmux-restored" ./agentmux --serve --addr 127.0.0.1:8642 --tls
```

- 备份包含数据库中已提交的员工、群消息、表情、交接与任务结果、工作流、项目、主机、设置、记忆、Skill、知识库解析内容与索引、已存 SSH 密码和口令等。保护字段会在快照内更换为独立主密钥。恢复目录的 `master.key` 与数据库必须一起保护，Unix 上文件权限为 0600，恢复不会覆盖系统钥匙串。
- 工作区代码、外部 SSH 私钥、知识库原始上传文件、模型及 CLI 安装和登录、终端进程与实时输出、客户端未发送草稿需另行管理。快照后的变化无法靠这份快照找回。配置导出不能替代数据库备份。
- 不带入原服务令牌、TLS 文件和备份计划。启动前检查服务环境中有没有沿用旧令牌或证书。默认使用新令牌和指纹。恢复后关闭桌面共享、编排器和定时巡检，不重开旧终端标签。核对数据、主机身份和项目路径，确认旧实例已停止派发，再按需开启编排器、巡检和新备份计划。
- 服务本身被终止时，已有的结果和交接记录会保留。重启会标明哪些步骤中断或未执行，避免重复写代码或反复发送操作。检查远端工作区和实际执行情况后再人工重试。重试会使相应的下游结果失效。正常关闭客户端不触发这套中断处理。

## 4. 可选的无人值守恢复

管理员可以为预备机指定一份已校验的可信快照，使用进程管理器的启动前钩子。示例为 systemd 片段，假设使用专用本地数据盘，目录的上级存在，密钥由受保护的凭据通道单独提供。确保生产数据盘已挂载，避免因路径拼写或临时掉盘恢复到错误位置。

```ini
[Service]
Environment=AGENTMUX_DATA_DIR=/srv/agentmux/restored
ExecStartPre=/opt/agentmux/agentmux --backup bootstrap --file /mnt/recovery/approved.age --key-file /run/credentials/agentmux.key --dest /srv/agentmux/restored
```

`bootstrap` 只在目标目录不存在时执行完整恢复。已有常规数据库时跳过，不读取密钥或备份。已有空目录、目标异常或恢复校验失败时返回失败，阻止服务继续启动。它不挑选最新文件，也不会覆盖或修复损坏的已有数据库。管理员需更新指定快照。完成迁移后可移除钩子并收回密钥。未经配置不会自动回滚线上数据。

## 5. 复现测试

在项目根目录准备 Go、Node、前端依赖，浏览器演练还需要 Linux、tmux、Playwright 和 Chromium。可用 `CHROMIUM` 指定浏览器路径。使用临时目录、随机令牌和本地测试 CLI，不需要正式员工账号。

```sh
(cd frontend && npm run build)
go test -tags headless ./...
go test -race -tags headless . ./internal/backup ./internal/store ./internal/webserve ./internal/profilelock
go test -race -tags headless,agentmux_loopback -run 'TestRoom|TestTeam' ./internal/app
go build -tags headless -o /tmp/agentmux-verify .
node frontend/tests/continuity.browser.cjs /tmp/agentmux-verify
node frontend/tests/backup.browser.cjs /tmp/agentmux-verify
```
