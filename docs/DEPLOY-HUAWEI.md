# 部署到华为云 ECS

> 目标：把这套 Next.js 应用放到一台华为云 ECS 上，通过公网 IP 访问，模型 Key 仍由使用者在浏览器里自己填。  
> 本仓库**不包含任何 AK/SK 或模型 Key**，也不建议把密钥写进镜像、compose 或 Git。

---

## 0. 先在本机确认能跑

```bash
npm ci
npm run typecheck
npm test
npm run build
npm start
# http://localhost:3000/api/health
```

`/api/health` 应返回：

```json
{ "ok": true, "service": "cognitive-scaffold", "version": "1.0.0" }
```

---

## 1. 方案 A：ECS + Docker（推荐）

### 1.1 准备资源

在华为云控制台创建：

- 一台 ECS：Ubuntu 22.04 / 24.04，2 vCPU / 4 GB 起步；
- 弹性公网 IP（EIP），绑定到 ECS；
- 安全组入方向：
  - `22/tcp`：只放行你的公网 IP（不要 `0.0.0.0/0`）；
  - `3000/tcp`：演示环境可放行 `0.0.0.0/0`，生产建议加 WAF / 反向代理。

### 1.2 安装 Docker

```bash
sudo apt-get update
sudo apt-get install -y ca-certificates curl git
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker "$USER"
# 重新登录后生效
docker --version
```

### 1.3 上传代码

任选一种：

```bash
# Git
git clone <你的仓库地址> cognitive-scaffold
cd cognitive-scaffold
```

或本地打包后 `scp`：

```bash
scp -r ./ICT01 user@<ECS公网IP>:/home/user/cognitive-scaffold
```

### 1.4 构建与启动

```bash
cd cognitive-scaffold
docker build -t cognitive-scaffold:1.0.0 .

docker run -d \
  --name cognitive-scaffold \
  --restart unless-stopped \
  -p 3000:3000 \
  -e ALLOW_PRIVATE_ENDPOINTS=0 \
  -e RATE_LIMIT_PER_5MIN=120 \
  cognitive-scaffold:1.0.0
```

或者用 compose：

```bash
docker compose up -d --build
```

### 1.5 验证

```bash
curl -s http://127.0.0.1:3000/api/health
```

浏览器打开 `http://<ECS公网IP>:3000`，右上角“未接模型 → 设置”，填入你自己的模型接口。

### 1.6 更新与日志

```bash
docker logs -f cognitive-scaffold
docker compose up -d --build   # 更新
docker compose down            # 停止
```

---

## 2. 方案 B：华为云 `auto-deploy` Skill

`auto-deploy` 是“自然语言 → 单台 ECS Web 应用”的部署 Skill，支持 Node.js / Dockerfile 等项目。参考教程：

> **本次交付实跑（2026-12-15）**：在 cn-north-4 使用 auto-deploy Skill 创建 ECS `s6.large.2`（2 vCPU / 4 GiB，40 GB SSD，200 Mbps EIP、Ubuntu 22.04），以 Docker Compose（Node 22 容器，端口 3000）部署本仓库，在线地址 <http://120.46.86.251:3000/>，`/api/health` 健康检查通过。RDS/Redis 复用既有实例，通过 VPC 对等连接接入；实跑记录见 `04-方案图表与报告截图/auto-deploy-skill-run.md`。

- <https://gitcode.com/weixin_43883336/auto-deploy/blob/main/auto-deploy-case-study.md>
- Skill 仓库：<https://gitcode.com/weixin_43883336/auto-deploy>

### 2.1 前置

- 华为云账号已实名，目标区域有 ECS / EIP / VPC / 安全组 / KPS 配额；
- 已创建访问密钥（AK/SK），只配置在部署环境变量里：
  - `HW_ACCESS_KEY` / `HW_SECRET_KEY`
  - 或 `HUAWEICLOUD_ACCESS_KEY` / `HUAWEICLOUD_SECRET_KEY`
- 安装 Python 3.10+、Bash、Terraform 1.8+、Git、SSH/SCP。

### 2.2 安装 Skill

在码道 / 支持的智能体里输入：

```text
帮我安装 auto-deploy skill，Skill 地址是：https://gitcode.com/weixin_43883336/auto-deploy
```

### 2.3 部署指令

把应用目录切到本仓库根目录，然后：

