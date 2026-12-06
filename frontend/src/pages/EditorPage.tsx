import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  BookOpen,
  Camera,
  Code2,
  Download,
  Eye,
  FileCode2,
  History,
  Plus,
  RotateCcw,
  Save,
  Sparkles,
  Trash2,
  UserSquare2,
} from "lucide-react";
import { api, formatDateTime } from "@/api/client";
import { AIAssistModal } from "@/components/AIAssistModal";
import type {
  CardDetail,
  CardVersionDetail,
  CardVersionItem,
  CharacterBook,
  LorebookEntry,
  PlatformSupport,
  RegexScript,
} from "@/types";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Modal } from "@/components/ui/Modal";
import { StarRating } from "@/components/ui/StarRating";
import { useToast } from "@/components/ui/Toast";

type EditorTab = "overview" | "lorebook" | "regex" | "versions";

interface EditorFormState {
  name: string;
  creator: string;
  character_version: string;
  platform_support: PlatformSupport;
  rating: number;
  tagsInput: string;
  description: string;
  personality: string;
  scenario: string;
  first_mes: string;
  alternate_greetings: string[];
  mes_example: string;
  creator_notes: string;
  system_prompt: string;
  post_history_instructions: string;
  character_book: CharacterBook;
  regex_scripts: RegexScript[];
}

function normalizeBook(raw: unknown): CharacterBook {
  const obj = raw && typeof raw === "object" && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : {};
  const rawEntries = obj.entries;
  const entriesList: unknown[] = Array.isArray(rawEntries)
    ? rawEntries
    : rawEntries && typeof rawEntries === "object"
      ? Object.values(rawEntries as Record<string, unknown>)
      : [];

  const normalizedEntries: LorebookEntry[] = entriesList.map((item, idx) => {
    const e = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
    return {
      id: typeof e.id === "number" || typeof e.id === "string" ? e.id : idx + 1,
      keys: Array.isArray(e.keys) ? e.keys.map(String) : [],
      secondary_keys: Array.isArray(e.secondary_keys) ? e.secondary_keys.map(String) : [],
      comment: String(e.comment ?? e.name ?? ""),
      content: String(e.content ?? ""),
      constant: Boolean(e.constant ?? false),
      selective: e.selective !== undefined ? Boolean(e.selective) : true,
      insertion_order: Number(e.insertion_order ?? 100),
      enabled: e.enabled !== undefined ? Boolean(e.enabled) : true,
      position: String(e.position ?? "before_char"),
      use_regex: Boolean(e.use_regex ?? false),
      extensions:
        e.extensions && typeof e.extensions === "object"
          ? (e.extensions as Record<string, unknown>)
          : undefined,
    };
  });

  return {
    name: String(obj.name ?? ""),
    description: String(obj.description ?? ""),
    scan_depth: Number(obj.scan_depth ?? 4),
    token_budget: Number(obj.token_budget ?? 500),
    recursive_scanning: Boolean(obj.recursive_scanning ?? false),
    extensions:
      obj.extensions && typeof obj.extensions === "object"
        ? (obj.extensions as Record<string, unknown>)
        : undefined,
    entries: normalizedEntries,
  };
}

function normalizeRegexScripts(raw: unknown): RegexScript[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((item, idx) => {
    const r = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
    return {
      id: String(r.id ?? `regex_${idx}_${Date.now()}`),
      scriptName: String(r.scriptName ?? `正则规则 ${idx + 1}`),
      findRegex: String(r.findRegex ?? ""),
      replaceString: String(r.replaceString ?? ""),
      trimStrings: Array.isArray(r.trimStrings) ? r.trimStrings.map(String) : [],
      placement: Array.isArray(r.placement) ? r.placement.map(Number) : [2],
      disabled: Boolean(r.disabled ?? false),
      markdownOnly: Boolean(r.markdownOnly ?? false),
      promptOnly: Boolean(r.promptOnly ?? false),
      runOnEdit: Boolean(r.runOnEdit ?? false),
      substituteRegex: typeof r.substituteRegex === "number" ? r.substituteRegex : 0,
      minDepth: typeof r.minDepth === "number" ? r.minDepth : null,
      maxDepth: typeof r.maxDepth === "number" ? r.maxDepth : null,
    };
  });
}

function buildFormState(detail: CardDetail): EditorFormState {
  const inner = (
    detail.card_data?.data && typeof detail.card_data.data === "object"
      ? detail.card_data.data
      : detail.card_data
  ) as Record<string, unknown>;
  const extensions =
    inner.extensions && typeof inner.extensions === "object"
      ? (inner.extensions as Record<string, unknown>)
      : {};

  return {
    name: String(inner.name ?? detail.name ?? ""),
    creator: String(inner.creator ?? detail.creator ?? ""),
    character_version: String(inner.character_version ?? ""),
    platform_support: detail.platform_support,
    rating: detail.rating,
    tagsInput: detail.tags.map((t) => t.name).join(", "),
    description: String(inner.description ?? detail.description ?? ""),
    personality: String(inner.personality ?? ""),
    scenario: String(inner.scenario ?? ""),
    first_mes: String(inner.first_mes ?? ""),
    alternate_greetings: Array.isArray(inner.alternate_greetings)
      ? inner.alternate_greetings.map(String)
      : [],
    mes_example: String(inner.mes_example ?? ""),
    creator_notes: String(inner.creator_notes ?? ""),
    system_prompt: String(inner.system_prompt ?? ""),
    post_history_instructions: String(inner.post_history_instructions ?? ""),
    character_book: normalizeBook(inner.character_book),
    regex_scripts: normalizeRegexScripts(extensions.regex_scripts),
  };
}

