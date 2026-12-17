// CardVault Sync — SillyTavern Third-Party Extension
// Communicates with CardVault over X-API-Key to report characters/tags,
// pull queued deploy/remove/pull_all commands, and push local PNG cards.

const MODULE_NAME = "cardvault_sync";
const DEFAULT_SETTINGS = Object.freeze({
  serverUrl: "http://127.0.0.1:8000",
  apiKey: "",
  autoPoll: true,
  pollIntervalSec: 60,
});

let pollTimer = null;
let pendingAddition = false;
let isSyncing = false;
let visibilityListenerBound = false;
let readyListenerBound = false;
let stAppReady = false;
let emptyPollCount = 0;
let lastSyncedSignature = null;
let lastReportTime = 0;

async function runWithConcurrency(items, limit, worker) {
  const results = new Array(items.length);
  let cursor = 0;
  const workerCount = Math.min(Math.max(1, limit), items.length);
  async function next() {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await worker(items[idx], idx);
    }
  }
  await Promise.all(Array.from({ length: workerCount }, () => next()));
  return results;
}

function getContext() {
  if (typeof globalThis.SillyTavern !== "undefined" && typeof globalThis.SillyTavern.getContext === "function") {
    return globalThis.SillyTavern.getContext();
  }
  return null;
}

function getSettings() {
  const ctx = getContext();
  if (!ctx) return { ...DEFAULT_SETTINGS };
  ctx.extensionSettings[MODULE_NAME] = ctx.extensionSettings[MODULE_NAME] || {};
  for (const [key, val] of Object.entries(DEFAULT_SETTINGS)) {
    if (ctx.extensionSettings[MODULE_NAME][key] === undefined) {
      ctx.extensionSettings[MODULE_NAME][key] = val;
    }
  }
  const settings = ctx.extensionSettings[MODULE_NAME];
  if (!settings.eventSyncEnabled) {
    if (Number(settings.pollIntervalSec) === 5) settings.pollIntervalSec = 60;
    settings.eventSyncEnabled = true;
    saveSettings();
  }
  return settings;
}

function saveSettings() {
  const ctx = getContext();
  if (ctx && typeof ctx.saveSettingsDebounced === "function") {
    ctx.saveSettingsDebounced();
  }
}

function appendLog(message) {
  const box = document.getElementById("cv_sync_log");
  if (!box) return;
  const ts = new Date().toLocaleTimeString();
  const lines = (box.textContent ? box.textContent.split("\n") : []).slice(-35);
  lines.push(`[${ts}] ${message}`);
  box.textContent = lines.join("\n");
  box.scrollTop = box.scrollHeight;
}

function setStatus(text) {
  const el = document.getElementById("cv_sync_status");
  if (el) el.textContent = text;
}

function vaultBaseUrl() {
  const s = getSettings();
  return String(s.serverUrl || "").trim().replace(/\/+$/, "");
}

async function vaultFetch(path, options = {}) {
  const base = vaultBaseUrl();
  const s = getSettings();
  if (!base) throw new Error("请先填写 CardVault 服务地址");
  if (!s.apiKey) throw new Error("请先填写 CardVault X-API-Key");

  const headers = new Headers(options.headers || {});
  headers.set("X-API-Key", s.apiKey.trim());
  const resp = await fetch(`${base}${path}`, { ...options, headers });
  if (!resp.ok) {
    const errText = await resp.text().catch(() => "");
    throw new Error(`CardVault HTTP ${resp.status}: ${errText.slice(0, 160)}`);
  }
  return resp;
}

function getStHeaders() {
  const ctx = getContext();
  if (ctx && typeof ctx.getRequestHeaders === "function") {
    return ctx.getRequestHeaders();
  }
  return { "Content-Type": "application/json" };
}

function tagIndex(ctx) {
  const tags = Array.isArray(ctx?.tags) ? ctx.tags : [];
  return new Map(tags.filter((t) => t?.id !== undefined).map((t) => [String(t.id), t.name]));
}