```text
使用 auto-deploy skill，把当前 Web 应用部署到华为云 ECS。
应用名 cognitive-scaffold，区域 cn-north-4。
这是 Next.js 15 项目，仓库里有 Dockerfile，优先用 Docker 构建与启动，容器端口 3000。
应用需要环境变量 ALLOW_PRIVATE_ENDPOINTS=0、RATE_LIMIT_PER_5MIN=120、PORT=3000。
请通过安全环境变量注入，不要把变量值写进报告。
健康检查路径 /api/health。
部署完成后输出公网访问地址和部署报告。
```

备注：

- 不要让它把 AK/SK、模型 Key 写进仓库或报告；
- 如果 Skill 选择“Node 运行时 + 直接启动”，等价命令是：
  ```bash
  npm ci
  npm run build
  PORT=3000 npm start
  ```
- 如果它选择 Dockerfile，直接使用仓库里的多阶段构建；
- 规格建议 `small`（2 vCPU / 4 GB）起步；演示够用。

### 2.4 清理

演示结束后及时销毁，避免持续计费：

```text
使用 auto-deploy skill 清理本次部署创建的华为云资源。
请根据 .auto-deploy 目录中的 Terraform 状态执行销毁，并确认 ECS、EIP、安全组等资源已删除。
```

或：

```bash
python scripts/destroy.py --workdir <APP_REPO_PATH>/.auto-deploy/terraform --auto-approve
```

---

## 3. 环境变量

| 变量 | 默认 | 说明 |
|---|---|---|
| `PORT` | `3000` | 监听端口 |
| `HOSTNAME` | `0.0.0.0` | 容器内监听地址（Dockerfile 已设） |
| `ALLOW_PRIVATE_ENDPOINTS` | `0` | 是否允许访问 localhost/内网模型；生产保持 0 |
| `RATE_LIMIT_PER_5MIN` | `120` | 每 IP 5 分钟模型请求上限 |
| `RDS_HOST` | - | 云同步（可选）：RDS MySQL 8.0 内网地址 |
| `RDS_PORT` | `3306` | 云同步（可选）：RDS 端口 |
| `RDS_USER` | - | 云同步（可选）：RDS 用户，如 `cs_sync`，需对目标库有建表/读写权限 |
| `RDS_PASSWORD` | - | 云同步（可选）：RDS 密码，只放服务器环境变量 |
| `RDS_DATABASE` | - | 云同步（可选）：RDS 数据库，如 `cognitive` |
| `REDIS_HOST` | - | 云同步（可选）：DCS Redis 6.0 内网地址 |
| `REDIS_PORT` | `6379` | 云同步（可选）：Redis 端口 |
| `REDIS_PASSWORD` | - | 云同步（可选）：Redis 密码；实例未开认证可不填 |
| `REDIS_USERNAME` | - | 云同步（可选）：Redis ACL 用户名 |

**不需要**在服务端配置模型 API Key：Key 由使用者在浏览器里填，随请求转发。

云同步是可选功能：`RDS_HOST`、`RDS_USER`、`RDS_PASSWORD`、`RDS_DATABASE`、`REDIS_HOST` 缺任意一个时自动关闭，`/api/cloud-sync` 返回 503。

---

## 4. 云同步（RDS + Redis，可选）

配置后，用户可以在 **设置 → 数据 → 华为云同步（RDS + Redis）** 里自选一个 6–32 位同步口令，把判断/记忆备份上传到 RDS，之后凭同一口令取回。不配置时功能自动关闭：设置页提示“云同步未启用”，接口返回 503。

- **环境变量**：`RDS_HOST`、`RDS_PORT`（默认 `3306`）、`RDS_USER`、`RDS_PASSWORD`、`RDS_DATABASE`、`REDIS_HOST`、`REDIS_PORT`（默认 `6379`）、`REDIS_PASSWORD`、`REDIS_USERNAME`。必填项与说明见第 3 节。真实地址与密码只通过服务器环境变量（systemd / `docker run -e` / compose `env_file`）注入，不要写进仓库、镜像、`docker-compose.yml` 或部署报告。
- **数据表**：首次上传时自动执行（幂等），无需手动迁移：

  ```sql
  CREATE TABLE IF NOT EXISTS cloud_snapshots (
    code VARCHAR(64) PRIMARY KEY,
    payload LONGTEXT NOT NULL,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
  ```

  RDS 用户（如 `cs_sync`）需要有 `CREATE` 权限；若没有，请由 DBA 先在 `cognitive` 库执行上面的 SQL（应用检测到无建表权限时会退化为检查表是否已存在），并确保该用户对 `cloud_snapshots` 有 `SELECT / INSERT / UPDATE` 权限。