function parseRegexPattern(pattern: string): RegExp | null {
  if (!pattern) return null;
  const slashMatch = pattern.match(/^\/([\s\S]+)\/([gimsuy]*)$/);
  try {
    if (slashMatch) {
      return new RegExp(slashMatch[1], slashMatch[2] || "g");
    }
    return new RegExp(pattern, "g");
  } catch {
    return null;
  }
}

export function EditorPage() {
  const { cardId } = useParams<{ cardId: string }>();
  const navigate = useNavigate();
  const { notify } = useToast();

  const [card, setCard] = useState<CardDetail | null>(null);
  const [form, setForm] = useState<EditorFormState | null>(null);
  const [tab, setTab] = useState<EditorTab>("overview");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [avatarBust, setAvatarBust] = useState(0);

  // Lorebook UI state
  const [expandedLoreIdx, setExpandedLoreIdx] = useState<number | null>(0);

  // Regex tester state
  const [regexSample, setRegexSample] = useState("<thought>内心独白</thought>\n你好，旅行者！");

  // Version modal & history
  const [versions, setVersions] = useState<CardVersionItem[]>([]);
  const [snapshotModalOpen, setSnapshotModalOpen] = useState(false);
  const [snapshotNote, setSnapshotNote] = useState("");
  const [saveAfterSnapshot, setSaveAfterSnapshot] = useState(true);
  const [previewVersion, setPreviewVersion] = useState<CardVersionDetail | null>(null);
  const [restoreTarget, setRestoreTarget] = useState<CardVersionItem | null>(null);
  const [restoring, setRestoring] = useState(false);
  const [aiModalOpen, setAiModalOpen] = useState(false);

  const loadAll = async () => {
    if (!cardId) return;
    setLoading(true);
    try {
      const [detailData, versionList] = await Promise.all([
        api.getCard(cardId),
        api.listVersions(cardId),
      ]);
      setCard(detailData);
      setForm(buildFormState(detailData));
      setVersions(versionList);
      setDirty(false);
    } catch (err) {
      notify(err instanceof Error ? err.message : "加载角色卡失败", "error");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadAll();
  }, [cardId]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        if (!saving && form) {
          void handleSave(false);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  const updateForm = (patch: Partial<EditorFormState>) => {
    setForm((prev) => (prev ? { ...prev, ...patch } : prev));
    setDirty(true);
  };

  const handleSave = async (createVersion: boolean, note = "") => {
    if (!cardId || !form) return;
    setSaving(true);
    try {
      const cleanedTags = form.tagsInput
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean);
      const updated = await api.saveCardContent(cardId, {
        name: form.name.trim() || "Untitled",
        creator: form.creator,
        character_version: form.character_version,
        platform_support: form.platform_support,
        rating: form.rating,
        tags: cleanedTags,
        description: form.description,
        personality: form.personality,
        scenario: form.scenario,
        first_mes: form.first_mes,
        alternate_greetings: form.alternate_greetings,
        mes_example: form.mes_example,
        creator_notes: form.creator_notes,
        system_prompt: form.system_prompt,
        post_history_instructions: form.post_history_instructions,
        character_book: form.character_book,
        regex_scripts: form.regex_scripts,
        create_version: createVersion,
        version_note: note,
      });
      setCard(updated);
      setForm(buildFormState(updated));
      setDirty(false);
      if (createVersion) {
        const nextVersions = await api.listVersions(cardId);
        setVersions(nextVersions);
        notify("已保存修改并创建新版本快照");
      } else {
        notify("已直接保存角色卡修改");
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : "保存失败", "error");
    } finally {
      setSaving(false);
    }
  };

  const handleAvatarUpload = async (file: File | null) => {
    if (!cardId || !file) return;
    try {
      const updated = await api.uploadCardAvatar(cardId, file);
      setCard(updated);
      setAvatarBust(Date.now());
      notify("头像已更新");
    } catch (err) {
      notify(err instanceof Error ? err.message : "头像上传失败", "error");
    }
  };

  const handleCreateManualSnapshot = async () => {
    if (!cardId) return;
    if (saveAfterSnapshot) {
      await handleSave(true, snapshotNote.trim() || "手动创建快照");
    } else {
      try {
        await api.createVersion(cardId, snapshotNote.trim() || "手动创建快照");
        const nextVersions = await api.listVersions(cardId);
        setVersions(nextVersions);
        notify("已基于当前已保存状态创建版本快照");
      } catch (err) {
        notify(err instanceof Error ? err.message : "创建快照失败", "error");
      }
    }
    setSnapshotModalOpen(false);
    setSnapshotNote("");
  };

  const handleInspectVersion = async (v: CardVersionItem) => {
    if (!cardId) return;
    try {
      const full = await api.getVersion(cardId, v.id);
      setPreviewVersion(full);
    } catch (err) {
      notify(err instanceof Error ? err.message : "加载版本详情失败", "error");
    }
  };

  const handleConfirmRestore = async () => {
    if (!cardId || !restoreTarget) return;
    setRestoring(true);
    try {
      const res = await api.restoreVersion(cardId, restoreTarget.id);
      setCard(res.card);
      setForm(buildFormState(res.card));
      setDirty(false);
      setAvatarBust(Date.now());
      const nextVersions = await api.listVersions(cardId);
      setVersions(nextVersions);
      setRestoreTarget(null);
      notify(
        `已回退至 v${res.restored_from_version}（自动备份当前状态为 v${res.auto_backup_version.version_number}）`,
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : "版本回退失败", "error");
    } finally {
      setRestoring(false);
    }
  };

  const handleDeleteVersion = async (v: CardVersionItem) => {
    if (!cardId) return;
    try {
      await api.deleteVersion(cardId, v.id);
      setVersions((prev) => prev.filter((item) => item.id !== v.id));
      notify(`已删除快照 v${v.version_number}`);
    } catch (err) {
      notify(err instanceof Error ? err.message : "删除快照失败", "error");
    }
  };

  // Array helpers
  const moveGreeting = (idx: number, delta: number) => {
    if (!form) return;
    const next = [...form.alternate_greetings];
    const target = idx + delta;
    if (target < 0 || target >= next.length) return;
    [next[idx], next[target]] = [next[target], next[idx]];
    updateForm({ alternate_greetings: next });
  };

  const updateLoreEntry = (idx: number, patch: Partial<LorebookEntry>) => {
    if (!form) return;
    const entries = form.character_book.entries.map((entry, i) =>
      i === idx ? { ...entry, ...patch } : entry,
    );
    updateForm({ character_book: { ...form.character_book, entries } });
  };

  const moveLoreEntry = (idx: number, delta: number) => {
    if (!form) return;
    const entries = [...form.character_book.entries];
    const target = idx + delta;
    if (target < 0 || target >= entries.length) return;
    [entries[idx], entries[target]] = [entries[target], entries[idx]];
    updateForm({ character_book: { ...form.character_book, entries } });
    setExpandedLoreIdx(target);
  };

  const updateRegexScript = (idx: number, patch: Partial<RegexScript>) => {
    if (!form) return;
    const next = form.regex_scripts.map((r, i) => (i === idx ? { ...r, ...patch } : r));
    updateForm({ regex_scripts: next });
  };

  const moveRegexScript = (idx: number, delta: number) => {
    if (!form) return;
    const next = [...form.regex_scripts];
    const target = idx + delta;
    if (target < 0 || target >= next.length) return;
    [next[idx], next[target]] = [next[target], next[idx]];
    updateForm({ regex_scripts: next });
  };

  const regexTestOutput = (() => {
    if (!form) return "";
    let out = regexSample;
    for (const rule of form.regex_scripts) {
      if (rule.disabled || !rule.findRegex) continue;
      const re = parseRegexPattern(rule.findRegex);
      if (re) {
        out = out.replace(re, rule.replaceString);
      }
    }
    return out;
  })();

  if (loading || !card || !form) {
    return (
      <div className="flex h-64 items-center justify-center text-sm text-ink-muted">
        正在加载深度编辑器...
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* 顶部操作栏 */}
      <div className="cv-card-elevated sticky top-2 z-20 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-panel/95 px-5 py-3.5 backdrop-blur-md">
        <div className="flex min-w-0 items-center gap-3">
          <Button variant="ghost" size="sm" onClick={() => navigate("/vault")}>
            <ArrowLeft className="h-4 w-4" />
            返回仓库
          </Button>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="truncate text-lg font-bold text-ink">{form.name || card.name}</h1>
              <Badge tone="neutral">{card.source_format.toUpperCase()}</Badge>
              {dirty && <Badge tone="amber">未保存修改</Badge>}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            onClick={() => setAiModalOpen(true)}
            className="border-indigo-300 bg-indigo-50 text-indigo-700 hover:bg-indigo-100 dark:border-indigo-500/40 dark:bg-indigo-500/15 dark:text-indigo-200 dark:hover:bg-indigo-500/25"
          >
            <Sparkles className="h-4 w-4 text-indigo-500 dark:text-indigo-300" />
            AI 改卡助手
          </Button>
          <a
            href={`/api/cards/${card.id}/export?format=png`}
            className="inline-flex items-center gap-1.5 rounded-xl border border-line-strong bg-panel-subtle px-3 py-1.5 text-xs font-medium text-ink-secondary hover:bg-panel hover:text-ink"
          >
            <Download className="h-3.5 w-3.5" />
            导出 PNG
          </a>
          <a
            href={`/api/cards/${card.id}/export?format=json`}
            className="inline-flex items-center gap-1.5 rounded-xl border border-line-strong bg-panel-subtle px-3 py-1.5 text-xs font-medium text-ink-secondary hover:bg-panel hover:text-ink"
          >
            <FileCode2 className="h-3.5 w-3.5" />
            导出 JSON
          </a>
          <Button
            variant="secondary"
            disabled={saving}
            onClick={() => void handleSave(false)}
          >
            <Save className="h-4 w-4" />
            直接保存
          </Button>
          <Button
            variant="primary"
            disabled={saving}
            onClick={() => {
              setSaveAfterSnapshot(true);
              setSnapshotNote("");
              setSnapshotModalOpen(true);
            }}
          >
            <History className="h-4 w-4" />
            保存并创建新版本快照
          </Button>
        </div>
      </div>

      {/* 分页签 */}
      <div className="cv-card-elevated flex flex-wrap gap-2 rounded-2xl border border-line bg-panel p-1.5 text-sm">
        {[
          { key: "overview" as const, label: "概览与基础设定", icon: UserSquare2 },
          {
            key: "lorebook" as const,
            label: `内嵌世界书 (${form.character_book.entries.length})`,
            icon: BookOpen,
          },
          {
            key: "regex" as const,
            label: `正则脚本 (${form.regex_scripts.length})`,
            icon: Code2,
          },
          {
            key: "versions" as const,
            label: `版本历史 (${versions.length})`,
            icon: History,
          },
        ].map((item) => {
          const Icon = item.icon;
          const active = tab === item.key;
          return (
            <button
              key={item.key}
              onClick={() => setTab(item.key)}
              className={`flex items-center gap-2 rounded-xl px-4 py-2 font-medium transition-colors ${
                active
                  ? "bg-indigo-600 text-white"
                  : "text-ink-muted hover:bg-panel-subtle hover:text-ink"
              }`}
            >
              <Icon className="h-4 w-4" />
              {item.label}
            </button>
          );
        })}
      </div>

      {/* Tab 1: 概览与基础设定 */}
      {tab === "overview" && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[260px_1fr]">
          {/* 头像侧栏 */}
          <div className="cv-card-elevated space-y-4 rounded-2xl border border-line bg-panel p-4">
            <div className="relative flex aspect-[2/3] items-center justify-center overflow-hidden rounded-xl border border-line bg-slate-900">
              {card.avatar_url ? (
                <>
                  <img
                    src={`${card.avatar_url}${avatarBust ? `&t=${avatarBust}` : ""}`}
                    alt=""
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 h-full w-full scale-110 object-cover opacity-40 blur-xl"
                  />
                  <img
                    src={`${card.avatar_url}${avatarBust ? `&t=${avatarBust}` : ""}`}
                    alt={form.name}
                    className="relative z-[1] h-full w-full object-contain"
                  />
                </>
              ) : (
                <div className="flex h-full w-full items-center justify-center text-slate-400">
                  <UserSquare2 className="h-12 w-12" />
                </div>
              )}
            </div>
            <label className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl border border-line-strong bg-panel-subtle px-3 py-2 text-xs font-medium text-ink-secondary hover:bg-panel hover:text-ink">
              <Camera className="h-4 w-4" />
              更换角色头像
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={(e) => void handleAvatarUpload(e.target.files?.[0] ?? null)}
              />
            </label>

            <div>
              <label className="mb-1 block text-xs text-ink-muted">平台支持</label>
              <select
                value={form.platform_support}
                onChange={(e) =>
                  updateForm({ platform_support: e.target.value as PlatformSupport })
                }
                className="w-full rounded-xl border border-line-strong bg-inset px-3 py-2 text-sm text-ink"
              >
                <option value="both">双端通用</option>
                <option value="sillytavern">仅酒馆</option>
                <option value="rphub">仅 RP-Hub</option>
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs text-ink-muted">评分</label>
              <div className="flex h-10 items-center rounded-xl border border-line-strong bg-inset px-3">
                <StarRating
                  size="md"
                  value={form.rating}
                  onChange={(val) => updateForm({ rating: val })}
                />
              </div>
            </div>
          </div>

          {/* 设定字段 */}
          <div className="cv-card-elevated space-y-4 rounded-2xl border border-line bg-panel p-6">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-xs text-ink-muted">角色名称 *</label>
                <input
                  value={form.name}
                  onChange={(e) => updateForm({ name: e.target.value })}
                  className="w-full rounded-xl border border-line-strong bg-inset px-3 py-2 text-sm text-ink"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-ink-muted">作者 (Creator)</label>
                <input
                  value={form.creator}
                  onChange={(e) => updateForm({ creator: e.target.value })}
                  className="w-full rounded-xl border border-line-strong bg-inset px-3 py-2 text-sm text-ink"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-ink-muted">卡片版本号</label>
                <input
                  value={form.character_version}
                  onChange={(e) => updateForm({ character_version: e.target.value })}
                  placeholder="例如 1.0.0"
                  className="w-full rounded-xl border border-line-strong bg-inset px-3 py-2 text-sm text-ink"
                />
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs text-ink-muted">标签（逗号分隔）</label>
              <input
                value={form.tagsInput}
                onChange={(e) => updateForm({ tagsInput: e.target.value })}
                className="w-full rounded-xl border border-line-strong bg-inset px-3 py-2 text-sm text-ink"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs text-ink-muted">角色描述 (Description)</label>
              <textarea
                rows={6}
                value={form.description}
                onChange={(e) => updateForm({ description: e.target.value })}
                className="w-full rounded-xl border border-line-strong bg-inset p-3 text-sm text-ink"
              />
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs text-ink-muted">性格 (Personality)</label>
                <textarea
                  rows={4}
                  value={form.personality}
                  onChange={(e) => updateForm({ personality: e.target.value })}
                  className="w-full rounded-xl border border-line-strong bg-inset p-3 text-sm text-ink"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-ink-muted">场景 (Scenario)</label>
                <textarea
                  rows={4}
                  value={form.scenario}
                  onChange={(e) => updateForm({ scenario: e.target.value })}
                  className="w-full rounded-xl border border-line-strong bg-inset p-3 text-sm text-ink"
                />
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs text-ink-muted">主开场白 (First Message)</label>
              <textarea
                rows={5}
                value={form.first_mes}
                onChange={(e) => updateForm({ first_mes: e.target.value })}
                className="w-full rounded-xl border border-line-strong bg-inset p-3 text-sm text-ink"
              />
            </div>

            {/* 备用开场白 */}
            <div className="space-y-2 rounded-xl border border-line bg-inset p-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-ink-secondary">
                  备用开场白 ({form.alternate_greetings.length})
                </span>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() =>
                    updateForm({
                      alternate_greetings: [...form.alternate_greetings, ""],
                    })
                  }
                >
                  <Plus className="h-3.5 w-3.5" />
                  添加备用开场白
                </Button>
              </div>
              {form.alternate_greetings.map((greeting, idx) => (
                <div key={idx} className="space-y-1.5 rounded-xl border border-line bg-panel p-3">
                  <div className="flex items-center justify-between text-xs text-ink-muted">
                    <span>备用开场白 #{idx + 1}</span>
                    <div className="flex items-center gap-1">
                      <button
                        onClick={() => moveGreeting(idx, -1)}
                        disabled={idx === 0}
                        className="rounded p-1 hover:bg-panel-subtle disabled:opacity-30"
                      >
                        <ArrowUp className="h-3.5 w-3.5" />
                      </button>
                      <button
                        onClick={() => moveGreeting(idx, 1)}
                        disabled={idx === form.alternate_greetings.length - 1}
                        className="rounded p-1 hover:bg-panel-subtle disabled:opacity-30"
                      >
                        <ArrowDown className="h-3.5 w-3.5" />
                      </button>
                      <button
                        onClick={() =>
                          updateForm({
                            alternate_greetings: form.alternate_greetings.filter(
                              (_, i) => i !== idx,
                            ),
                          })
                        }
                        className="rounded p-1 text-rose-500 hover:bg-panel-subtle dark:text-rose-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                  <textarea
                    rows={3}
                    value={greeting}
                    onChange={(e) => {
                      const next = [...form.alternate_greetings];
                      next[idx] = e.target.value;
                      updateForm({ alternate_greetings: next });
                    }}
                    className="w-full rounded-lg border border-line-strong bg-inset p-2.5 text-xs text-ink"
                  />
                </div>
              ))}
            </div>

            <div>
              <label className="mb-1 block text-xs text-ink-muted">对话示例 (Message Example)</label>
              <textarea
                rows={4}
                value={form.mes_example}
                onChange={(e) => updateForm({ mes_example: e.target.value })}
                className="w-full rounded-xl border border-line-strong bg-inset p-3 font-mono text-xs text-ink"
              />
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs text-ink-muted">系统提示词 (System Prompt)</label>
                <textarea
                  rows={3}
                  value={form.system_prompt}
                  onChange={(e) => updateForm({ system_prompt: e.target.value })}
                  className="w-full rounded-xl border border-line-strong bg-inset p-3 text-xs text-ink"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-ink-muted">
                  历史后指令 (Post History Instructions)
                </label>
                <textarea
                  rows={3}
                  value={form.post_history_instructions}
                  onChange={(e) =>
                    updateForm({ post_history_instructions: e.target.value })
                  }
                  className="w-full rounded-xl border border-line-strong bg-inset p-3 text-xs text-ink"
                />
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs text-ink-muted">作者备注 (Creator Notes)</label>
              <textarea
                rows={3}
                value={form.creator_notes}
                onChange={(e) => updateForm({ creator_notes: e.target.value })}
                className="w-full rounded-xl border border-line-strong bg-inset p-3 text-xs text-ink"
              />
            </div>
          </div>
        </div>
      )}

      {/* Tab 2: 内嵌世界书 */}
      {tab === "lorebook" && (
        <div className="space-y-5">
          <div className="cv-card-elevated grid grid-cols-1 gap-4 rounded-2xl border border-line bg-panel p-5 sm:grid-cols-4">
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs text-ink-muted">世界书名称</label>
              <input
                value={form.character_book.name ?? ""}
                onChange={(e) =>
                  updateForm({
                    character_book: { ...form.character_book, name: e.target.value },
                  })
                }
                placeholder="例如 艾泽拉斯设定集"
                className="w-full rounded-xl border border-line-strong bg-inset px-3 py-2 text-sm text-ink"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-ink-muted">扫描深度 (Scan Depth)</label>
              <input
                type="number"
                value={form.character_book.scan_depth ?? 4}
                onChange={(e) =>
                  updateForm({
                    character_book: {
                      ...form.character_book,
                      scan_depth: Number(e.target.value),
                    },
                  })
                }
                className="w-full rounded-xl border border-line-strong bg-inset px-3 py-2 text-sm text-ink"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-ink-muted">Token 预算</label>
              <input
                type="number"
                value={form.character_book.token_budget ?? 500}
                onChange={(e) =>
                  updateForm({
                    character_book: {
                      ...form.character_book,
                      token_budget: Number(e.target.value),
                    },
                  })
                }
                className="w-full rounded-xl border border-line-strong bg-inset px-3 py-2 text-sm text-ink"
              />
            </div>
          </div>

          <div className="flex items-center justify-between">
            <span className="text-sm font-semibold text-ink">
              世界书条目 ({form.character_book.entries.length})
            </span>
            <Button
              variant="primary"
              size="sm"
              onClick={() => {
                const nextEntry: LorebookEntry = {
                  id: Date.now(),
                  keys: [],
                  secondary_keys: [],
                  comment: `新条目 #${form.character_book.entries.length + 1}`,
                  content: "",
                  constant: false,
                  selective: true,
                  insertion_order: 100,
                  enabled: true,
                  position: "before_char",
                };
                const nextIdx = form.character_book.entries.length;
                updateForm({
                  character_book: {
                    ...form.character_book,
                    entries: [...form.character_book.entries, nextEntry],
                  },
                });
                setExpandedLoreIdx(nextIdx);
              }}
            >
              <Plus className="h-4 w-4" />
              新增世界书条目
            </Button>
          </div>

          {form.character_book.entries.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-line-strong bg-panel/60 py-14 text-center text-sm text-ink-muted">
              当前角色卡暂无内嵌世界书条目，点击右上角添加。
            </div>
          ) : (
            <div className="space-y-3">
              {form.character_book.entries.map((entry, idx) => {
                const isOpen = expandedLoreIdx === idx;
                return (
                  <div
                    key={`${entry.id ?? idx}-${idx}`}
                    className="cv-card-elevated overflow-hidden rounded-2xl border border-line bg-panel"
                  >
                    <div
                      onClick={() => setExpandedLoreIdx(isOpen ? null : idx)}
                      className="flex cursor-pointer items-center justify-between gap-3 px-4 py-3 hover:bg-panel-subtle/60"
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <input
                          type="checkbox"
                          checked={entry.enabled !== false}
                          onClick={(e) => e.stopPropagation()}
                          onChange={(e) =>
                            updateLoreEntry(idx, { enabled: e.target.checked })
                          }
                          className="h-4 w-4 accent-indigo-500"
                        />
                        <span className="truncate text-sm font-medium text-ink">
                          {entry.comment || `条目 #${idx + 1}`}
                        </span>
                        {entry.constant ? (
                          <Badge tone="emerald">常驻注入</Badge>
                        ) : (
                          <Badge tone="indigo">
                            关键词 {entry.keys.length}
                          </Badge>
                        )}
                      </div>

                      <div
                        className="flex items-center gap-1"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          onClick={() => moveLoreEntry(idx, -1)}
                          disabled={idx === 0}
                          className="rounded p-1 text-ink-muted hover:bg-panel-subtle disabled:opacity-30"
                        >
                          <ArrowUp className="h-4 w-4" />
                        </button>
                        <button
                          onClick={() => moveLoreEntry(idx, 1)}
                          disabled={idx === form.character_book.entries.length - 1}
                          className="rounded p-1 text-ink-muted hover:bg-panel-subtle disabled:opacity-30"
                        >
                          <ArrowDown className="h-4 w-4" />
                        </button>
                        <button
                          onClick={() =>
                            updateForm({
                              character_book: {
                                ...form.character_book,
                                entries: form.character_book.entries.filter((_, i) => i !== idx),
                              },
                            })
                          }
                          className="rounded p-1 text-rose-500 hover:bg-panel-subtle dark:text-rose-400"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>

                    {isOpen && (
                      <div className="space-y-3 border-t border-line bg-inset p-4">
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                          <div>
                            <label className="mb-1 block text-xs text-ink-muted">
                              条目标题 / 备注
                            </label>
                            <input
                              value={entry.comment ?? ""}
                              onChange={(e) =>
                                updateLoreEntry(idx, { comment: e.target.value })
                              }
                              className="w-full rounded-xl border border-line-strong bg-panel px-3 py-1.5 text-xs text-ink"
                            />
                          </div>
                          <div>
                            <label className="mb-1 block text-xs text-ink-muted">
                              主关键词（逗号分隔）
                            </label>
                            <input
                              value={entry.keys.join(", ")}
                              onChange={(e) =>
                                updateLoreEntry(idx, {
                                  keys: e.target.value
                                    .split(",")
                                    .map((k) => k.trim())
                                    .filter(Boolean),
                                })
                              }
                              className="w-full rounded-xl border border-line-strong bg-panel px-3 py-1.5 text-xs text-ink"
                            />
                          </div>
                          <div>
                            <label className="mb-1 block text-xs text-ink-muted">
                              次关键词（逗号分隔）
                            </label>
                            <input
                              value={(entry.secondary_keys ?? []).join(", ")}
                              onChange={(e) =>
                                updateLoreEntry(idx, {
                                  secondary_keys: e.target.value
                                    .split(",")
                                    .map((k) => k.trim())
                                    .filter(Boolean),
                                })
                              }
                              className="w-full rounded-xl border border-line-strong bg-panel px-3 py-1.5 text-xs text-ink"
                            />
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-4 text-xs text-ink-secondary">
                          <label className="flex items-center gap-1.5">
                            <input
                              type="checkbox"
                              checked={Boolean(entry.constant)}
                              onChange={(e) =>
                                updateLoreEntry(idx, { constant: e.target.checked })
                              }
                              className="accent-indigo-500"
                            />
                            常驻激活 (Constant)
                          </label>
                          <label className="flex items-center gap-1.5">
                            <input
                              type="checkbox"
                              checked={entry.selective !== false}
                              onChange={(e) =>
                                updateLoreEntry(idx, { selective: e.target.checked })
                              }
                              className="accent-indigo-500"
                            />
                            选择性匹配 (Selective)
                          </label>
                          <div className="flex items-center gap-2">
                            <span className="text-ink-muted">插入位置:</span>
                            <select
                              value={entry.position ?? "before_char"}
                              onChange={(e) =>
                                updateLoreEntry(idx, { position: e.target.value })
                              }
                              className="rounded-lg border border-line-strong bg-panel px-2 py-1 text-xs text-ink"
                            >
                              <option value="before_char">角色定义前</option>
                              <option value="after_char">角色定义后</option>
                            </select>
                          </div>
                          <div className="flex items-center gap-2">
                            <span className="text-ink-muted">优先级:</span>
                            <input
                              type="number"
                              value={entry.insertion_order ?? 100}
                              onChange={(e) =>
                                updateLoreEntry(idx, {
                                  insertion_order: Number(e.target.value),
                                })
                              }
                              className="w-20 rounded-lg border border-line-strong bg-panel px-2 py-1 text-xs text-ink"
                            />
                          </div>
                        </div>

                        <div>
                          <label className="mb-1 block text-xs text-ink-muted">条目内容</label>
                          <textarea
                            rows={4}
                            value={entry.content}
                            onChange={(e) =>
                              updateLoreEntry(idx, { content: e.target.value })
                            }
                            className="w-full rounded-xl border border-line-strong bg-panel p-3 text-xs text-ink"
                          />
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Tab 3: 正则脚本 */}
      {tab === "regex" && (
        <div className="space-y-6">
          <div className="flex items-center justify-between">
            <span className="text-sm font-semibold text-ink">
              绑定正则规则 ({form.regex_scripts.length})
            </span>
            <Button
              variant="primary"
              size="sm"
              onClick={() =>
                updateForm({
                  regex_scripts: [
                    ...form.regex_scripts,
                    {
                      id: `regex_${Date.now()}`,
                      scriptName: `规则 #${form.regex_scripts.length + 1}`,
                      findRegex: "",
                      replaceString: "",
                      placement: [2],
                      disabled: false,
                      markdownOnly: false,
                      promptOnly: false,
                      runOnEdit: false,
                    },
                  ],
                })
              }
            >
              <Plus className="h-4 w-4" />
              新增正则脚本
            </Button>
          </div>

          {form.regex_scripts.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-line-strong bg-panel/60 py-14 text-center text-sm text-ink-muted">
              当前角色卡暂无绑定正则规则，点击右上角添加。
            </div>
          ) : (
            <div className="space-y-4">
              {form.regex_scripts.map((rule, idx) => {
                const togglePlacement = (code: number) => {
                  const exists = rule.placement.includes(code);
                  const next = exists
                    ? rule.placement.filter((p) => p !== code)
                    : [...rule.placement, code];
                  updateRegexScript(idx, { placement: next });
                };

                return (
                  <div
                    key={rule.id}
                    className="cv-card-elevated space-y-3 rounded-2xl border border-line bg-panel p-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-3">
                        <label className="flex items-center gap-1.5 text-xs text-ink-secondary">
                          <input
                            type="checkbox"
                            checked={!rule.disabled}
                            onChange={(e) =>
                              updateRegexScript(idx, { disabled: !e.target.checked })
                            }
                            className="h-4 w-4 accent-indigo-500"
                          />
                          启用
                        </label>
                        <input
                          value={rule.scriptName}
                          onChange={(e) =>
                            updateRegexScript(idx, { scriptName: e.target.value })
                          }
                          className="rounded-lg border border-line-strong bg-inset px-3 py-1 text-sm font-medium text-ink"
                        />
                      </div>

                      <div className="flex items-center gap-1">
                        <button
                          onClick={() => moveRegexScript(idx, -1)}
                          disabled={idx === 0}
                          className="rounded p-1 text-ink-muted hover:bg-panel-subtle disabled:opacity-30"
                        >
                          <ArrowUp className="h-4 w-4" />
                        </button>
                        <button
                          onClick={() => moveRegexScript(idx, 1)}
                          disabled={idx === form.regex_scripts.length - 1}
                          className="rounded p-1 text-ink-muted hover:bg-panel-subtle disabled:opacity-30"
                        >
                          <ArrowDown className="h-4 w-4" />
                        </button>
                        <button
                          onClick={() =>
                            updateForm({
                              regex_scripts: form.regex_scripts.filter((_, i) => i !== idx),
                            })
                          }
                          className="rounded p-1 text-rose-500 hover:bg-panel-subtle dark:text-rose-400"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                      <div>
                        <label className="mb-1 block text-xs text-ink-muted">
                          匹配正则 (Find Regex)
                        </label>
                        <input
                          value={rule.findRegex}
                          onChange={(e) =>
                            updateRegexScript(idx, { findRegex: e.target.value })
                          }
                          placeholder="/<thought>[\s\S]*?<\/thought>/g"
                          className="w-full rounded-xl border border-line-strong bg-inset px-3 py-2 font-mono text-xs text-ink"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-xs text-ink-muted">
                          替换为 (Replace With)
                        </label>
                        <input
                          value={rule.replaceString}
                          onChange={(e) =>
                            updateRegexScript(idx, { replaceString: e.target.value })
                          }
                          className="w-full rounded-xl border border-line-strong bg-inset px-3 py-2 font-mono text-xs text-ink"
                        />
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-4 text-xs text-ink-secondary">
                      <span className="text-ink-muted">作用范围:</span>
                      {[
                        { code: 1, label: "用户输入" },
                        { code: 2, label: "AI 输出" },
                        { code: 3, label: "快捷命令" },
                        { code: 5, label: "世界信息" },
                      ].map((p) => (
                        <label key={p.code} className="flex items-center gap-1.5">
                          <input
                            type="checkbox"
                            checked={rule.placement.includes(p.code)}
                            onChange={() => togglePlacement(p.code)}
                            className="accent-indigo-500"
                          />
                          {p.label}
                        </label>
                      ))}
                      <span className="text-line-strong">|</span>
                      <label className="flex items-center gap-1.5">
                        <input
                          type="checkbox"
                          checked={Boolean(rule.markdownOnly)}
                          onChange={(e) =>
                            updateRegexScript(idx, { markdownOnly: e.target.checked })
                          }
                          className="accent-indigo-500"
                        />
                        仅展示 (Markdown Only)
                      </label>
                      <label className="flex items-center gap-1.5">
                        <input
                          type="checkbox"
                          checked={Boolean(rule.promptOnly)}
                          onChange={(e) =>
                            updateRegexScript(idx, { promptOnly: e.target.checked })
                          }
                          className="accent-indigo-500"
                        />
                        仅提示词 (Prompt Only)
                      </label>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* 实时测试区 */}
          <div className="cv-card-elevated rounded-2xl border border-line bg-panel p-5">
            <h3 className="mb-3 text-sm font-semibold text-ink">正则实时预览测试台</h3>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs text-ink-muted">输入测试文本</label>
                <textarea
                  rows={4}
                  value={regexSample}
                  onChange={(e) => setRegexSample(e.target.value)}
                  className="w-full rounded-xl border border-line-strong bg-inset p-3 font-mono text-xs text-ink"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-ink-muted">
                  按当前已启用规则依次替换结果
                </label>
                <textarea
                  rows={4}
                  readOnly
                  value={regexTestOutput}
                  className="w-full rounded-xl border border-line bg-inset p-3 font-mono text-xs text-emerald-700 dark:text-emerald-300"
                />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Tab 4: 版本历史 */}
      {tab === "versions" && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <p className="text-xs text-ink-muted">
              回退到任意历史版本前，系统都会自动为当前最新状态创建一个保护性快照。
            </p>
            <Button
              variant="primary"
              size="sm"
              onClick={() => {
                setSaveAfterSnapshot(false);
                setSnapshotNote("");
                setSnapshotModalOpen(true);
              }}
            >
              <Plus className="h-4 w-4" />
              新建命名快照
            </Button>
          </div>

          <div className="space-y-3">
            {versions.map((v) => (
              <div
                key={v.id}
                className="cv-card-elevated flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-line bg-panel p-4"
              >
                <div className="flex min-w-0 items-center gap-3">
                  {v.avatar_url ? (
                    <img
                      src={v.avatar_url}
                      alt={`v${v.version_number}`}
                      className="h-12 w-10 rounded-lg border border-line object-cover"
                    />
                  ) : (
                    <div className="flex h-12 w-10 items-center justify-center rounded-lg bg-panel-subtle text-ink-muted">
                      <UserSquare2 className="h-5 w-5" />
                    </div>
                  )}
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <Badge tone="indigo">v{v.version_number}</Badge>
                      <span className="truncate font-semibold text-ink">{v.name}</span>
                      <span className="text-xs text-ink-muted">· {v.note}</span>
                    </div>
                    <div className="mt-1 text-xs text-ink-faint">
                      创建于 {formatDateTime(v.created_at)} · 世界书 {v.lorebook_count} · 正则{" "}
                      {v.regex_count}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => void handleInspectVersion(v)}
                  >
                    <Eye className="h-3.5 w-3.5" />
                    查看快照
                  </Button>
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={() => setRestoreTarget(v)}
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    一键回退
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={versions.length <= 1}
                    onClick={() => void handleDeleteVersion(v)}
                    title={versions.length <= 1 ? "保留至少 1 个版本快照" : "删除快照"}
                  >
                    <Trash2 className="h-3.5 w-3.5 text-rose-500 dark:text-rose-400" />
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 创建快照弹窗 */}
      <Modal
        open={snapshotModalOpen}
        onClose={() => setSnapshotModalOpen(false)}
        title={saveAfterSnapshot ? "保存当前编辑并创建版本快照" : "为当前已保存状态新建快照"}
        maxWidth="max-w-md"
      >
        <div className="space-y-4">
          <div>
            <label className="mb-1 block text-xs text-ink-muted">版本备注（可选）</label>
            <input
              value={snapshotNote}
              onChange={(e) => setSnapshotNote(e.target.value)}
              placeholder="例如：扩写世界书第2章、调整开场白语气"
              className="w-full rounded-xl border border-line-strong bg-inset px-3 py-2 text-sm text-ink"
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setSnapshotModalOpen(false)}>
              取消
            </Button>
            <Button variant="primary" onClick={() => void handleCreateManualSnapshot()}>
              确认创建
            </Button>
          </div>
        </div>
      </Modal>

      {/* 快照 JSON 预览弹窗 */}
      <Modal
        open={previewVersion !== null}
        onClose={() => setPreviewVersion(null)}
        title={previewVersion ? `快照预览 · v${previewVersion.version_number}` : ""}
        subtitle={previewVersion?.note}
        maxWidth="max-w-3xl"
      >
        {previewVersion && (
          <pre className="max-h-[60vh] overflow-auto rounded-xl border border-line bg-inset p-4 font-mono text-xs text-ink-secondary">
            {JSON.stringify(previewVersion.snapshot_data, null, 2)}
          </pre>
        )}
      </Modal>

      {/* 一键回退确认弹窗 */}
      <ConfirmDialog
        open={restoreTarget !== null}
        title={`确认回退至 v${restoreTarget?.version_number ?? ""}？`}
        description="系统会在回退前自动将当前最新角色卡内容保存为一条防误操作快照，随后恢复历史版本的数据、标签与封面。"
        confirmText="确认回退"
        danger={false}
        loading={restoring}
        onConfirm={() => void handleConfirmRestore()}
        onCancel={() => setRestoreTarget(null)}
      />

      {/* AI 辅助改卡弹窗 */}
      <AIAssistModal
        open={aiModalOpen}
        onClose={() => setAiModalOpen(false)}
        cardId={card.id}
        defaultScope={tab === "lorebook" ? "lorebook" : tab === "regex" ? "regex" : "overview"}
        currentDraft={{
          name: form.name,
          description: form.description,
          personality: form.personality,
          scenario: form.scenario,
          first_mes: form.first_mes,
          alternate_greetings: form.alternate_greetings,
          mes_example: form.mes_example,
          creator_notes: form.creator_notes,
          system_prompt: form.system_prompt,
          post_history_instructions: form.post_history_instructions,
          tags: form.tagsInput
            .split(",")
            .map((t) => t.trim())
            .filter(Boolean),
          character_book: form.character_book,
          regex_scripts: form.regex_scripts,
        }}
        onApplied={(res) => {
          setCard(res.card);
          setForm(buildFormState(res.card));
          setDirty(false);
          if (cardId) {
            api.listVersions(cardId).then(setVersions).catch(() => {});
          }
        }}
      />
    </div>
  );
}