function extractCharacterTags(charObj, ctx, tagById) {
  const tags = new Set();
  const inlineTags = charObj?.data?.tags || charObj?.tags;
  if (Array.isArray(inlineTags)) {
    for (const t of inlineTags) {
      if (typeof t === "string" && t.trim()) tags.add(t.trim());
    }
  }

  // SillyTavern tag_map stores { [avatar]: [tagId, ...] } and ctx.tags stores [{ id, name }]
  const tagMap = ctx?.tagMap || ctx?.extensionSettings?.tag_map || {};
  const mappedIds = tagMap[charObj.avatar];
  if (Array.isArray(mappedIds)) {
    for (const tid of mappedIds) {
      const name = tagById.get(String(tid));
      if (typeof name === "string" && name.trim()) tags.add(name.trim());
    }
  }
  return Array.from(tags);
}

function computeCharactersSignature(ctx) {
  const characters = Array.isArray(ctx?.characters) ? ctx.characters : [];
  const tagById = tagIndex(ctx);
  return characters
    .filter((c) => c && c.avatar && String(c.avatar).trim())
    .map((c) => {
      const avatar = String(c.avatar).trim();
      const name = String(c.name || "").trim();
      const tags = extractCharacterTags(c, ctx, tagById).sort().join(",");
      return `${avatar}\t${name}\t${tags}`;
    })
    .sort()
    .join("\n");
}

function canSendFullSnapshot(ctx) {
  const characters = Array.isArray(ctx?.characters) ? ctx.characters : [];
  if (characters.some((c) => c && c.avatar && String(c.avatar).trim())) {
    stAppReady = true;
    return true;
  }
  return stAppReady && emptyPollCount >= 2;
}