- **绝不包含 API Key**：云同步固定使用 `exportBackup(false)`，即使本地勾选了“包含 API Key”，上传到云端的也只有判断/记忆/接口配置（Key 字段为空）。同步口令由用户自己保管，同一口令再次上传会覆盖旧备份，忘记口令无法找回。
- **行为与限制**：单份备份上限 2 MiB；Redis 只做 300 秒缓存和按 IP 限流（`RATE_LIMIT_PER_5MIN`，默认 5 分钟 120 次）；Redis 不可用时自动退回进程内限流，不影响 RDS 读写。RDS 与 Redis 使用内网地址，安全组只放行 ECS，不要对公网开放 `3306/6379`。
- **部署提醒**：新增环境变量后要重启服务（`systemctl restart cognitive-scaffold` 或重建容器）才生效；上线后在设置页做一次“上传 → 清空本地数据 → 用口令恢复”的验证；未配置时确认 `/api/cloud-sync` 返回 503 且页面提示“云同步未启用”。演示结束及时销毁或停止 RDS/Redis，避免持续计费。

---

## 5. 反向代理（可选）

如果要绑域名 / HTTPS，在 ECS 上装 Nginx：

```nginx
server {
  listen 80;
  server_name your.domain.com;

  location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_buffering off;          # SSE 必须关缓冲
    proxy_read_timeout 120s;
  }
}
```

SSE 卡住/一次性吐出，通常是 Nginx `proxy_buffering on` 或云厂商 LB 缓冲导致。

---

## 6. 验收清单

- [ ] `GET /api/health` 返回 `ok: true`
- [ ] 首页能打开，顶部显示“未接模型”
- [ ] 设置里能新增接口、测试连接成功
- [ ] 问一个带日期的问题，右侧出现“系统已算好”
- [ ] 四阶段进度能走完，出现“第 1 版”
- [ ] 补一条会改变结论的新信息后，不点按钮也自动变成“第 2 版”
- [ ] 记忆页出现“当前处境 / 领域倾向”，并且能看到倾向的证据
- [ ] 账本里能复盘、能看到待验证假设
- [ ] 刷新页面后数据还在（同一浏览器）
- [ ] 导出备份默认不含 Key
- [ ] （可选）配置 RDS/Redis 后，设置页能上传并用同一口令恢复；云端备份不含 API Key；未配置时提示“云同步未启用”

---

## 7. 常见问题

**Q：打开页面一直转圈？**  
A：看容器日志；确认 `PORT=3000`、安全组放行 3000、`docker ps` 状态。

**Q：模型 401 / 403？**  
A：Key、模型名、Base URL 三者要对应；有些供应商的 Base URL 要带 `/v1`，系统会自动补 `/chat/completions`。

**Q：连接本地 Ollama 失败？**  
A：生产默认禁止内网地址；设置 `ALLOW_PRIVATE_ENDPOINTS=1`，并确认容器能访问到宿主机（`host.docker.internal` 或宿主机 IP）。

**Q：聊天不是流式？**  
A：检查反向代理是否关闭 buffering；`/api/llm` 已设置 `X-Accel-Buffering: no`，但外层 LB 也可能缓冲。

**Q：数据会丢吗？**  
A：数据在浏览器 localStorage；换浏览器/清缓存会丢。请用“导出备份”。

**Q：AK/SK 要不要放服务器？**  
A：不需要。AK/SK 只给部署工具用；应用运行只需要模型 Key，而模型 Key 由使用者在浏览器里填。

**Q：设置里提示“云同步未启用”？**

A：服务端缺少 RDS/Redis 环境变量，或改完环境变量没重启服务。按第 4 节补齐 `RDS_HOST`、`RDS_USER`、`RDS_PASSWORD`、`RDS_DATABASE`、`REDIS_HOST` 后重启；不需要云同步时可以忽略。

---

## 8. 安全清单

- [ ] 安全组 22 只对自己的 IP 开放；
- [ ] 不在仓库、镜像、compose、日志里出现 AK/SK 或模型 Key；
- [ ] RDS 密码、Redis 密码只放服务器环境变量，不出现在仓库、镜像、compose、日志或部署报告里；
- [ ] `ALLOW_PRIVATE_ENDPOINTS=0`；
- [ ] RDS `3306`、Redis `6379` 只允许 ECS 内网访问，不对公网开放；
- [ ] 演示结束销毁 ECS/EIP，或至少停止实例；
- [ ] 公网多租户场景加出口代理 / allowlist / WAF，当前 SSRF 防护只覆盖常见内网段。
