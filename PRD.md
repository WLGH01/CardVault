# CardVault — 角色卡中央仓库与双端同步管理系统 PRD

> **文档用途**：本 PRD 面向 AI 开发代理（Antigravity）及工程团队，定义了系统的架构、技术选型、功能规格、数据模型与分阶段交付标准。
> **默认项目名**：`CardVault`（可在初始化时按需替换为 `TavernDock` / `LoreArk` 等）

---

## 1. 项目背景与目标

构建一套部署在 **Unraid (Docker)** 上的自托管角色卡中央管理系统，实现以下核心目标：
1. **统一仓储**：集中管理角色卡（含 PNG V2/V3 与 JSON）、预设（Presets）、版本历史快照与回收站。
2. **双端调度**：通过编写 **SillyTavern（酒馆）插件** 与 **RP-Hub 接口适配**，实现仓库与双端的双向同步、拖拽分发及批量增删。
3. **深度创作与娱乐**：内置角色卡全要素编辑器（概览/设定/世界书/正则）、AI 辅助改卡（支持标准 AI API 与 Google ACP）以及三选一翻牌抽卡功能。
4. **安全迁移**：支持将全量数据一键导出为单一归档文件（`.cvbak`），并支持从该文件完整恢复。

---

## 2. 技术栈选型

为保证在 Unraid 上**单容器轻量部署、零外部数据库依赖、易于持久化备份**，采用以下技术栈：

* **后端服务**：Python 3.11+ / **FastAPI** / Uvicorn
  * 数据库：**SQLite**（WAL 模式）+ SQLAlchemy 2.0 + Alembic（数据文件直接落盘持久化目录）
  * 图像处理与元数据：Pillow + 自定义 PNG `tEXt`/`iTXt` 块解析器（严格兼容 SillyTavern Character Card V2 / V3 规范，保留原图与 `chara`/`ccv3` 字段）
* **前端应用**：React 18 + TypeScript + Vite + Tailwind CSS
  * 动画库：**Framer Motion**（用于三选一洗牌、3D 翻牌动画与过渡动效）
  * 拖拽库：**@dnd-kit/core**（用于双端调度中心拖拽卡片至酒馆 / RP-Hub）
  * UI 组件与图标：shadcn/ui + Lucide React + Recharts（数据看板图表）
* **容器化部署**：单镜像 Multi-stage Dockerfile（前端构建为静态资源，由 FastAPI 直接托管，单端口对外提供服务，适配 Unraid 模板）
* **酒馆扩展**：原生 JavaScript (ES6) + CSS + `manifest.json`（符合 SillyTavern 第三方扩展规范）
* **RP-Hub 适配**：标准 RESTful API + Webhook/轮询同步规范（提供标准接口契约与适配器示例代码）

---

## 3. 建议目录结构 (Monorepo)

```text
cardvault/
├── backend/
│   ├── app/
│   │   ├── api/                 # 路由层 (cards, versions, gacha, sync, presets, ai, backup, dashboard)
│   │   ├── core/                # 配置、鉴权(API Key)、日志、路径管理
│   │   ├── db/                  # SQLite 连接、SQLAlchemy 模型、Alembic 迁移
│   │   ├── services/            # 业务逻辑 (PNG解析、版本快照、双端同步、AI/ACP客户端、单文件打包)
│   │   └── main.py              # FastAPI 入口 & 静态资源托管
│   └── requirements.txt
├── frontend/
│   ├── src/
│   │   ├── api/                 # Axios/Fetch 封装
│   │   ├── components/          # 通用组件、卡片组件、3D翻牌组件、拖拽面板
│   │   ├── pages/               # Dashboard / Vault / Gacha / Editor / SyncCenter / Presets / Trash / Settings
│   │   └── App.tsx
│   └── package.json
├── st-extension/                # SillyTavern 配套插件目录
│   ├── manifest.json
│   ├── index.js                 # 与 CardVault 通信、上报本地卡列表与标签、执行导入/删除
│   └── style.css
├── rphub-integration/           # RP-Hub 对接规范与适配代码片段
│   └── API_SPEC.md
├── Dockerfile                   # 多阶段构建（Node构建前端 + Python运行后端）
├── docker-compose.yml           # 适配 Unraid 的标准编排文件
└── PRD.md
```

---

## 4. 核心功能需求规格

### 4.1 数据看板（Dashboard）
* **核心指标卡片**：角色卡总数、仅酒馆/仅 RP-Hub/双端通用数量、当前已部署至酒馆数量、当前已部署至 RP-Hub 数量、预设总数、回收站数量、存储占用大小。
* **状态监控**：实时检测并展示 SillyTavern 插件与 RP-Hub 的在线状态及最后同步时间。
* **可视化图表**：评分分布柱状图、Top 10 高频标签统计、近期新增/修改记录。