async function reportLocalCharacters(options = {}) {
  const ctx = getContext();
  const characters = Array.isArray(ctx?.characters) ? ctx.characters : [];
  const tagById = tagIndex(ctx);
  const cards = characters
    .filter((c) => c && c.avatar && String(c.avatar).trim())
    .map((c) => {
      const remoteId = String(c.avatar).trim().slice(0, 255);
      const rawName = String(c.name || "").trim();
      const fallbackName = remoteId.replace(/\.png$/i, "").trim() || "character";
      return {
        remote_id: remoteId,
        name: (rawName || fallbackName).slice(0, 255),
        tags: extractCharacterTags(c, ctx, tagById),
      };
    });
  const payload = {
    target_type: "sillytavern",
    cards,
    verify_new_cards: true,
    is_full_snapshot: Boolean(options.isFullSnapshot),
  };

  const resp = await vaultFetch("/api/sync/external/report", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await resp.json();
  appendLog(
    `上报本地角色 ${payload.cards.length} 张：匹配 ${data.matched_count} 张，新增同步标签 ${data.tags_synced_count} 个`,
  );
  return data;
}

async function importPngToSillyTavern(blob, filename) {
  const form = new FormData();
  form.append("avatar", blob, filename || "character.png");
  form.append("file_type", "png");

  const headers = { ...getStHeaders() };
  delete headers["Content-Type"]; // let browser set multipart boundary

  const resp = await fetch("/api/characters/import", {
    method: "POST",
    headers,
    body: form,
  });
  if (!resp.ok) {
    const text = await resp.text().catch(() => "");
    throw new Error(`酒馆导入失败 HTTP ${resp.status}: ${text.slice(0, 160)}`);
  }
  const result = await resp.json().catch(() => ({}));
  return String(result?.file_name || filename || "");
}

async function deleteFromSillyTavern(avatarUrl) {
  const resp = await fetch("/api/characters/delete", {
    method: "POST",
    headers: { ...getStHeaders(), "Content-Type": "application/json" },
    body: JSON.stringify({
      avatar_url: avatarUrl,
      delete_chats: false,
    }),
  });
  if (!resp.ok) {
    const text = await resp.text().catch(() => "");
    throw new Error(`酒馆删除失败 HTTP ${resp.status}: ${text.slice(0, 160)}`);
  }
}

async function refreshSillyTavernCharacters() {
  const ctx = getContext();
  if (ctx && typeof ctx.getCharacters === "function") {
    await ctx.getCharacters();
  }
}

async function pushUnmatchedLocalCards(unmatchedAvatars) {
  const ctx = getContext();
  const characters = Array.isArray(ctx?.characters) ? ctx.characters : [];
  const tagById = tagIndex(ctx);
  let targets;
  if (Array.isArray(unmatchedAvatars)) {
    if (unmatchedAvatars.length === 0) {
      appendLog("所有本地角色卡均已在仓库中，无需重复推送");
      return;
    }
    const unmatchedSet = new Set(unmatchedAvatars.map((id) => String(id)));
    targets = characters.filter((c) => c?.avatar && unmatchedSet.has(String(c.avatar)));
  } else {
    targets = characters.filter((c) => c?.avatar);
  }

  let imported = 0;
  let matched = 0;
  let completed = 0;
  const total = targets.length;
  let failures = 0;
  const pushOne = async (c) => {
    const avatarFile = String(c.avatar);
    const pngResp = await fetch(`/characters/${encodeURIComponent(avatarFile)}`, {
      headers: getStHeaders(),
    });
    if (!pngResp.ok) {
      throw new Error(`读取 ${avatarFile} 失败 HTTP ${pngResp.status}`);
    }
    const blob = await pngResp.blob();
    const tags = extractCharacterTags(c, ctx, tagById);

    const form = new FormData();
    form.append("file", blob, avatarFile);
    form.append("target_type", "sillytavern");
    form.append("remote_id", avatarFile);
    form.append("tags", tags.join(","));

    const pushResp = await vaultFetch("/api/sync/external/push-card", {
      method: "POST",
      body: form,
    });
    const pushData = await pushResp.json().catch(() => ({}));
    if (pushData && pushData.imported === false) {
      matched += 1;
    } else {
      imported += 1;
    }
  };
  await runWithConcurrency(targets, 4, async (c) => {
    try {
      await pushOne(c);
    } catch (err) {
      failures += 1;
      appendLog(String(err));
    }
    completed += 1;
    setStatus(`推送进度 ${completed}/${total}...`);
  });
  if (failures) throw new Error(`${failures} 张卡片推送失败，将在下次轮询重试`);
  appendLog(`推送完成：新入库 ${imported} 张，已去重匹配 ${matched} 张`);
}

async function ackCommand(commandId, status, remoteId = "", errorMessage = "") {
  await vaultFetch(`/api/sync/external/commands/${encodeURIComponent(commandId)}/ack`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      status,
      remote_id: remoteId || null,
      error_message: errorMessage,
    }),
  });
}

function clearPollTimer() {
  if (pollTimer) {
    clearTimeout(pollTimer);
    pollTimer = null;
  }
}

function scheduleNextPoll(delayOverrideMs = null) {
  clearPollTimer();
  const s = getSettings();
  if (!s.autoPoll) return;
  const baseMs = Math.max(10, Number(s.pollIntervalSec) || 60) * 1000;
  let delayMs = delayOverrideMs !== null ? delayOverrideMs : baseMs;
  if (delayOverrideMs === null && typeof document !== "undefined" && document.hidden) {
    delayMs = Math.max(baseMs, 30000);
  }
  pollTimer = setTimeout(() => {
    void pollAndExecuteCommands();
  }, delayMs);
}

