# SillyTavern 配套插件 (`st-extension`)

用于将 SillyTavern（酒馆）双向接入 **CardVault** 中央仓库，支持：
- 上报本地角色卡列表与酒馆标签（Tags）至 CardVault。
- 轮询执行 CardVault 下发的「部署导入」与「客户端移除」指令。
- 将酒馆本地未入库的 PNG 角色卡一键推送回 CardVault。

## 安装方式

### 方式一：通过 SillyTavern UI 安装（推荐）
1. 在 SillyTavern 顶部菜单进入 **扩展 (Extensions)** -> **安装扩展 (Install Extension)**。
2. 填写本仓库地址并指定分支/子目录（或将 `st-extension` 文件夹复制到酒馆扩展目录）。

### 方式二：手动复制到酒馆目录
将本 `st-extension` 文件夹整体复制到 SillyTavern 安装目录下的：
```text
public/scripts/extensions/third-party/cardvault-sync/
```
确保目录内包含 `manifest.json`、`index.js`、`style.css`，刷新酒馆页面即可生效。

## 配置说明
1. 在 CardVault 的 **双端同步中心 -> 接口密钥与接入配置** 中复制 `X-API-Key`。
2. 在 SillyTavern 的 **扩展 -> CardVault 中央仓库同步** 面板中填入：
   - **CardVault 服务地址**：例如 `http://192.168.1.10:8000`
   - **X-API-Key 鉴权密钥**：粘贴刚才复制的密钥
3. 点击 **测试连接**，随后可点击 **上报卡片与标签** 或开启新增角色自动同步。

0.5.0 监听酒馆创建、导入及复制事件，批量操作合并触发。默认每 60 秒检查指令和补漏，可在插件中调整为 10 到 300 秒。网页关闭时插件暂停，Unraid 可另行配置项目 README 所述的只读目录监听。

> **跨域提示**：如果 SillyTavern 与 CardVault 不在同一主机/端口，CardVault 默认已开启 CORS (`*`)；若浏览器开启 HTTPS 而 CardVault 为 HTTP，建议通过同一反向代理提供 HTTPS 访问。
