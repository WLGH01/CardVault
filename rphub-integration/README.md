# RP-Hub 对接说明 (`rphub-integration`)

本目录包含 RP-Hub 与 CardVault 双向同步的接口契约及零依赖 Node.js 适配器：
- [API_SPEC.md](API_SPEC.md)：标准 RESTful 接口规范（`/api/sync/list`、`/api/sync/import`、`/api/sync/delete`）。
- [rphub-cardvault-adapter.js](rphub-cardvault-adapter.js)：适配 RP-Hub `dataRepo` 的即插即用 ES6 路由处理器。

## 在 RP-Hub 服务端挂载步骤

1. 将 `rphub-cardvault-adapter.js` 复制到 RP-Hub 仓库（例如 `server/routes/cardvault-sync.js`）。
2. 在 RP-Hub 的请求入口（如 `server/index.js`）中初始化并在身份鉴权中间件前挂载（因为该适配器自带 `X-API-Key` 恒定时间校验）：
   ```js
   import { createCardVaultSyncHandler } from './routes/cardvault-sync.js';

   const handleCardVaultSync = createCardVaultSyncHandler({
     dataRepo,
     eventBus,
     syncApiKey: process.env.CARDVAULT_SYNC_KEY || '',
     defaultUserId: process.env.CARDVAULT_USER_ID || 1,
   });

   // 在路由分发顶部优先匹配 /api/sync/*
   if (url.pathname.startsWith('/api/sync/')) {
     const handled = await handleCardVaultSync(req, res, url.pathname);
     if (handled) return;
   }
   ```
3. 为 RP-Hub 配置环境变量 `CARDVAULT_SYNC_KEY=<任意强随机密钥>` 与 `CARDVAULT_USER_ID`。
4. 打开 CardVault Web UI 的 **双端同步中心 -> RP-Hub 已部署区 -> 配置**，填入 RP-Hub 服务地址与同一个 `CARDVAULT_SYNC_KEY`，点击 **测试连接** 即可开始双向拖拽调度。
