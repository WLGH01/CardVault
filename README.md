# CardVault — 角色卡中央仓库与双端同步管理系统

自托管角色卡中央仓库，面向 **Unraid (Docker)** 单容器轻量部署，支持 SillyTavern（酒馆）与 RP-Hub 双端同步管理。

## 项目状态：Phase 1–4 全部完成

已完成功能：
- **Phase 1（基础架构与核心仓库）**
  - FastAPI + SQLite WAL + SQLAlchemy 2.0 + Alembic 全阶段数据表建模。
  - 无损 PNG V2/V3 (`chara`/`ccv3`) & JSON 解析重嵌入、酒馆内嵌标签自动提取、仓库组合筛选、回收站与预设仓储。
- **Phase 2（创作、娱乐与安全迁移）**
  - **深度编辑器 (`/editor/:cardId`)**：概览/基础设定（含头像更换、备用开场白排序）、内嵌世界书、正则脚本（含实时预览测试台）、直接保存或创建新版本快照。
  - **版本历史快照**：时间线预览、手动创建快照、一键回退（回退前自动创建保护性快照）。
  - **随机抽卡 (`/gacha`)**：分池/标签/评分筛选、Framer Motion 洗牌 + 3D 翻牌揭示及快捷推送双端。
  - **全量单文件备份恢复 (`/settings`)**：导出 `.cvbak`、SHA-256 校验预览与自动保护快照前置的全量恢复。
- **Phase 3（双端同步与调度中心）**
  - **三栏拖拽调度界面 (`/sync`)**：基于 `@dnd-kit/core` 实现仓库卡池向 SillyTavern 与 RP-Hub 已部署区的拖拽部署、批量加入与批量安全移除（默认保留仓库本体，可选同时移入回收站）。
  - **SillyTavern 配套插件 ([st-extension](st-extension/README.md))**：上报本地角色卡与标签、轮询执行部署/删除/拉取队列、一键推送本地未入库卡片。
  - **RP-Hub 接口契约与适配器 ([rphub-integration](rphub-integration/README.md))**：标准化 `/api/sync/list`、`/api/sync/import`、`/api/sync/delete` 规范与即插即用 Node.js 适配器。
- **Phase 4（AI 辅助改卡引擎）**
  - **AI 接口与全局提示词配置 (`/settings`)**：支持标准 OpenAI 兼容 API（含模型列表拉取/测试）与 Google Antigravity ACP（Bridge / 本机 `agy` stdio），提供独立的全局提示词模板管理区。
  - **编辑器内 AI 协同与 Diff 确认 (`/editor/:cardId`)**：按设定/世界书/正则范围唤起 AI 助手，自动注入全局提示词，展示字段级 Unified Diff 对比视图，确认应用前自动创建「AI 修改前自动快照」。
- **容器化部署 (Unraid Ready)**
  - 多阶段 `Dockerfile`、`docker-compose.yml`、兼容 `PUID=99`/`PGID=100` 的 `docker/entrypoint.sh`，所有持久化数据统一落盘 `/app/data`。

## 本地开发启动

### 1. 后端
```powershell
cd backend
.\.venv\Scripts\python.exe -m uvicorn app.main:app --reload --port 8000
```

### 2. 前端
```powershell
cd frontend
npm run dev
```
访问 `http://localhost:5173`（`/api` 自动代理至 `127.0.0.1:8000`）。

## 运行测试
```powershell
cd backend
.\.venv\Scripts\python.exe -m pytest tests -v
```

## Docker / Unraid 部署

### 方式一：直接拉取 GitHub Container Registry 预构建镜像（推荐）
每次推送 `main` 分支都会通过 [GitHub Actions](.github/workflows/docker-publish.yml) 自动构建多架构镜像（`linux/amd64` + `linux/arm64`）并发布到 GHCR：

```bash
docker pull ghcr.io/wlgh01/cardvault:latest
docker run -d --name cardvault -p 8000:8000 \
  -e PUID=99 -e PGID=100 -e TZ=Asia/Shanghai \
  -v /mnt/user/appdata/cardvault:/app/data \
  ghcr.io/wlgh01/cardvault:latest
```

> **注意**：首次发布后 GHCR 包默认可能是 `Private`，若需要 Unraid 匿名直接拉取，请前往 GitHub 个人主页 -> **Packages -> cardvault -> Package settings -> Change visibility -> Public**。

### 方式二：本地源码构建（Compose）
```bash
docker compose up -d --build
```
Unraid 建议将容器内 `/app/data` 映射至 `/mnt/user/appdata/cardvault`，默认端口 `8000`。


## 自动同步与导入去重

- 在同步中心配置 RP-Hub 地址和同步密钥。两端更新后，后端通过 /api/sync/events 接收新卡通知，同批 ID 合并拉取。连接建立、断线重连和每 15 分钟进行全量核对，超过 100 张的大批次也走全量。旧版 RP-Hub 仍可定时和手动同步。CARDVAULT_RPHUB_POLL_SECONDS 可设置补漏间隔，最短 60 秒，0 关闭 RP-Hub 自动同步。反向代理需支持 SSE 并关闭缓冲。无需配置反向回调地址。
- 更新 [酒馆插件](st-extension/README.md) 至 0.5.0，开启新增角色自动同步。酒馆页面打开时，创建和导入事件会触发同步。默认每 60 秒检查部署指令和遗漏变动，每 15 分钟核对一次上报列表。首次更新会把旧版默认 5 秒改为 60 秒。
- Unraid 可选只读监听。将**单个酒馆用户**的 characters 目录以只读方式挂载到 CardVault 的 /st-characters，并设置 CARDVAULT_ST_CHARACTERS_DIR=/st-characters。参见 docker-compose.yml 中的注释示例。启动会补导入未映射 PNG，之后监听新增文件，酒馆网页关闭也有效。挂载前请确认路径、读取权限和目标用户，避免将整个酒馆数据目录共享给仓库。此方式只负责入库，部署、删除指令及酒馆独立标签仍依赖插件。
- 已打开的仓库页面通过 /api/cards/events 接收入库通知。页面重新可见时及每 5 分钟核对一次本地更新时间。
- 手动导入按原文件或标准化卡片内容去重。同步还会核对远端标识和正文，改名后正文相同的卡可能匹配已有卡。
- 酒馆和 RP-Hub 同步同一张卡时，仓库自动标为“双端通用”。跨端匹配会核对同名卡的开场白、角色设定和世界书条目，兼容两端导出格式差异。全量同步也会处理已有的单端重复记录，优先保留酒馆版，合并标签、较高评分和部署关联，另一版移入仓库回收站。两端原卡不受影响。恢复副本后，若仍符合条件，下次全量同步会再次合并。