async function pollAndExecuteCommands() {
  if (isSyncing) return;
  const s = getSettings();
  if (!s.serverUrl || !s.apiKey) {
    scheduleNextPoll();
    return;
  }

  pendingAddition = false;
  isSyncing = true;
  let hadCommands = false;
  let didPullAll = false;
  try {
    const resp = await vaultFetch("/api/sync/external/commands?target=sillytavern");
    const commands = await resp.json();
    setStatus(`在线 · 最近心跳 ${new Date().toLocaleTimeString()}`);
    if (Array.isArray(commands) && commands.length > 0) {
      hadCommands = true;
      const totalCmds = commands.length;

      // Pre-download deploy PNG blobs concurrently when multiple deploy commands arrive
      const deployCmds = commands.filter((c) => c.action === "deploy" && c.download_png_url);
      const prefetchedBlobs = new Map();
      if (deployCmds.length > 1) {
        let downloaded = 0;
        await runWithConcurrency(deployCmds, 3, async (cmd) => {
          try {
            const dlResp = await vaultFetch(cmd.download_png_url);
            const pngBlob = await dlResp.blob();
            prefetchedBlobs.set(cmd.id, pngBlob);
          } catch (err) {
            prefetchedBlobs.set(cmd.id, err instanceof Error ? err : new Error(String(err)));
          } finally {
            downloaded += 1;
            setStatus(`下载同步资源 ${downloaded}/${deployCmds.length}...`);
          }
        });
      }

      let needReload = false;
      let processed = 0;
      for (const cmd of commands) {
        processed += 1;
        setStatus(`同步进度 ${processed}/${totalCmds}...`);
        try {
          if (cmd.action === "deploy" && cmd.download_png_url) {
            let pngBlob = prefetchedBlobs.get(cmd.id);
            if (pngBlob instanceof Error) {
              throw pngBlob;
            }
            if (!pngBlob) {
              const dlResp = await vaultFetch(cmd.download_png_url);
              pngBlob = await dlResp.blob();
            }
            const safeName = `${(cmd.card_name || cmd.card_id || "card").replace(/[\\/:*?"<>|]/g, "_")}.png`;
            const importedAvatar = await importPngToSillyTavern(pngBlob, safeName);
            await ackCommand(cmd.id, "completed", importedAvatar || safeName);
            appendLog(`已导入仓库卡片: ${cmd.card_name || cmd.card_id} -> ${importedAvatar || safeName}`);
            needReload = true;
          } else if (cmd.action === "remove" && cmd.remote_id) {
            await deleteFromSillyTavern(cmd.remote_id);
            await ackCommand(cmd.id, "completed", cmd.remote_id);
            appendLog(`已从酒馆移除卡片: ${cmd.remote_id}`);
            needReload = true;
          } else if (cmd.action === "pull_all") {
            await refreshSillyTavernCharacters();
            needReload = false;
            const ctxNow = getContext();
            const sentSignature = computeCharactersSignature(ctxNow);
            const confirmedEmpty = stAppReady && typeof ctxNow?.getCharacters === "function"
              && Array.isArray(ctxNow.characters) && ctxNow.characters.length === 0;
            const report = await reportLocalCharacters({ isFullSnapshot: confirmedEmpty || canSendFullSnapshot(ctxNow) });
            if (Array.isArray(report.unmatched_remote_ids) && report.unmatched_remote_ids.length > 0) {
              await pushUnmatchedLocalCards(report.unmatched_remote_ids);
            }
            lastSyncedSignature = sentSignature;
            lastReportTime = Date.now();
            didPullAll = true;
            await ackCommand(cmd.id, "completed");
          } else {
            await ackCommand(cmd.id, "failed", "", `Unsupported command: ${cmd.action}`);
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          await ackCommand(cmd.id, "failed", "", msg).catch(() => {});
          appendLog(`执行指令 ${cmd.id} 失败: ${msg}`);
        }
      }

      if (needReload) {
        await refreshSillyTavernCharacters();
      }
      setStatus(`在线 · 同步完成 ${new Date().toLocaleTimeString()}`);
    }

    // Automatically report & push new/changed/deleted local SillyTavern cards
    if (s.autoPoll && !didPullAll) {
      const ctxNow = getContext();
      const currentSig = computeCharactersSignature(ctxNow);
      if (currentSig.length > 0) {
        stAppReady = true;
        emptyPollCount = 0;
      } else {
        emptyPollCount += 1;
        if (stAppReady && emptyPollCount === 1 && lastSyncedSignature) pendingAddition = true;
      }
      const ready = currentSig.length > 0 || (stAppReady && emptyPollCount >= 2);
      if (ready && (currentSig !== lastSyncedSignature || Date.now() - lastReportTime > 900000)) {
        const report = await reportLocalCharacters({ isFullSnapshot: true });
        if (Array.isArray(report.unmatched_remote_ids) && report.unmatched_remote_ids.length > 0) {
          await pushUnmatchedLocalCards(report.unmatched_remote_ids);
        }
        lastSyncedSignature = currentSig;
        lastReportTime = Date.now();
        setStatus(`在线 · 自动同步完成 ${new Date().toLocaleTimeString()}`);
      }
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    setStatus(`连接异常: ${msg}`);
  } finally {
    isSyncing = false;
    scheduleNextPoll(pendingAddition ? 750 : hadCommands ? 1500 : null);
  }
}

let commandStream;
let reconnectTimer;

function watchCommands() {
  clearTimeout(reconnectTimer);
  commandStream?.abort();
  const settings = getSettings();
  if (!settings.autoPoll || !settings.apiKey || !settings.serverUrl || typeof AbortController === "undefined") return;
  const controller = new AbortController();
  commandStream = controller;
  const listen = async () => {
    try {
      const response = await vaultFetch("/api/sync/external/events", { signal: controller.signal });
      if (!response.headers.get("content-type")?.includes("text/event-stream")) return;
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = "";
      while (!controller.signal.aborted) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += value.replaceAll("\r", "");
        const messages = buffer.split("\n\n");
        buffer = messages.pop();
        if (messages.some(msg => msg.includes("data: changed"))) {
          pendingAddition = true;
          scheduleNextPoll(100);
        }
      }
    } catch {
      // Existing command polling covers older servers and network interruptions.
    } finally {
      if (!controller.signal.aborted) reconnectTimer = setTimeout(listen, 60000);
    }
  };
  reconnectTimer = setTimeout(listen, 600);
}

function restartPollingTimer() {
  watchCommands();
  clearPollTimer();
  lastSyncedSignature = null;
  const ctx = getContext();
  if (!readyListenerBound && ctx?.eventSource && ctx?.eventTypes?.APP_READY) {
    readyListenerBound = true;
    ctx.eventSource.on(ctx.eventTypes.APP_READY, () => {
      stAppReady = true;
      if (getSettings().autoPoll) void pollAndExecuteCommands();
    });
    for (const event of new Set([ctx.eventTypes.CHARACTER_CREATED, ctx.eventTypes.CHARACTER_IMPORTED, ctx.eventTypes.CHARACTER_DUPLICATED, ctx.eventTypes.CHARACTER_DELETED, ctx.eventTypes.CHARACTER_RENAMED])) {
      if (event) ctx.eventSource.on(event, () => {
        pendingAddition = true;
        scheduleNextPoll(750);
      });
    }
  }
  if (typeof document !== "undefined" && !visibilityListenerBound) {
    visibilityListenerBound = true;
    document.addEventListener("visibilitychange", () => {
      const s = getSettings();
      if (!s.autoPoll) return;
      if (!document.hidden) {
        clearPollTimer();
        void pollAndExecuteCommands();
      } else {
        scheduleNextPoll();
      }
    });
  }
  scheduleNextPoll();
}

function mountSettingsUi() {
  const container = document.getElementById("extensions_settings");
  if (!container || document.getElementById("cardvault_sync_settings")) return;

  const s = getSettings();
  const wrapper = document.createElement("div");
  wrapper.id = "cardvault_sync_settings";
  wrapper.className = "inline-drawer";
  wrapper.innerHTML = `
    <div class="inline-drawer-toggle inline-drawer-header">
      <b>CardVault 中央仓库同步</b>
      <div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>
    </div>
    <div class="inline-drawer-content">
      <div class="cv-sync-card">
        <div id="cv_sync_status" class="cv-status">未连接</div>
        <div>
          <label class="cv-label" for="cv_server_url">CardVault 服务地址</label>
          <input id="cv_server_url" type="text" class="text_pole" placeholder="http://192.168.1.10:8000" />
        </div>
        <div>
          <label class="cv-label" for="cv_api_key">X-API-Key 鉴权密钥</label>
          <input id="cv_api_key" type="password" class="text_pole" placeholder="cv_..." />
        </div>
        <div class="cv-row">
          <label class="checkbox_label">
            <input id="cv_auto_poll" type="checkbox" />
            <span>新增角色自动同步</span>
          </label>
          <div class="cv-poll-interval">
            <label class="cv-label" style="margin:0;">指令检查与补漏间隔（秒）</label>
            <input id="cv_poll_sec" type="number" min="10" max="300" class="text_pole" style="width:72px;" />
          </div>
        </div>
        <div class="cv-btn-grid">
          <button id="cv_btn_test" class="menu_button" type="button">测试连接</button>
          <button id="cv_btn_report" class="menu_button" type="button">上报卡片与标签</button>
          <button id="cv_btn_pull" class="menu_button" type="button">拉取同步队列</button>
          <button id="cv_btn_push_all" class="menu_button" type="button">推送本地卡至仓库</button>
        </div>
        <div id="cv_sync_log" class="cv-log">CardVault Sync 就绪。</div>
      </div>
    </div>
  `;
  container.appendChild(wrapper);

  const urlInput = document.getElementById("cv_server_url");
  const keyInput = document.getElementById("cv_api_key");
  const autoPollInput = document.getElementById("cv_auto_poll");
  const pollSecInput = document.getElementById("cv_poll_sec");

  urlInput.value = s.serverUrl;
  keyInput.value = s.apiKey;
  autoPollInput.checked = Boolean(s.autoPoll);
  pollSecInput.value = String(s.pollIntervalSec);

  urlInput.addEventListener("input", () => {
    s.serverUrl = urlInput.value.trim();
    saveSettings();
    restartPollingTimer();
  });
  keyInput.addEventListener("input", () => {
    s.apiKey = keyInput.value.trim();
    saveSettings();
    restartPollingTimer();
  });
  autoPollInput.addEventListener("change", () => {
    s.autoPoll = autoPollInput.checked;
    saveSettings();
    restartPollingTimer();
    if (s.autoPoll) void pollAndExecuteCommands();
  });
  pollSecInput.addEventListener("change", () => {
    s.pollIntervalSec = Math.min(300, Math.max(10, Number(pollSecInput.value) || 60));
    pollSecInput.value = String(s.pollIntervalSec);
    saveSettings();
    restartPollingTimer();
  });

  document.getElementById("cv_btn_test").addEventListener("click", async () => {
    try {
      await vaultFetch("/api/sync/external/ping?target=sillytavern");
      setStatus("连接成功 · 在线");
      appendLog("连接 CardVault 成功！");
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setStatus(`连接失败: ${msg}`);
      appendLog(`连接失败: ${msg}`);
    }
  });

  document.getElementById("cv_btn_report").addEventListener("click", async () => {
    try {
      await reportLocalCharacters();
    } catch (err) {
      appendLog(`上报失败: ${err instanceof Error ? err.message : String(err)}`);
    }
  });

  document.getElementById("cv_btn_pull").addEventListener("click", async () => {
    await pollAndExecuteCommands();
  });

  document.getElementById("cv_btn_push_all").addEventListener("click", async () => {
    try {
      const report = await reportLocalCharacters();
      await pushUnmatchedLocalCards(report.unmatched_remote_ids);
    } catch (err) {
      appendLog(`推送失败: ${err instanceof Error ? err.message : String(err)}`);
    }
  });
}

function initializeCardVault() {
  mountSettingsUi();
  restartPollingTimer();
  if (getSettings().autoPoll) void pollAndExecuteCommands();
}

if (typeof globalThis.jQuery === "function") {
  globalThis.jQuery(initializeCardVault);
} else if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initializeCardVault, { once: true });
} else {
  initializeCardVault();
}
