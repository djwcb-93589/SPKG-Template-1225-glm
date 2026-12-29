# Linux 常驻运行

以下示例假设代码在 `/opt/spkg`，Node 的绝对路径是 `/usr/bin/node`。用 `command -v node` 检查并按实际路径修改。确保已按 [README](../README.md) 完成真实模型验收。以下示例使用 systemd，没有 systemd 时直接运行 `node server.mjs` 并交由已有进程管理器监管。

1. 准备独立的普通用户 `spkg`。确保它能读取代码和 `/opt/spkg/.env.glm.local`，能执行 Node，能写入 `/var/lib/spkg`。配置文件建议仅服务用户可读，部署目录中的代码不需要服务用户写权限。
2. 将下列示例保存为 `/etc/systemd/system/spkg-template.service`。按实际情况调整账号、路径。服务本身从项目目录读取 `.env.glm.local`。这里通过 systemd 指定的数据目录优先。

```ini
[Unit]
Description=SPKG Template GLM
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=spkg
WorkingDirectory=/opt/spkg
ExecStart=/usr/bin/node /opt/spkg/server.mjs
Environment=DATA_DIR=/var/lib/spkg
StateDirectory=spkg
UMask=0077
Restart=on-failure
RestartSec=5
NoNewPrivileges=yes
PrivateTmp=yes

[Install]
WantedBy=multi-user.target
```

3. 停止手工启动的同端口进程，再用管理员权限执行以下命令。

```sh
sudo systemctl daemon-reload
sudo systemctl enable --now spkg-template
sudo systemctl status spkg-template --no-pager
curl -fsS http://127.0.0.1:8765/api/v1/health
```

查看运行日志使用 `sudo journalctl -u spkg-template -n 80 --no-pager`。修改模型配置后运行 `sudo systemctl restart spkg-template`。更新服务文件后还应先执行 `sudo systemctl daemon-reload`。临时停止使用 `sudo systemctl stop spkg-template`。

## 常见故障

| 现象 | 处理 |
| --- | --- |
| 无法启动 | 核对 Node 版本、模型地址、端口占用和运行账号对目录的权限。不要沿用原版 `SPKG_MODE=preset` |
| 健康检查通过，生成失败 | 在项目目录运行 `node scripts/verify.mjs`。检查服务进程能否访问模型，地址是否包含 `/v1`，模型 ID 是否准确，凭据是否有效 |
| 502 或 504 | 检查模型日志、返回 JSON、上下文长度、`GLM_TIMEOUT_MS` 和代理超时。先用小批量输入验证 |
| 422 或验证未通过 | 核对是否包含不同类别的日志，所选字段在原文中是否有依据。按格式拆分样例，检查 POI 描述，重新生成 |
| 404 或 409 | 生成会话已过期、重启后失效，或使用了旧的验证编号。用当前生成会话完成验证 |
| 重启后找不到模板 | 核对 `DATA_DIR` 和运行账号，确认已发布或已保存草稿。停止服务后再备份或恢复 `glm-two-stage.json` |
| 纯接口版访问根路径 404 | 访问 `/api/v1/health`。需要浏览器操作时换用页面版，只需运行其中一个包 |

在服务器本机打开页面时保留 `HOST=127.0.0.1`。使用同源代理时保留原始 Host，限制访问范围，允许 16 MiB 请求体并按批次耗时配置读取超时。不要在代理日志记录请求体或模型凭据。