### 4.2 角色卡仓库（Vault）
* **导入与解析**：支持单张/批量上传 PNG（V2/V3）与 JSON 角色卡；**自动读取并解析酒馆角色卡内嵌的标签（Tags）**并写入仓库标签系统。
* **平台支持标记**：每张卡支持标记 `platform_support`：`sillytavern`（仅酒馆）、`rphub`（仅 RP-Hub）、`both`（双端通用）。
* **评分、标签与检索**：
  * 支持 1-5 星（支持半星或 0-10 分）评分。
  * 支持自定义标签的增删改查。
  * 支持组合筛选（平台支持、已部署状态、标签交/并集、评分区间）、多维排序（评分、创建时间、更新时间、名称）及全文模糊搜索（名称、描述、标签）。
* **版本历史与快照（Version History）**：
  * 支持随时为当前角色卡创建命名快照（包含完整 JSON 数据、世界书、正则及封面引用）。
  * 支持查看版本时间线列表，支持**一键回退（Restore）**至任意历史版本（回退前自动将当前状态保存为防误操作快照）。
* **回收站（Recycle Bin）**：
  * 在仓库中删除角色卡默认执行软删除（`is_deleted = true`, `deleted_at`）。
  * 回收站页面支持单选/批量**恢复至仓库**，或**永久彻底删除**（同时清理磁盘冗余文件）。

### 4.3 随机抽卡系统（Gacha）
* **分池筛选**：支持选择抽卡池范围——`仅酒馆卡池`、`仅 RP-Hub 卡池`、`全部卡池`，并允许叠加标签或最低评分过滤。
* **三选一翻牌交互**：
  1. 点击“抽卡”后，后端从符合条件的卡池中随机抽取 3 张不重复卡片（不足 3 张时提示或按实际数量展示）。
  2. 前端播放洗牌/发牌动画，呈现 3 张卡背。
  3. 用户点击其中任意一张，触发 **3D 翻牌动画** 揭示角色卡详情（其余两张可选择保持隐藏或随后翻开预览）。
  4. 翻开后提供快捷操作按钮：查看详情、进入编辑、一键推送至酒馆 / RP-Hub。

### 4.4 深度编辑器（Card Editor）
* **分页式可视化编辑**：
  * **概览与基础设定**：名称、头像更换、描述（Description）、性格（Personality）、场景（Scenario）、开场白（First Message）、备用开场白（Alternate Greetings）、作者备注等。
  * **内嵌世界书（Lorebook / Character Book）**：支持条目的增删改、排序、关键词（Keys/Secondary Keys）、触发策略、内容编辑与启用开关。
  * **正则脚本（Regex）**：支持角色卡绑定正则规则的增删改、匹配正则、替换文本、作用范围与启用开关。
* **版本联动**：保存时提供两个选项——`直接保存` 或 `保存并创建新版本快照`（可填写版本备注）。

### 4.5 双端同步与调度中心（Sync Center）
* **三栏/双端可视化视图**：左侧/上方为仓库卡池，右侧/下方分别为 `SillyTavern 已部署区` 与 `RP-Hub 已部署区`。
* **快捷调度操作**：
  * **拖拽部署**：支持将卡片直接拖拽到酒馆区或 RP-Hub 区，触发同步写入。
  * **批量加入**：支持在仓库多选卡片，一键批量推送到酒馆或 RP-Hub。
  * **批量删除**：支持在酒馆区或 RP-Hub 区多选卡片，一键从对应客户端移除（**明确提示并保证**：从客户端移除默认不影响仓库本体，除非用户显式勾选“同时移入仓库回收站”）。
* **双端接入实现**：
  * **SillyTavern 插件 (`st-extension`)**：在酒馆扩展设置中填入 CardVault 地址与 API Key；提供接口供仓库拉取酒馆现有卡片与标签、接收仓库推送的 PNG/JSON 并导入酒馆、响应仓库的删除指令。
  * **RP-Hub 适配 (`rphub-integration`)**：提供标准化 REST API 契约（`/api/sync/list`, `/api/sync/import`, `/api/sync/delete`）及改造指引，使 RP-Hub 可双向接入 CardVault。

### 4.6 预设仓储（Preset Vault）
* 支持酒馆与 RP-Hub 常用对话预设（JSON）的**批量导入**、分类标记（酒馆预设 / RP-Hub 预设）、标签管理、JSON 预览/编辑、导出下载与删除。

