/**
 * RP-Hub ↔ CardVault Standard REST Sync Adapter (Zero-Dependency ES6 Module)
 *
 * Exposes:
 *   GET  /api/sync/list
 *   POST /api/sync/import
 *   POST /api/sync/delete
 *
 * Mount inside RP-Hub's Node HTTP router with `X-API-Key` authentication.
 */

import crypto from "node:crypto";

function timingSafeMatch(actual, expected) {
  const a = Buffer.from(String(actual || ""), "utf8");
  const b = Buffer.from(String(expected || ""), "utf8");
  if (!expected || a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function readJson(req, maxBytes = 32 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(Object.assign(new Error("Payload too large"), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        const text = Buffer.concat(chunks).toString("utf8");
        resolve(text ? JSON.parse(text) : {});
      } catch (err) {
        reject(Object.assign(new Error(`Invalid JSON: ${err.message}`), { statusCode: 400 }));
      }
    });
    req.on("error", reject);
  });
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
  });
  res.end(body);
}

function toCardDataV2(charRecord) {
  if (charRecord?.rawData && typeof charRecord.rawData === "object") {
    return charRecord.rawData;
  }
  return {
    spec: "chara_card_v2",
    spec_version: "2.0",
    data: {
      name: String(charRecord?.name || "Untitled"),
      description: String(charRecord?.description || ""),
      personality: String(charRecord?.personality || ""),
      scenario: String(charRecord?.scenario || ""),
      first_mes: String(charRecord?.first_mes || charRecord?.firstMessage || ""),
      mes_example: String(charRecord?.mes_example || ""),
      creator: String(charRecord?.creator || ""),
      tags: Array.isArray(charRecord?.tags) ? charRecord.tags : [],
      alternate_greetings: Array.isArray(charRecord?.alternate_greetings)
        ? charRecord.alternate_greetings
        : [],
      character_book: charRecord?.character_book || undefined,
      extensions: charRecord?.extensions || {},
    },
  };
}

function fromImportPayloadToRpHubCharacter(body) {
  const cardData = body?.card_data && typeof body.card_data === "object" ? body.card_data : {};
  const inner = cardData?.data && typeof cardData.data === "object" ? cardData.data : cardData;
  const tags = Array.isArray(body?.tags)
    ? body.tags
    : Array.isArray(inner?.tags)
      ? inner.tags
      : [];

  return {
    uuid: String(body?.card_id || crypto.randomUUID()),
    cardvault_id: body?.card_id ? String(body.card_id) : undefined,
    name: String(body?.name || inner?.name || "Untitled"),
    description: String(inner?.description || ""),
    personality: String(inner?.personality || ""),
    scenario: String(inner?.scenario || ""),
    first_mes: String(inner?.first_mes || ""),
    mes_example: String(inner?.mes_example || ""),
    creator: String(inner?.creator || ""),
    alternate_greetings: Array.isArray(inner?.alternate_greetings) ? inner.alternate_greetings : [],
    character_book: inner?.character_book || null,
    extensions: inner?.extensions || {},
    tags,
    avatarDataUrl: body?.png_base64 ? `data:image/png;base64,${body.png_base64}` : undefined,
    rawData: cardData,
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Create a Node HTTP route handler for RP-Hub's CardVault sync endpoints.
 *
 * @param {object} opts
 * @param {object} opts.dataRepo - RP-Hub data repository (listCharacters, upsertCharacter, deleteCharacter)
 * @param {object} [opts.eventBus] - Optional RP-Hub SSE event bus
 * @param {string} opts.syncApiKey - Shared secret expected in `X-API-Key`
 * @param {string|number} [opts.defaultUserId] - Target RP-Hub user ID (or pass `X-RPHub-User-Id` header)
 */
export function createCardVaultSyncHandler({
  dataRepo,
  eventBus = null,
  syncApiKey,
  defaultUserId = 1,
}) {
  return async function handleCardVaultSync(req, res, pathname) {
    if (
      pathname !== "/api/sync/list" &&
      pathname !== "/api/sync/import" &&
      pathname !== "/api/sync/delete"
    ) {
      return false;
    }

    const providedKey = req.headers["x-api-key"];
    if (!timingSafeMatch(providedKey, syncApiKey)) {
      sendJson(res, 401, { ok: false, error: "Invalid or missing X-API-Key" });
      return true;
    }

    const userId = req.headers["x-rphub-user-id"] || defaultUserId;

    try {
      if (pathname === "/api/sync/list" && req.method === "GET") {
        const list = (await dataRepo.listCharacters(userId, { summary: false })) || [];
        const cards = list.map((c) => ({
          remote_id: String(c.uuid || c.id || ""),
          card_id: c.cardvault_id ? String(c.cardvault_id) : null,
          name: String(c.name || "Untitled"),
          tags: Array.isArray(c.tags) ? c.tags : [],
          card_data: toCardDataV2(c),
          updated_at: c.updatedAt || null,
        }));
        sendJson(res, 200, { ok: true, cards });
        return true;
      }

      if (pathname === "/api/sync/import" && req.method === "POST") {
        const body = await readJson(req);
        const mapped = fromImportPayloadToRpHubCharacter(body);
        const saved = await dataRepo.upsertCharacter(userId, mapped);
        const remoteId = String(saved?.uuid || mapped.uuid);
        if (eventBus && typeof eventBus.publish === "function") {
          eventBus.publish(userId, { entity: "characters", uuid: remoteId, source: "cardvault" });
        }
        sendJson(res, 200, {
          ok: true,
          remote_id: remoteId,
          name: String(saved?.name || mapped.name),
        });
        return true;
      }

      if (pathname === "/api/sync/delete" && req.method === "POST") {
        const body = await readJson(req);
        const ids = [
          ...(Array.isArray(body?.remote_ids) ? body.remote_ids : []),
          ...(Array.isArray(body?.card_ids) ? body.card_ids : []),
        ].map(String);
        const uniqueIds = Array.from(new Set(ids.filter(Boolean)));
        let deletedCount = 0;
        for (const id of uniqueIds) {
          const ok = await dataRepo.deleteCharacter(userId, id);
          if (ok) deletedCount += 1;
        }
        if (deletedCount > 0 && eventBus && typeof eventBus.publish === "function") {
          eventBus.publish(userId, { entity: "characters", deletedCount, source: "cardvault" });
        }
        sendJson(res, 200, { ok: true, deleted_count: deletedCount });
        return true;
      }

      sendJson(res, 405, { ok: false, error: "Method not allowed" });
      return true;
    } catch (err) {
      sendJson(res, err?.statusCode || 500, {
        ok: false,
        error: err?.message || "Internal sync adapter error",
      });
      return true;
    }
  };
}
