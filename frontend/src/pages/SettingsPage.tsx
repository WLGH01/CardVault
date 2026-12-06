import { useEffect, useState, type DragEvent } from "react";
import {
  Archive,
  Bot,
  CheckCircle2,
  Download,
  FileCheck2,
  HardDriveDownload,
  PlugZap,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldAlert,
  Sparkles,
  Star,
  Trash2,
  Upload,
} from "lucide-react";
import { api, formatBytes, formatDateTime } from "@/api/client";
import type {
  AIConfigItem,
  AIProviderType,
  AIScope,
  BackupHistoryItem,
  BackupInspectResponse,
  GlobalPromptItem,
} from "@/types";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { useToast } from "@/components/ui/Toast";

type SettingsTab = "ai" | "backup";

export function SettingsPage() {
  const [tab, setTab] = useState<SettingsTab>("ai");

  // --- AI Config & Global Prompts State ---
  const [aiConfigs, setAiConfigs] = useState<AIConfigItem[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editProvider, setEditProvider] = useState<AIProviderType>("openai_compat");
  const [editBaseUrl, setEditBaseUrl] = useState("");
  const [editApiKey, setEditApiKey] = useState("");
  const [editModel, setEditModel] = useState("");
  const [editPrompts, setEditPrompts] = useState<GlobalPromptItem[]>([]);
  const [fetchedModels, setFetchedModels] = useState<string[]>([]);
  const [fetchingModels, setFetchingModels] = useState(false);
  const [testingAI, setTestingAI] = useState(false);
  const [savingAI, setSavingAI] = useState(false);

  // --- Backup State ---
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [inspecting, setInspecting] = useState(false);
  const [inspection, setInspection] = useState<BackupInspectResponse | null>(null);
  const [confirmRestoreOpen, setConfirmRestoreOpen] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [history, setHistory] = useState<BackupHistoryItem[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(true);
  const [deleteTarget, setDeleteTarget] = useState<string | null>(null);

  const { notify } = useToast();

  const selectConfigIntoForm = (cfg: AIConfigItem) => {
    setActiveId(cfg.id);
    setEditName(cfg.name);
    setEditProvider(cfg.provider);
    setEditBaseUrl(cfg.base_url);
    setEditApiKey("");
    setEditModel(cfg.model);
    setEditPrompts(cfg.global_prompts);
    setFetchedModels([]);
  };

  const loadAIConfigs = async (preferId?: string) => {
    try {
      const list = await api.listAIConfigs();
      setAiConfigs(list);
      const target =
        list.find((c) => c.id === (preferId ?? activeId)) ||
        list.find((c) => c.is_default) ||
        list[0];
      if (target) selectConfigIntoForm(target);
    } catch (err) {
      notify(err instanceof Error ? err.message : "加载 AI 配置失败", "error");
    }
  };

  const loadHistory = async () => {
    setLoadingHistory(true);
    try {
      const items = await api.listBackupHistory();
      setHistory(items);
    } catch {
      // ignore
    } finally {
      setLoadingHistory(false);
    }
  };

  useEffect(() => {
    void loadAIConfigs();
    void loadHistory();
  }, []);

  const activeConfig = aiConfigs.find((c) => c.id === activeId) ?? null;

  const handleCreateConfig = async () => {
    try {
      const created = await api.createAIConfig({
        name: `新 AI 配置 ${aiConfigs.length + 1}`,
        provider: "openai_compat",
        base_url: "https://api.openai.com/v1",
        api_key: "",
        model: "gpt-4o-mini",
      });
      notify("已新建 AI 配置");
      await loadAIConfigs(created.id);
    } catch (err) {
      notify(err instanceof Error ? err.message : "新建配置失败", "error");
    }
  };

  const handleSaveAI = async (makeDefault?: boolean) => {
    if (!activeConfig) return;
    setSavingAI(true);
    try {
      const updated = await api.updateAIConfig(activeConfig.id, {
        name: editName.trim() || activeConfig.name,
        provider: editProvider,
        base_url: editBaseUrl.trim(),
        api_key: editApiKey.trim() || undefined,
        model: editModel.trim(),
        global_prompts: editPrompts,
        is_default: makeDefault,
      });
      notify(makeDefault ? "已保存并设为默认 AI 通道" : "AI 接口与全局提示词配置已保存");
      await loadAIConfigs(updated.id);
    } catch (err) {
      notify(err instanceof Error ? err.message : "保存 AI 配置失败", "error");
    } finally {
      setSavingAI(false);
    }
  };

  const handleDeleteConfig = async (id: string) => {
    try {
      await api.deleteAIConfig(id);
      notify("已删除 AI 配置");
      await loadAIConfigs();
    } catch (err) {
      notify(err instanceof Error ? err.message : "删除配置失败", "error");
    }
  };

  const handleFetchModels = async () => {
    setFetchingModels(true);
    try {
      const res = await api.fetchAIModels({
        config_id: activeConfig?.id,
        provider: editProvider,
        base_url: editBaseUrl,
        api_key: editApiKey || undefined,
      });
      setFetchedModels(res.models);
      notify(`拉取到 ${res.models.length} 个模型`);
    } catch (err) {
      notify(err instanceof Error ? err.message : "拉取模型列表失败", "error");
    } finally {
      setFetchingModels(false);
    }
  };

  const handleTestAI = async () => {
    if (!activeConfig) return;
    setTestingAI(true);
    try {
      // Save unsaved edits before testing
      await api.updateAIConfig(activeConfig.id, {
        name: editName.trim() || activeConfig.name,
        provider: editProvider,
        base_url: editBaseUrl.trim(),
        api_key: editApiKey.trim() || undefined,
        model: editModel.trim(),
        global_prompts: editPrompts,
      });
      const res = await api.testAIConfig(activeConfig.id);
      notify(res.message, res.reachable ? "success" : "error");
    } catch (err) {
      notify(err instanceof Error ? err.message : "连接测试失败", "error");
    } finally {
      setTestingAI(false);
    }
  };

  const addPrompt = () => {
    setEditPrompts((prev) => [
      ...prev,
      {
        id: `gp_${Date.now()}`,
        name: `自定义全局提示词 ${prev.length + 1}`,
        scope: "all",
        content: "",
        enabled: true,
      },
    ]);
  };

  const updatePrompt = (idx: number, patch: Partial<GlobalPromptItem>) => {
    setEditPrompts((prev) => prev.map((p, i) => (i === idx ? { ...p, ...patch } : p)));
  };

  // --- Backup Handlers ---
  const handleFileChosen = async (file: File | null) => {
    setSelectedFile(file);
    setInspection(null);
    if (!file) return;
    setInspecting(true);
    try {
      const res = await api.inspectBackup(file);
      setInspection(res);
      if (!res.valid) {
        notify(res.error || "备份校验未通过", "error");
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : "校验失败", "error");
    } finally {
      setInspecting(false);
    }
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    const f = e.dataTransfer.files[0];
    if (f) void handleFileChosen(f);
  };

  const handleConfirmRestore = async () => {
    if (!selectedFile) return;
    setRestoring(true);
    try {
      const res = await api.restoreBackup(selectedFile);
      setConfirmRestoreOpen(false);
      setSelectedFile(null);
      setInspection(null);
      notify(
        `全量恢复成功！已先将恢复前数据自动备份为 ${res.auto_backup_filename}`,
      );
      await Promise.all([loadHistory(), loadAIConfigs()]);
    } catch (err) {
      notify(err instanceof Error ? err.message : "全量恢复失败", "error");
    } finally {
      setRestoring(false);
    }
  };

  const handleDeleteHistory = async () => {
    if (!deleteTarget) return;
    try {
      await api.deleteBackupFile(deleteTarget);
      notify("已删除备份记录");
      setDeleteTarget(null);
      await loadHistory();
    } catch (err) {
      notify(err instanceof Error ? err.message : "删除失败", "error");
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-ink">备份恢复与 AI 设置</h1>
          <p className="mt-1 text-sm text-ink-muted">
            管理 OpenAI 兼容 API / Google ACP、全局改卡提示词模板与全量 `.cvbak` 备份恢复
          </p>
        </div>

        <div className="flex rounded-xl border border-line bg-panel p-1 text-sm">
          <button
            onClick={() => setTab("ai")}
            className={`flex items-center gap-2 rounded-lg px-4 py-2 font-medium transition-colors ${
              tab === "ai"
                ? "bg-indigo-600 text-white"
                : "text-ink-muted hover:text-ink"
            }`}
          >
            <Bot className="h-4 w-4" />
            AI 接口与全局提示词
          </button>
          <button
            onClick={() => setTab("backup")}
            className={`flex items-center gap-2 rounded-lg px-4 py-2 font-medium transition-colors ${
              tab === "backup"
                ? "bg-indigo-600 text-white"
                : "text-ink-muted hover:text-ink"
            }`}
          >
            <HardDriveDownload className="h-4 w-4" />
            全量备份与恢复 (.cvbak)
          </button>
        </div>
      </div>

      {/* Tab 1: AI 接口设置 & 全局提示词管理 */}
      {tab === "ai" && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[280px_1fr]">
          {/* 配置列表 */}
          <div className="cv-card-elevated space-y-3 rounded-2xl border border-line bg-panel p-4">
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold text-ink">AI 接入配置</span>
              <Button size="sm" variant="secondary" onClick={() => void handleCreateConfig()}>
                <Plus className="h-3.5 w-3.5" />
                新增
              </Button>
            </div>
            <div className="space-y-2">
              {aiConfigs.map((cfg) => {
                const selected = cfg.id === activeId;
                return (
                  <div
                    key={cfg.id}
                    onClick={() => selectConfigIntoForm(cfg)}
                    className={`cursor-pointer rounded-xl border p-3 transition-colors ${
                      selected
                        ? "border-indigo-500 bg-indigo-50/70 dark:bg-indigo-950/30"
                        : "border-line bg-inset hover:border-line-strong"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-sm font-medium text-ink">{cfg.name}</span>
                      {cfg.is_default && <Badge tone="emerald">默认</Badge>}
                    </div>
                    <div className="mt-1 flex items-center justify-between text-[11px] text-ink-muted">
                      <span>
                        {cfg.provider === "openai_compat" ? "OpenAI 兼容" : "Google ACP"}
                      </span>
                      <span className="max-w-[110px] truncate">{cfg.model || "未设模型"}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* 详细配置 + 全局提示词 */}
          {activeConfig && (
            <div className="space-y-6">
              <div className="cv-card-elevated space-y-4 rounded-2xl border border-line bg-panel p-6">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h2 className="text-base font-semibold text-ink">通道参数设置</h2>
                  <div className="flex flex-wrap items-center gap-2">
                    {!activeConfig.is_default && (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => void handleSaveAI(true)}
                      >
                        <Star className="h-3.5 w-3.5 text-amber-400" />
                        设为默认通道
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={testingAI}
                      onClick={() => void handleTestAI()}
                    >
                      <PlugZap className="h-3.5 w-3.5" />
                      {testingAI ? "检测中..." : "测试连接"}
                    </Button>
                    {aiConfigs.length > 1 && (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => void handleDeleteConfig(activeConfig.id)}
                      >
                        <Trash2 className="h-3.5 w-3.5 text-rose-500 dark:text-rose-400" />
                      </Button>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs text-ink-muted">配置名称</label>
                    <input
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      className="w-full rounded-xl border border-line-strong bg-inset px-3 py-2 text-sm text-ink"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs text-ink-muted">接口协议类型</label>
                    <select
                      value={editProvider}
                      onChange={(e) => setEditProvider(e.target.value as AIProviderType)}
                      className="w-full rounded-xl border border-line-strong bg-inset px-3 py-2 text-sm text-ink"
                    >
                      <option value="openai_compat">标准 OpenAI 兼容 API</option>
                      <option value="google_acp">Google Antigravity ACP</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs text-ink-muted">
                      {editProvider === "openai_compat"
                        ? "Base URL（如 https://api.openai.com/v1）"
                        : "ACP Bridge 地址（留空则尝试本机 agy stdio）"}
                    </label>
                    <input
                      value={editBaseUrl}
                      onChange={(e) => setEditBaseUrl(e.target.value)}
                      placeholder={
                        editProvider === "openai_compat"
                          ? "https://api.openai.com/v1"
                          : "http://192.168.1.50:8791/v1/acp 或留空"
                      }
                      className="w-full rounded-xl border border-line-strong bg-inset px-3 py-2 text-sm text-ink"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs text-ink-muted">
                      API Key / Bridge Token（留空则保留已存密钥）
                    </label>
                    <input
                      type="password"
                      value={editApiKey}
                      onChange={(e) => setEditApiKey(e.target.value)}
                      placeholder={
                        activeConfig.has_api_key
                          ? `已配置 (${activeConfig.api_key_preview})`
                          : "输入密钥..."
                      }
                      className="w-full rounded-xl border border-line-strong bg-inset px-3 py-2 text-sm text-ink"
                    />
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-xs text-ink-muted">
                    模型名称（支持手填或拉取可用列表）
                  </label>
                  <div className="flex flex-wrap gap-2">
                    <input
                      value={editModel}
                      onChange={(e) => setEditModel(e.target.value)}
                      placeholder="例如 gpt-4o-mini / gemini-2.5-pro"
                      className="min-w-[200px] flex-1 rounded-xl border border-line-strong bg-inset px-3 py-2 text-sm text-ink"
                    />
                    <Button
                      variant="secondary"
                      disabled={fetchingModels}
                      onClick={() => void handleFetchModels()}
                    >
                      <RefreshCw
                        className={`h-4 w-4 ${fetchingModels ? "animate-spin" : ""}`}
                      />
                      拉取模型列表
                    </Button>
                  </div>
                  {fetchedModels.length > 0 && (
                    <select
                      value={editModel}
                      onChange={(e) => setEditModel(e.target.value)}
                      className="mt-2 w-full rounded-xl border border-indigo-400/50 bg-inset px-3 py-2 text-xs text-indigo-700 dark:text-indigo-200"
                    >
                      <option value="">-- 从拉取结果中选择模型 ({fetchedModels.length}) --</option>
                      {fetchedModels.map((m) => (
                        <option key={m} value={m}>
                          {m}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              </div>

              {/* 全局提示词管理区 */}
              <div className="cv-card-elevated space-y-4 rounded-2xl border border-line bg-panel p-6">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <Sparkles className="h-4 w-4 text-indigo-500 dark:text-indigo-400" />
                      <h2 className="text-base font-semibold text-ink">
                        全局提示词管理 (Global System Prompts)
                      </h2>
                    </div>
                    <p className="mt-0.5 text-xs text-ink-muted">
                      在编辑器内发起 AI 改卡请求时，系统将默认注入已启用的对应范围全局提示词。
                    </p>
                  </div>
                  <Button size="sm" variant="secondary" onClick={addPrompt}>
                    <Plus className="h-3.5 w-3.5" />
                    新增提示词模板
                  </Button>
                </div>

                <div className="space-y-3">
                  {editPrompts.map((p, idx) => (
                    <div
                      key={p.id}
                      className="space-y-2.5 rounded-xl border border-line bg-inset p-4"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex min-w-[200px] flex-1 items-center gap-2.5">
                          <input
                            type="checkbox"
                            checked={p.enabled}
                            onChange={(e) => updatePrompt(idx, { enabled: e.target.checked })}
                            className="h-4 w-4 accent-indigo-500"
                            title="是否默认启用"
                          />
                          <input
                            value={p.name}
                            onChange={(e) => updatePrompt(idx, { name: e.target.value })}
                            className="flex-1 rounded-lg border border-line-strong bg-panel px-3 py-1.5 text-sm font-medium text-ink"
                          />
                        </div>
                        <div className="flex items-center gap-2">
                          <select
                            value={p.scope}
                            onChange={(e) =>
                              updatePrompt(idx, { scope: e.target.value as AIScope })
                            }
                            className="rounded-lg border border-line-strong bg-panel px-2.5 py-1.5 text-xs text-ink-secondary"
                          >
                            <option value="all">全部改卡场景</option>
                            <option value="overview">角色设定</option>
                            <option value="lorebook">世界书扩写</option>
                            <option value="regex">正则生成</option>
                          </select>
                          <button
                            onClick={() =>
                              setEditPrompts((prev) => prev.filter((_, i) => i !== idx))
                            }
                            className="rounded p-1.5 text-rose-500 hover:bg-panel-subtle dark:text-rose-400"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </div>
                      <textarea
                        rows={3}
                        value={p.content}
                        onChange={(e) => updatePrompt(idx, { content: e.target.value })}
                        placeholder="输入全局系统提示词内容..."
                        className="w-full rounded-lg border border-line-strong bg-panel p-2.5 text-xs text-ink-secondary"
                      />
                    </div>
                  ))}
                </div>

                <div className="flex justify-end pt-2">
                  <Button
                    variant="primary"
                    disabled={savingAI}
                    onClick={() => void handleSaveAI()}
                  >
                    <Save className="h-4 w-4" />
                    {savingAI ? "保存中..." : "保存 AI 接口与全局提示词"}
                  </Button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Tab 2: .cvbak 全量备份与恢复 */}
      {tab === "backup" && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            {/* 全量导出 */}
            <div className="cv-card-elevated flex flex-col justify-between rounded-2xl border border-line bg-panel p-6">
              <div>
                <div className="flex items-center gap-3">
                  <div className="rounded-xl bg-indigo-500/15 p-2.5 text-indigo-500 dark:text-indigo-400">
                    <HardDriveDownload className="h-5 w-5" />
                  </div>
                  <div>
                    <h2 className="text-lg font-semibold text-ink">全量单文件导出 (.cvbak)</h2>
                    <p className="text-xs text-ink-muted">迁移 Unraid 容器或异地灾备的推荐方式</p>
                  </div>
                </div>

                <div className="mt-5 space-y-2 rounded-xl border border-line bg-inset p-4 text-xs text-ink-secondary">
                  <div className="font-semibold text-ink">归档包含内容：</div>
                  <div>• `manifest.json`（版本清单、各表数据量与 SHA-256 校验摘要）</div>
                  <div>• `database/cardvault.db`（通过 SQLite Online Backup API 导出的 WAL 一致性快照）</div>
                  <div>• `cards/avatars/`（所有角色卡原始 PNG 与版本历史头像）</div>
                  <div>• `presets/`（所有预设的 JSON 副本）</div>
                </div>
              </div>

              <div className="mt-6">
                <a
                  href="/api/backup/export"
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-medium text-white shadow-sm hover:bg-indigo-500"
                >
                  <Download className="h-4 w-4" />
                  一键打包并下载 .cvbak 备份
                </a>
              </div>
            </div>

            {/* 上传校验与全量恢复 */}
            <div className="cv-card-elevated flex flex-col justify-between rounded-2xl border border-line bg-panel p-6">
              <div className="space-y-4">
                <div className="flex items-center gap-3">
                  <div className="rounded-xl bg-emerald-500/15 p-2.5 text-emerald-600 dark:text-emerald-400">
                    <RotateCcw className="h-5 w-5" />
                  </div>
                  <div>
                    <h2 className="text-lg font-semibold text-ink">从 .cvbak 归档全量恢复</h2>
                    <p className="text-xs text-ink-muted">
                      恢复前将自动把当前库完整备份至 `/app/data/backups/` 以防覆盖事故
                    </p>
                  </div>
                </div>

                <div
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={handleDrop}
                  className="flex flex-col items-center justify-center rounded-2xl border-2 border-dashed border-line-strong bg-inset p-6 text-center"
                >
                  <Upload className="mb-2 h-7 w-7 text-ink-muted" />
                  <p className="text-xs text-ink-secondary">
                    {selectedFile
                      ? `已选择: ${selectedFile.name} (${formatBytes(selectedFile.size)})`
                      : "拖放 .cvbak 备份文件到此处，或点击选择"}
                  </p>
                  <label className="mt-3 cursor-pointer rounded-xl border border-line-strong bg-panel-subtle px-3.5 py-1.5 text-xs font-medium text-ink-secondary hover:bg-panel hover:text-ink">
                    选择 .cvbak 文件
                    <input
                      type="file"
                      accept=".cvbak,.zip"
                      className="hidden"
                      onChange={(e) => void handleFileChosen(e.target.files?.[0] ?? null)}
                    />
                  </label>
                </div>

                {inspecting && (
                  <div className="text-xs text-ink-muted">正在校验归档完整性与 SHA-256 签名...</div>
                )}

                {inspection && (
                  <div
                    className={`rounded-xl border p-4 text-xs ${
                      inspection.valid
                        ? "border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-500/40 dark:bg-emerald-950/30 dark:text-emerald-100"
                        : "border-rose-300 bg-rose-50 text-rose-900 dark:border-rose-500/40 dark:bg-rose-950/30 dark:text-rose-100"
                    }`}
                  >
                    {inspection.valid && inspection.manifest ? (
                      <div className="space-y-1.5">
                        <div className="flex items-center gap-1.5 font-semibold text-emerald-700 dark:text-emerald-300">
                          <FileCheck2 className="h-4 w-4" />
                          校验通过（SHA-256 一致）
                        </div>
                        <div>备份时间：{formatDateTime(inspection.manifest.created_at)}</div>
                        <div className="flex flex-wrap gap-2 pt-1">
                          <Badge tone="emerald">角色卡 {inspection.manifest.counts.cards ?? 0}</Badge>
                          <Badge tone="indigo">版本快照 {inspection.manifest.counts.card_versions ?? 0}</Badge>
                          <Badge tone="cyan">预设 {inspection.manifest.counts.presets ?? 0}</Badge>
                          <Badge tone="amber">头像文件 {inspection.manifest.avatar_count}</Badge>
                        </div>
                      </div>
                    ) : (
                      <div className="flex items-center gap-2">
                        <ShieldAlert className="h-4 w-4 shrink-0 text-rose-500 dark:text-rose-400" />
                        <span>{inspection.error}</span>
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="mt-4">
                <Button
                  variant="danger"
                  className="w-full"
                  disabled={!inspection?.valid || restoring}
                  onClick={() => setConfirmRestoreOpen(true)}
                >
                  <CheckCircle2 className="h-4 w-4" />
                  执行全量恢复
                </Button>
              </div>
            </div>
          </div>

          <div className="cv-card-elevated rounded-2xl border border-line bg-panel p-6">
            <div className="mb-4 flex items-center justify-between">
              <div>
                <h2 className="text-base font-semibold text-ink">容器内留存备份记录 (`/app/data/backups`)</h2>
                <p className="mt-0.5 text-xs text-ink-muted">
                  每次执行恢复前自动生成的防误操作快照均保留在此，支持随时下载回滚
                </p>
              </div>
              <Button variant="secondary" size="sm" onClick={() => void loadHistory()}>
                刷新列表
              </Button>
            </div>

            {loadingHistory ? (
              <div className="py-6 text-center text-xs text-ink-muted">加载备份列表...</div>
            ) : history.length === 0 ? (
              <div className="flex flex-col items-center py-8 text-xs text-ink-muted">
                <Archive className="mb-2 h-7 w-7 text-ink-faint" />
                暂无自动留存备份（执行恢复操作后将在此生成保护性备份）
              </div>
            ) : (
              <div className="divide-y divide-line">
                {history.map((item) => (
                  <div
                    key={item.filename}
                    className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm"
                  >
                    <div className="flex items-center gap-2.5">
                      <span className="font-mono text-xs text-ink-secondary">{item.filename}</span>
                      {item.is_auto_backup && <Badge tone="amber">恢复前自动保护</Badge>}
                    </div>
                    <div className="flex items-center gap-3 text-xs text-ink-muted">
                      <span>{formatBytes(item.size_bytes)}</span>
                      <span>{formatDateTime(item.created_at)}</span>
                      <a
                        href={`/api/backup/history/${encodeURIComponent(item.filename)}`}
                        className="rounded-lg border border-line-strong bg-panel-subtle px-2.5 py-1 text-ink-secondary hover:bg-panel hover:text-ink"
                      >
                        下载
                      </a>
                      <button
                        onClick={() => setDeleteTarget(item.filename)}
                        className="rounded-lg p-1.5 text-ink-muted hover:bg-panel-subtle hover:text-rose-500"
                        title="删除备份"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      <ConfirmDialog
        open={confirmRestoreOpen}
        title="确认执行全量恢复？"
        description="系统将先自动把当前全部数据备份至 /app/data/backups/，随后用所选 .cvbak 归档覆盖当前数据库和角色卡头像文件。"
        confirmText="确认恢复"
        loading={restoring}
        onConfirm={() => void handleConfirmRestore()}
        onCancel={() => setConfirmRestoreOpen(false)}
      />

      <ConfirmDialog
        open={deleteTarget !== null}
        title="删除本地留存备份？"
        description={`确定删除备份文件 ${deleteTarget ?? ""} 吗？`}
        confirmText="删除"
        onConfirm={() => void handleDeleteHistory()}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