### 4.7 AI 辅助改卡引擎
* **AI 接口设置**：
  * 支持配置标准 **OpenAI 兼容 API**（Base URL、API Key、Model 列表拉取/手填）。
  * 支持配置 **Google ACP** 接入通道（预留标准配置表单与适配器封装）。
  * **全局提示词（Global System Prompts）**：在 AI 接口设置页提供独立的全局提示词管理区（支持维护“全部提示词”模板，如默认改卡规则、世界书扩写规则、正则生成规则等），所有 AI 改卡请求默认注入所选全局提示词。
* **编辑器内 AI 协同**：
  * 在角色设定、世界书、正则编辑界面唤起 AI 助手，输入修改指令。
  * 返回修改结果前展示 **Diff 对比视图**，用户确认应用后自动先创建一个“AI 修改前快照”再写入新内容。

### 4.8 全量单文件导出与恢复（Backup）
* **导出格式**：一键打包为单一归档文件（如 `cardvault_backup_YYYYMMDD_HHMMSS.cvbak`，底层为标准 ZIP 结构，包含 `manifest.json`、SQLite 一致性快照、`cards/` 原始图片与数据、`presets/` 预设文件）。
* **全量恢复**：支持上传 `.cvbak` 文件进行校验并执行一键全量恢复（恢复前自动备份当前数据以防覆盖事故）。

---

## 5. 核心数据模型概览（SQLite）

* `cards`：`id (UUID)`, `name`, `avatar_path`, `card_data (JSON)`, `platform_support (st/rphub/both)`, `rating (Float)`, `is_deleted (Bool)`, `deleted_at`, `created_at`, `updated_at`
* `card_versions`：`id`, `card_id (FK)`, `version_number`, `note`, `snapshot_data (JSON)`, `avatar_path`, `created_at`
* `tags` & `card_tags`：多对多关联，记录标签来源（`source: st_import | manual`）
* `presets`：`id`, `name`, `platform`, `category`, `content (JSON)`, `tags`, `created_at`
* `sync_targets`：`id`, `type (sillytavern | rphub)`, `name`, `endpoint_url`, `api_key`, `last_sync_at`, `status`
* `sync_mappings`：`id`, `card_id (FK)`, `target_id (FK)`, `remote_id`, `synced_version_id`, `synced_at`
* `ai_configs`：`id`, `provider (openai_compat | google_acp)`, `base_url`, `api_key`, `model`, `global_prompts (JSON)`, `is_default`

---

## 6. 工程约束与 Unraid 部署规范

1. **Unraid 持久化要求**：所有可变数据（SQLite 数据库、角色卡 PNG、版本快照、预设、临时导出文件）**必须**统一存储在容器内的 `/app/data` 目录下，方便 Unraid 映射至 `/mnt/user/appdata/cardvault`。
2. **权限兼容**：Docker 镜像需考虑 Unraid 的 `PUID=99` / `PGID=100` 权限习惯，确保挂载目录读写正常。
3. **PNG 元数据无损原则**：修改角色卡并重新导出/推送给酒馆时，必须将最新 JSON 正确编码回 PNG 的 `chara` (V2) / `ccv3` (V3) 块中，不得破坏原图画质。
4. **安全与防误操作**：
   * 仓库与酒馆插件 / RP-Hub 之间通信需通过 Header `X-API-Key` 鉴权。
   * 任何破坏性操作（批量从客户端删除、版本回退、AI 覆盖、备份恢复）均需二次确认或自动快照兜底。

---

## 7. 给反重力（Antigravity）的分阶段执行清单

请严格按以下 **4 个阶段** 依次开发与自测，每完成一个阶段后向用户汇报验收结果，再进入下一阶段：

* **Phase 1：基础架构与核心仓库**
  * 初始化前后端项目、SQLite 模型、Dockerfile 与 `docker-compose.yml`。
  * 实现角色卡导入（含 PNG V2/V3 解析与酒馆标签自动提取）、仓库列表（搜索/筛选/排序/评分/标签）、数据看板、回收站与预设批量导入仓储。
* **Phase 2：深度编辑器、版本快照、抽卡与单文件备份**
  * 实现概览/设定、世界书、正则编辑器，打通版本历史快照创建与一键回退。
  * 实现分池随机抽卡与 Framer Motion 三选一 3D 翻牌动画。
  * 实现全量单文件 `.cvbak` 导出与恢复功能。
* **Phase 3：双端同步中心（SillyTavern 插件 + RP-Hub 适配）**
  * 实现仓库侧同步调度 API 与前端拖拽/批量增删界面（`@dnd-kit`）。
  * 编写完整的 `st-extension` 酒馆插件代码与安装说明。
  * 输出 `rphub-integration` 接口契约与适配代码模块。
* **Phase 4：AI 辅助改卡引擎**
  * 实现 AI 设置页（OpenAI 兼容 API + Google ACP 配置 + 全局提示词管理）。
  * 在编辑器内集成 AI 改卡对话/指令面板、Diff 对比确认与修改前自动快照。