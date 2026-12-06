# RP-Hub ↔ CardVault 双向同步接口契约 (`API_SPEC.md`)

所有同步接口均通过请求头 **`X-API-Key`** 进行服务端对端鉴权（使用恒定时间比对）。

---

## 一、RP-Hub 侧需暴露的标准同步端点

CardVault 主动向已配置的 `RP-Hub` 地址（`endpoint_url`）发起以下 HTTP 请求：

### 1. 获取 RP-Hub 角色卡列表：`GET /api/sync/list`
**Headers**: `X-API-Key: <RPHUB_SYNC_API_KEY>`

**Response `200 OK`**:
```json
{
  "ok": true,
  "cards": [
    {
      "remote_id": "char-uuid-123",
      "card_id": "optional-cardvault-uuid",
      "name": "Aria",
      "tags": ["Fantasy", "Mage"],
      "card_data": {
        "spec": "chara_card_v2",
        "spec_version": "2.0",
        "data": {
          "name": "Aria",
          "description": "...",
          "personality": "...",
          "scenario": "...",
          "first_mes": "...",
          "mes_example": "...",
          "tags": ["Fantasy", "Mage"]
        }
      },
      "updated_at": "2026-12-06T12:00:00Z"
    }
  ]
}
```

### 2. 从 CardVault 推送/导入角色卡：`POST /api/sync/import`
**Headers**: `X-API-Key: <RPHUB_SYNC_API_KEY>`, `Content-Type: application/json`

**Request Body**:
```json
{
  "card_id": "cardvault-uuid",
  "name": "Aria",
  "filename": "Aria.png",
  "tags": ["Fantasy", "Mage"],
  "card_data": { "spec": "chara_card_v2", "data": { ... } },
  "png_base64": "<base64 encoded lossless PNG bytes>"
}
```

**Response `200 OK`**:
```json
{
  "ok": true,
  "remote_id": "char-uuid-in-rphub",
  "name": "Aria"
}
```

### 3. 从 RP-Hub 移除角色卡：`POST /api/sync/delete`
**Headers**: `X-API-Key: <RPHUB_SYNC_API_KEY>`, `Content-Type: application/json`

**Request Body**:
```json
{
  "remote_ids": ["char-uuid-in-rphub"],
  "card_ids": ["cardvault-uuid"]
}
```

**Response `200 OK`**:
```json
{
  "ok": true,
  "deleted_count": 1
}
```

---

## 二、CardVault 侧暴露的外部接入端点（供插件或 RP-Hub 主动回调）

所有 `/api/sync/external/*` 端点均校验 Header `X-API-Key: <CARDVAULT_API_KEY>`：

- `GET /api/sync/external/ping?target=sillytavern|rphub` — 心跳上报，刷新目标在线状态与最后同步时间。
- `POST /api/sync/external/report` — 上报客户端已有卡片与标签，自动绑定映射并回写标签。
- `POST /api/sync/external/push-card` (`multipart/form-data`) — 主动推送新 PNG/JSON 角色卡入库。
- `GET /api/sync/external/commands?target=sillytavern|rphub` — 拉取待执行的 `deploy` / `remove` / `pull_all` 队列指令。
- `POST /api/sync/external/commands/{command_id}/ack` — 回执指令执行状态 (`completed` | `failed`) 与 `remote_id`。
- `GET /api/sync/external/cards/{card_id}/download?format=png|json` — 下载最新无损 PNG 或 JSON 数据。
