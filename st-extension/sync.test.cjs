const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");

test("retry failed PNG, notice new cards during upload, skip unchanged snapshots", async () => {
  const ctx = {
    extensionSettings: { cardvault_sync: { apiKey: "test" } },
    characters: [{ name: "A", avatar: "A.png" }],
  };
  const uploaded = [];
  let attempts = 0;
  let reports = 0;
  const sandbox = vm.createContext({
    SillyTavern: { getContext: () => ctx },
    document: { readyState: "loading", addEventListener() {}, getElementById() {} },
    setTimeout() {}, clearTimeout() {}, FormData, Headers,
    async fetch(url, options) {
      if (url.includes("/commands?")) return Response.json([]);
      if (url.endsWith("/report")) {
        reports++;
        const ids = JSON.parse(options.body).cards.map(c => c.remote_id);
        return Response.json({ unmatched_remote_ids: ids.filter(id => !uploaded.includes(id)) });
      }
      if (url.startsWith("/characters/")) {
        attempts++;
        return new Response("png", { status: attempts === 1 ? 404 : 200 });
      }
      if (url.endsWith("/push-card")) {
        uploaded.push(options.body.get("remote_id"));
        if (uploaded.length === 1) ctx.characters.push({ name: "B", avatar: "B.png" });
        return Response.json({ imported: true });
      }
      throw new Error(url);
    },
  });
  vm.runInContext(fs.readFileSync(__dirname + "/index.js", "utf8"), sandbox);
  for (let i = 0; i < 4; i++) await sandbox.pollAndExecuteCommands();
  assert.equal(reports, 3);
  assert.deepEqual(uploaded, ["A.png", "B.png"]);
});

test("addition events coalesce and replace the relaxed fallback timer", () => {
  const listeners = new Map();
  const timers = new Set();
  const ctx = {
    extensionSettings: { cardvault_sync: { pollIntervalSec: 5 } },
    eventSource: { on: (event, fn) => listeners.set(event, fn) },
    eventTypes: { APP_READY: "ready", CHARACTER_CREATED: "created", CHARACTER_IMPORTED: "imported" },
  };
  const sandbox = vm.createContext({
    SillyTavern: { getContext: () => ctx },
    document: { readyState: "loading", addEventListener() {} },
    setTimeout(fn, ms) { const item = { fn, ms }; timers.add(item); return item; },
    clearTimeout(item) { timers.delete(item); },
  });
  vm.runInContext(fs.readFileSync(__dirname + "/index.js", "utf8"), sandbox);
  sandbox.restartPollingTimer();
  assert.deepEqual([...timers].map(t => t.ms), [60000]);
  listeners.get("created")();
  listeners.get("imported")();
  assert.deepEqual([...timers].map(t => t.ms), [750]);
});
