import type {
  AIApplyResponse,
  AIAssistResponse,
  AIConfigItem,
  AIModelsResponse,
  AIProviderType,
  AIScope,
  AITestResponse,
  BackupHistoryItem,
  BackupInspectResponse,
  BackupRestoreResponse,
  BatchActionResponse,
  BatchImportResponse,
  CardContentUpdate,
  CardDetail,
  CardListResponse,
  CardVersionDetail,
  CardVersionItem,
  DashboardStats,
  GachaDrawRequest,
  GachaDrawResponse,
  GlobalPromptItem,
  PlatformSupport,
  PresetBatchImportResponse,
  PresetDetail,
  PresetListResponse,
  RestoreVersionResponse,
  SyncAutoResponse,
  SyncDeployResponse,
  SyncOverviewResponse,
  SyncPullResponse,
  SyncRemoveResponse,
  SyncTargetConfig,
  SyncTargetType,
  SyncTestResponse,
  TagItem,
} from "@/types";

async function request<T>(url: string, init?: RequestInit, timeoutMs = 45000): Promise<T> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  let res: Response;
  try {
    res = await fetch(url, { ...init, signal: init?.signal ?? controller.signal });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      throw new Error("请求超时，请检查后端服务或目标节点连通性");
    }
    throw err;
  } finally {
    window.clearTimeout(timer);
  }
  if (!res.ok) {
    let message = `请求失败 (${res.status})`;
    try {
      const data = await res.json();
      if (typeof data?.detail === "string") {
        message = data.detail;
      }
    } catch {
      // ignore json parse error
    }
    throw new Error(message);
  }
  return (await res.json()) as T;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function formatDateTime(iso: string | null): string {
  if (!iso) return "从未";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function getThumbUrl(
  card: { thumb_url?: string | null; avatar_url?: string | null },
  width: 240 | 480 | 720 = 480,
): string | null {
  if (card.thumb_url) {
    if (/[?&]w=\d+/.test(card.thumb_url)) {
      return card.thumb_url.replace(/([?&]w=)\d+/, `$1${width}`);
    }
    const sep = card.thumb_url.includes("?") ? "&" : "?";
    return `${card.thumb_url}${sep}w=${width}`;
  }
  return card.avatar_url ?? null;
}

export const api = {
  getDashboardStats: () => request<DashboardStats>("/api/dashboard/stats"),

  getTrashCount: () => request<{ trash_count: number }>("/api/trash/count"),

  cardRevision: () => request<{ revision: string }>("/api/cards/revision"),
  listCards: (params: {
    platform_support?: string;
    deployed_to?: string;
    tags?: string[];
    tag_mode?: "and" | "or";
    min_rating?: number | null;
    max_rating?: number | null;
    q?: string;
    sort_by?: string;
    sort_order?: string;
    page?: number;
    page_size?: number;
  }) => {
    const qs = new URLSearchParams();
    if (params.platform_support && params.platform_support !== "all") {
      qs.set("platform_support", params.platform_support);
    }
    if (params.deployed_to && params.deployed_to !== "all") {
      qs.set("deployed_to", params.deployed_to);
    }
    for (const t of params.tags ?? []) {
      qs.append("tags", t);
    }
    if (params.tag_mode) qs.set("tag_mode", params.tag_mode);
    if (params.min_rating !== undefined && params.min_rating !== null && params.min_rating > 0) {
      qs.set("min_rating", String(params.min_rating));
    }
    if (params.max_rating !== undefined && params.max_rating !== null) {
      qs.set("max_rating", String(params.max_rating));
    }
    if (params.q?.trim()) qs.set("q", params.q.trim());
    if (params.sort_by) qs.set("sort_by", params.sort_by);
    if (params.sort_order) qs.set("sort_order", params.sort_order);
    if (params.page) qs.set("page", String(params.page));
    if (params.page_size) qs.set("page_size", String(params.page_size));
    return request<CardListResponse>(`/api/cards?${qs.toString()}`);
  },

  importCards: (files: File[], platformSupport: PlatformSupport, extraTags: string) => {
    const form = new FormData();
    for (const file of files) {
      form.append("files", file);
    }
    form.append("platform_support", platformSupport);
    form.append("extra_tags", extraTags);
    return request<BatchImportResponse>("/api/cards/import", {
      method: "POST",
      body: form,
    });
  },

  getCard: (id: string) => request<CardDetail>(`/api/cards/${id}`),

  updateCard: (
    id: string,
    payload: {
      name?: string;
      platform_support?: PlatformSupport;
      rating?: number;
      tags?: string[];
    },
  ) =>
    request<CardDetail>(`/api/cards/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),

  deleteCard: (id: string) =>
    request<BatchActionResponse>(`/api/cards/${id}`, { method: "DELETE" }),

  batchDeleteCards: (cardIds: string[]) =>
    request<BatchActionResponse>("/api/cards/batch-delete", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ card_ids: cardIds }),
    }),

  listTrash: (q = "") => {
    const qs = new URLSearchParams();
    if (q.trim()) qs.set("q", q.trim());
    return request<CardListResponse>(`/api/trash?${qs.toString()}`);
  },

  restoreTrash: (cardIds: string[]) =>
    request<BatchActionResponse>("/api/trash/restore", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ card_ids: cardIds }),
    }),

  permanentDeleteTrash: (cardIds: string[]) =>
    request<BatchActionResponse>("/api/trash/permanent-delete", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ card_ids: cardIds }),
    }),

  emptyTrash: () =>
    request<BatchActionResponse>("/api/trash/empty", { method: "POST" }),

  listTags: () => request<TagItem[]>("/api/tags"),

  createTag: (name: string, color?: string) =>
    request<TagItem>("/api/tags", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, color: color || null }),
    }),

  updateTag: (id: number, payload: { name?: string; color?: string }) =>
    request<TagItem>(`/api/tags/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),

  deleteTag: (id: number) =>
    request<{ deleted: boolean }>(`/api/tags/${id}`, { method: "DELETE" }),

  listPresets: (params: {
    platform?: string;
    category?: string;
    tag?: string;
    q?: string;
  }) => {
    const qs = new URLSearchParams();
    if (params.platform && params.platform !== "all") qs.set("platform", params.platform);
    if (params.category && params.category !== "all") qs.set("category", params.category);
    if (params.tag?.trim()) qs.set("tag", params.tag.trim());
    if (params.q?.trim()) qs.set("q", params.q.trim());
    return request<PresetListResponse>(`/api/presets?${qs.toString()}`);
  },

  importPresets: (
    files: File[],
    platform: PlatformSupport,
    category: string,
    extraTags: string,
  ) => {
    const form = new FormData();
    for (const f of files) {
      form.append("files", f);
    }
    form.append("platform", platform);
    form.append("category", category);
    form.append("extra_tags", extraTags);
    return request<PresetBatchImportResponse>("/api/presets/import", {
      method: "POST",
      body: form,
    });
  },

  getPreset: (id: string) => request<PresetDetail>(`/api/presets/${id}`),

  updatePreset: (
    id: string,
    payload: {
      name?: string;
      platform?: PlatformSupport;
      category?: string;
      description?: string;
      tags?: string[];
      content?: Record<string, unknown>;
    },
  ) =>
    request<PresetDetail>(`/api/presets/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),

  deletePreset: (id: string) =>
    request<BatchActionResponse>(`/api/presets/${id}`, { method: "DELETE" }),

  batchDeletePresets: (presetIds: string[]) =>
    request<BatchActionResponse>("/api/presets/batch-delete", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ preset_ids: presetIds }),
    }),

  saveCardContent: (id: string, payload: CardContentUpdate) =>
    request<CardDetail>(`/api/cards/${id}/content`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),

  uploadCardAvatar: (id: string, file: File) => {
    const form = new FormData();
    form.append("file", file);
    return request<CardDetail>(`/api/cards/${id}/avatar`, {
      method: "POST",
      body: form,
    });
  },

  listVersions: (cardId: string) =>
    request<CardVersionItem[]>(`/api/cards/${cardId}/versions`),

  createVersion: (cardId: string, note: string) =>
    request<CardVersionItem>(`/api/cards/${cardId}/versions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ note }),
    }),

  getVersion: (cardId: string, versionId: string) =>
    request<CardVersionDetail>(`/api/cards/${cardId}/versions/${versionId}`),

  restoreVersion: (cardId: string, versionId: string) =>
    request<RestoreVersionResponse>(
      `/api/cards/${cardId}/versions/${versionId}/restore`,
      { method: "POST" },
    ),

  deleteVersion: (cardId: string, versionId: string) =>
    request<{ deleted: boolean }>(`/api/cards/${cardId}/versions/${versionId}`, {
      method: "DELETE",
    }),

  drawGacha: (payload: GachaDrawRequest) =>
    request<GachaDrawResponse>("/api/gacha/draw", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),

  inspectBackup: (file: File) => {
    const form = new FormData();
    form.append("file", file);
    return request<BackupInspectResponse>("/api/backup/inspect", {
      method: "POST",
      body: form,
    });
  },

  restoreBackup: (file: File) => {
    const form = new FormData();
    form.append("file", file);
    return request<BackupRestoreResponse>("/api/backup/restore", {
      method: "POST",
      body: form,
    });
  },

  listBackupHistory: () => request<BackupHistoryItem[]>("/api/backup/history"),

  deleteBackupFile: (filename: string) =>
    request<{ deleted: boolean }>(`/api/backup/history/${encodeURIComponent(filename)}`, {
      method: "DELETE",
    }),

  getSyncOverview: () => request<SyncOverviewResponse>("/api/sync/overview"),

  rotateSyncApiKey: () =>
    request<{ api_key: string }>("/api/sync/api-key/rotate", { method: "POST" }),

  updateSyncTarget: (
    targetType: SyncTargetType,
    payload: { name?: string; endpoint_url?: string; api_key?: string },
  ) =>
    request<SyncTargetConfig>(`/api/sync/targets/${targetType}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),

  testSyncTarget: (targetType: SyncTargetType) =>
    request<SyncTestResponse>(`/api/sync/targets/${targetType}/test`, {
      method: "POST",
    }),

  deployCards: (targetType: SyncTargetType, cardIds: string[]) =>
    request<SyncDeployResponse>("/api/sync/deploy", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ target_type: targetType, card_ids: cardIds }),
    }),

  removeDeployedCards: (
    targetType: SyncTargetType,
    cardIds: string[],
    alsoTrash = false,
  ) =>
    request<SyncRemoveResponse>("/api/sync/remove", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        target_type: targetType,
        card_ids: cardIds,
        also_trash: alsoTrash,
      }),
    }),

  pullFromTarget: (targetType: SyncTargetType) =>
    request<SyncPullResponse>(`/api/sync/pull/${targetType}`, {
      method: "POST",
    }),

  autoSyncTargets: (forceSt = false) =>
    request<SyncAutoResponse>(`/api/sync/auto-sync?force_st=${forceSt ? "true" : "false"}`, {
      method: "POST",
    }),

  listAIConfigs: () => request<AIConfigItem[]>("/api/ai/configs"),

  createAIConfig: (payload: {
    name: string;
    provider: AIProviderType;
    base_url: string;
    api_key: string;
    model: string;
    global_prompts?: GlobalPromptItem[];
    is_default?: boolean;
  }) =>
    request<AIConfigItem>("/api/ai/configs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),

  updateAIConfig: (
    id: string,
    payload: {
      name?: string;
      provider?: AIProviderType;
      base_url?: string;
      api_key?: string;
      model?: string;
      global_prompts?: GlobalPromptItem[];
      is_default?: boolean;
    },
  ) =>
    request<AIConfigItem>(`/api/ai/configs/${id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),

  deleteAIConfig: (id: string) =>
    request<{ deleted: boolean }>(`/api/ai/configs/${id}`, { method: "DELETE" }),

  fetchAIModels: (payload: {
    config_id?: string;
    provider?: AIProviderType;
    base_url?: string;
    api_key?: string;
  }) =>
    request<AIModelsResponse>("/api/ai/models/fetch", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),

  testAIConfig: (id: string) =>
    request<AITestResponse>(`/api/ai/configs/${id}/test`, { method: "POST" }),

  runAIAssist: (payload: {
    card_id: string;
    config_id?: string;
    scope: AIScope;
    instruction: string;
    global_prompt_ids?: string[];
    current_draft?: Record<string, unknown>;
  }) =>
    request<AIAssistResponse>("/api/ai/assist", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),

  applyAIChanges: (payload: {
    card_id: string;
    proposed_changes: Record<string, unknown>;
    instruction?: string;
    summary?: string;
  }) =>
    request<AIApplyResponse>("/api/ai/apply", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),
};

export const SYNC_COMPLETED_EVENT = "cardvault:sync-completed";

let activeAutoSyncPromise: Promise<SyncAutoResponse | null> | null = null;
let lastAutoSyncCompletedAt = 0;

export async function triggerAutoSync(options?: {
  force?: boolean;
  forceSt?: boolean;
  cooldownMs?: number;
}): Promise<SyncAutoResponse | null> {
  const force = options?.force ?? false;
  const forceSt = options?.forceSt ?? false;
  const cooldownMs = options?.cooldownMs ?? 8000;

  if (activeAutoSyncPromise) {
    return activeAutoSyncPromise;
  }
  if (!force && Date.now() - lastAutoSyncCompletedAt < cooldownMs) {
    return null;
  }

  activeAutoSyncPromise = (async () => {
    try {
      const res = await api.autoSyncTargets(forceSt);
      lastAutoSyncCompletedAt = Date.now();
      window.dispatchEvent(
        new CustomEvent<SyncAutoResponse>(SYNC_COMPLETED_EVENT, { detail: res }),
      );
      return res;
    } catch {
      return null;
    } finally {
      activeAutoSyncPromise = null;
    }
  })();

  return activeAutoSyncPromise;
}
