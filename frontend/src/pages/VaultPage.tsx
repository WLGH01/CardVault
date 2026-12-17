import { memo, useRef, useCallback, useEffect, useState, type DragEvent } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { AnimatePresence, motion } from "framer-motion";
import {
  BookOpen,
  Check,
  CheckSquare,
  ChevronDown,
  ChevronUp,
  Download,
  Edit3,
  FileCode2,
  Maximize2,
  Minimize2,
  Plus,
  Search,
  Send,
  Square,
  Star,
  Tag as TagIcon,
  Trash2,
  Upload,
  UserSquare2,
  X,
} from "lucide-react";
import { SYNC_COMPLETED_EVENT, api, formatBytes, formatDateTime, getThumbUrl } from "@/api/client";
import type {
  CardDetail,
  CardSummary,
  ImportFileResult,
  PlatformSupport,
  TagItem,
} from "@/types";
import { Badge, platformLabel } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Modal } from "@/components/ui/Modal";
import { PosterGridSkeleton } from "@/components/ui/Skeleton";
import { StarRating } from "@/components/ui/StarRating";
import { useToast } from "@/components/ui/Toast";
import { useDebounce } from "@/hooks/useDebounce";

interface VaultPageProps {
  onTrashChange?: (count: number) => void;
}

type ImageFitMode = "contain" | "cover";
type PosterSize = "compact" | "medium" | "large";

const GRID_CLASSES: Record<PosterSize, string> = {
  compact: "grid grid-cols-2 gap-3.5 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 2xl:grid-cols-7",
  medium: "grid grid-cols-2 gap-3 sm:grid-cols-[repeat(auto-fill,minmax(190px,1fr))] sm:gap-4",
  large: "grid grid-cols-1 gap-5 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-4",
};

function getCardInner(detail: CardDetail): Record<string, unknown> {
  const d = detail.card_data?.data;
  if (d && typeof d === "object" && !Array.isArray(d)) {
    return d as Record<string, unknown>;
  }
  return detail.card_data ?? {};
}

interface VaultPosterCardProps {
  card: CardSummary;
  checked: boolean;
  fitMode: ImageFitMode;
  thumbWidth: 240 | 480;
  onToggleSelect: (id: string) => void;
  onOpenDetail: (id: string) => void;
  onEdit: (id: string) => void;
  onDelete: (id: string) => void;
  onTagClick: (tagName: string) => void;
}

const VaultPosterCard = memo(function VaultPosterCard({
  card,
  checked,
  fitMode,
  thumbWidth,
  onToggleSelect,
  onOpenDetail,
  onEdit,
  onDelete,
  onTagClick,
}: VaultPosterCardProps) {
  const imgSrc = getThumbUrl(card, thumbWidth);
  const pInfo = platformLabel(card.platform_support);

  return (
    <div
      onClick={() => onOpenDetail(card.id)}
      className={`cv-card-tile cv-card-elevated group relative aspect-[2/3] cursor-pointer overflow-hidden rounded-2xl border bg-gradient-to-b from-slate-800/85 via-slate-900 to-slate-950 transition-all duration-200 hover:-translate-y-1 ${
        checked
          ? "border-indigo-500 ring-2 ring-indigo-500/80 shadow-lg shadow-indigo-500/20"
          : "border-line hover:border-indigo-400/70"
      }`}
    >
      {/* 完整展示角色卡图片 */}
      {imgSrc ? (
        <img
          src={imgSrc}
          alt={card.name}
          loading="lazy"
          decoding="async"
          className={`relative z-[1] h-full w-full transition-transform duration-300 group-hover:scale-[1.03] ${
            fitMode === "contain" ? "object-contain p-0.5" : "object-cover object-top"
          }`}
        />
      ) : (
        <div className="flex h-full w-full flex-col items-center justify-center bg-gradient-to-br from-slate-800 via-slate-900 to-indigo-950 text-slate-400">
          <UserSquare2 className="h-14 w-14 opacity-60" />
          <span className="mt-2 rounded-full bg-white/10 px-2.5 py-0.5 text-[11px] text-slate-300">
            {card.source_format.toUpperCase()}
          </span>
        </div>
      )}

      {/* 顶部微暗渐变保证角标清晰 */}
      <div className="pointer-events-none absolute inset-x-0 top-0 z-[2] h-16 bg-gradient-to-b from-black/55 via-black/15 to-transparent" />

      {/* 左上角：大号勾选框 */}
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onToggleSelect(card.id);
        }}
        title={checked ? "取消选择" : "选择卡片"}
        className={`absolute left-2.5 top-2.5 z-[4] flex h-7 w-7 items-center justify-center rounded-xl border transition-all ${
          checked
            ? "border-indigo-400 bg-indigo-600 text-white shadow-md shadow-indigo-600/40"
            : "border-white/35 bg-black/55 text-transparent opacity-0 group-hover:opacity-100 hover:border-white/70"
        }`}
      >
        <Check className="h-4 w-4 stroke-[2.5]" />
      </button>

      {/* 右上角：平台状态点 + 悬停快捷操作 */}
      <div className="absolute right-2.5 top-2.5 z-[4] flex items-center gap-1">
        <div className="flex items-center gap-1 rounded-full border border-white/15 bg-black/60 px-2 py-0.5 text-[10px] font-medium text-white/90 group-hover:hidden">
          <span>{pInfo.label}</span>
          {card.deployed_targets.includes("sillytavern") && (
            <span className="h-1.5 w-1.5 rounded-full bg-amber-400" title="已部署至酒馆" />
          )}
          {card.deployed_targets.includes("rphub") && (
            <span className="h-1.5 w-1.5 rounded-full bg-cyan-400" title="已部署至 RP-Hub" />
          )}
        </div>

        <div
          className="hidden items-center gap-1 rounded-xl border border-white/20 bg-slate-950/80 p-1 group-hover:flex"
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            onClick={() => onEdit(card.id)}
            className="rounded-lg p-1.5 text-white/85 transition-colors hover:bg-white/15 hover:text-indigo-300"
            title="深度编辑"
          >
            <Edit3 className="h-3.5 w-3.5" />
          </button>
          <a
            href={`/api/cards/${card.id}/export?format=png`}
            className="rounded-lg p-1.5 text-white/85 transition-colors hover:bg-white/15 hover:text-emerald-300"
            title="无损导出 PNG"
          >
            <Download className="h-3.5 w-3.5" />
          </a>
          <button
            type="button"
            onClick={() => onDelete(card.id)}
            className="rounded-lg p-1.5 text-white/85 transition-colors hover:bg-rose-500/30 hover:text-rose-300"
            title="移入回收站"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* 底部悬浮名称与极简元信息（渐变遮罩确保任何背景均清晰） */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 z-[3] bg-gradient-to-t from-black/92 via-black/55 to-transparent px-3 pb-3 pt-16">
        <h3 className="truncate text-[15px] font-bold tracking-tight text-white drop-shadow-[0_1px_3px_rgba(0,0,0,0.95)]">
          {card.name}
        </h3>

        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
          {card.rating > 0 && (
            <span className="inline-flex items-center gap-0.5 rounded-md bg-amber-500/25 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300">
              <Star className="h-2.5 w-2.5 fill-amber-400 text-amber-400" />
              {card.rating.toFixed(1)}
            </span>
          )}
          {card.lorebook_count > 0 && (
            <span className="inline-flex items-center gap-0.5 rounded-md bg-slate-900/75 px-1.5 py-0.5 text-[10px] text-white/90">
              <BookOpen className="h-2.5 w-2.5" />
              {card.lorebook_count}
            </span>
          )}
          {card.tags.slice(0, 2).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onTagClick(t.name);
              }}
              className="pointer-events-auto max-w-[88px] truncate rounded-md bg-slate-900/75 px-1.5 py-0.5 text-[10px] text-white/90 transition-colors hover:bg-indigo-500/75"
            >
              #{t.name}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
});

export function VaultPage({ onTrashChange }: VaultPageProps) {
  const [searchParams, setSearchParams] = useSearchParams();
  const initialTag = searchParams.get("tag");

  const [cards, setCards] = useState<CardSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [allTags, setAllTags] = useState<TagItem[]>([]);
  const [loading, setLoading] = useState(true);

  // View preferences
  const [fitMode, setFitMode] = useState<ImageFitMode>(() => {
    try {
      return window.localStorage.getItem("cardvault-vault-fit") === "cover" ? "cover" : "contain";
    } catch {
      return "contain";
    }
  });
  const [posterSize, setPosterSize] = useState<PosterSize>(() => {
    try {
      const saved = window.localStorage.getItem("cardvault-vault-size");
      if (saved === "compact" || saved === "medium" || saved === "large") return saved;
    } catch {
      // ignore
    }
    return "medium";
  });
  const [showAllTags, setShowAllTags] = useState(false);

  // Filters & sorting
  const [q, setQ] = useState("");
  const debouncedQ = useDebounce(q, 250);
  const [platform, setPlatform] = useState("all");
  const [deployedTo, setDeployedTo] = useState("all");
  const [minRating, setMinRating] = useState<number>(0);
  const [selectedTags, setSelectedTags] = useState<string[]>(() =>
    initialTag ? [initialTag] : [],
  );
  const [tagMode, setTagMode] = useState<"and" | "or">("and");
  const [sortBy, setSortBy] = useState("updated_at");
  const [sortOrder, setSortOrder] = useState<"asc" | "desc">("desc");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(48);

  // Multi-select
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  // Import modal
  const [importOpen, setImportOpen] = useState(false);
  const [importFiles, setImportFiles] = useState<File[]>([]);
  const [importPlatform, setImportPlatform] = useState<PlatformSupport>("both");
  const [importExtraTags, setImportExtraTags] = useState("");
  const [importing, setImporting] = useState(false);
  const [importResults, setImportResults] = useState<ImportFileResult[] | null>(null);

  // Tag management modal
  const [tagModalOpen, setTagModalOpen] = useState(false);
  const [newTagName, setNewTagName] = useState("");
  const [editingTagId, setEditingTagId] = useState<number | null>(null);
  const [editingTagName, setEditingTagName] = useState("");

  // Card detail modal
  const [detail, setDetail] = useState<CardDetail | null>(null);
  const [detailTagsInput, setDetailTagsInput] = useState("");
  const [savingDetail, setSavingDetail] = useState(false);

  // Confirm soft delete
  const [deleteTargetIds, setDeleteTargetIds] = useState<string[] | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deployingBatch, setDeployingBatch] = useState(false);

  const { notify } = useToast();
  const navigate = useNavigate();

  const updateFitMode = (next: ImageFitMode) => {
    setFitMode(next);
    try {
      window.localStorage.setItem("cardvault-vault-fit", next);
    } catch {
      // ignore
    }
  };

  const updatePosterSize = (next: PosterSize) => {
    setPosterSize(next);
    try {
      window.localStorage.setItem("cardvault-vault-size", next);
    } catch {
      // ignore
    }
  };

  const loadTags = useCallback(async () => {
    try {
      const tags = await api.listTags();
      setAllTags(tags);
    } catch {
      // ignore
    }
  }, []);

  const requestId = useRef(0);
  const loadCards = useCallback(async (silent = false) => {
    const id = ++requestId.current;
    if (!silent) setLoading(true);
    try {
      const res = await api.listCards({
        platform_support: platform,
        deployed_to: deployedTo,
        tags: selectedTags,
        tag_mode: tagMode,
        min_rating: minRating > 0 ? minRating : null,
        q: debouncedQ,
        sort_by: sortBy,
        sort_order: sortOrder,
        page,
        page_size: pageSize,
      });
      if (id !== requestId.current) return;
      setCards(res.items);
      setTotal(res.total);
      if (!silent) setSelectedIds(new Set());
    } catch (err) {
      if (!silent && id === requestId.current) notify(err instanceof Error ? err.message : "加载角色卡失败", "error");
    } finally {
      if (id === requestId.current) setLoading(false);
    }
  }, [platform, deployedTo, selectedTags, tagMode, minRating, debouncedQ, sortBy, sortOrder, page, pageSize, notify]);

  useEffect(() => {
    void loadTags();
  }, [loadTags]);

  useEffect(() => {
    void loadCards();
  }, [loadCards]);

  useEffect(() => {
    const onSynced = () => {
      void loadCards(true);
      void loadTags();
    };
    window.addEventListener(SYNC_COMPLETED_EVENT, onSynced);
    return () => window.removeEventListener(SYNC_COMPLETED_EVENT, onSynced);
  }, [loadCards, loadTags]);

  useEffect(() => {
    if (initialTag) {
      setSearchParams({}, { replace: true });
    }
  }, [initialTag, setSearchParams]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && selectedIds.size > 0 && !detail && !importOpen && !tagModalOpen) {
        setSelectedIds(new Set());
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selectedIds.size, detail, importOpen, tagModalOpen]);

  const refreshTrashBadge = () => {
    api
      .getDashboardStats()
      .then((s) => onTrashChange?.(s.trash_count))
      .catch(() => {});
  };

  const handleOpenDetail = useCallback(
    async (cardId: string) => {
      try {
        const full = await api.getCard(cardId);
        setDetail(full);
        setDetailTagsInput(full.tags.map((t) => t.name).join(", "));
      } catch (err) {
        notify(err instanceof Error ? err.message : "获取详情失败", "error");
      }
    },
    [notify],
  );

  const handleSaveDetailMeta = async () => {
    if (!detail) return;
    setSavingDetail(true);
    try {
      const nextTags = detailTagsInput
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean);
      const updated = await api.updateCard(detail.id, {
        platform_support: detail.platform_support,
        rating: detail.rating,
        tags: nextTags,
      });
      setDetail(updated);
      notify("角色卡属性已更新");
      await Promise.all([loadCards(), loadTags()]);
    } catch (err) {
      notify(err instanceof Error ? err.message : "更新失败", "error");
    } finally {
      setSavingDetail(false);
    }
  };

  const submitting = useRef(false);
  const handleImportSubmit = async () => {
    if (!importFiles.length || submitting.current) return;
    submitting.current = true;
    setImporting(true);
    try {
      const res = await api.importCards(importFiles, importPlatform, importExtraTags);
      const failed = res.results.filter((result) => !result.success);
      setImportFiles(importFiles.filter((_, i) => !res.results[i]?.success));
      setImportResults(failed.length ? failed : null);
      if (!failed.length) {
        setImportOpen(false);
        setImportExtraTags("");
      }
      const summary = [
        `新增 ${res.imported_count} 张`,
        res.duplicate_count && `跳过重复 ${res.duplicate_count} 张`,
        res.failed_count && `失败 ${res.failed_count} 张`,
      ].filter(Boolean).join("，");
      notify(summary, failed.length ? "error" : "success");
      if (res.imported_count) {
        void loadCards(true);
        void loadTags();
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : "导入失败", "error");
    } finally {
      submitting.current = false;
      setImporting(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTargetIds || deleteTargetIds.length === 0) return;
    setDeleting(true);
    try {
      const res = await api.batchDeleteCards(deleteTargetIds);
      notify(`已将 ${res.affected_count} 张角色卡移入回收站`);
      setDeleteTargetIds(null);
      if (detail && deleteTargetIds.includes(detail.id)) {
        setDetail(null);
      }
      refreshTrashBadge();
      await Promise.all([loadCards(), loadTags()]);
    } catch (err) {
      notify(err instanceof Error ? err.message : "移入回收站失败", "error");
    } finally {
      setDeleting(false);
    }
  };

  const handleBatchDeploy = async (target: "sillytavern" | "rphub", ids: string[]) => {
    if (ids.length === 0) return;
    setDeployingBatch(true);
    try {
      const res = await api.deployCards(target, ids);
      if (res.deployed_count > 0) {
        notify(
          `已向 ${target === "sillytavern" ? "SillyTavern" : "RP-Hub"} 推送 ${res.deployed_count} 张角色卡`,
        );
        await loadCards();
      } else {
        notify(res.results[0]?.error || "推送失败", "error");
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : "推送失败", "error");
    } finally {
      setDeployingBatch(false);
    }
  };

  const handleCreateTag = async () => {
    if (!newTagName.trim()) return;
    try {
      await api.createTag(newTagName.trim());
      setNewTagName("");
      notify("标签已创建");
      await loadTags();
    } catch (err) {
      notify(err instanceof Error ? err.message : "创建标签失败", "error");
    }
  };

  const handleSaveRenameTag = async (tagId: number) => {
    if (!editingTagName.trim()) return;
    try {
      await api.updateTag(tagId, { name: editingTagName.trim() });
      setEditingTagId(null);
      notify("标签已更新");
      await Promise.all([loadTags(), loadCards()]);
    } catch (err) {
      notify(err instanceof Error ? err.message : "更新标签失败", "error");
    }
  };

  const handleDeleteTag = async (tagId: number) => {
    try {
      await api.deleteTag(tagId);
      notify("标签已删除");
      await Promise.all([loadTags(), loadCards()]);
    } catch (err) {
      notify(err instanceof Error ? err.message : "删除标签失败", "error");
    }
  };

  const toggleCardSelection = useCallback((id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const toggleSelectAll = () => {
    if (selectedIds.size === cards.length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(cards.map((c) => c.id)));
    }
  };

  const toggleFilterTag = useCallback((name: string) => {
    setPage(1);
    setSelectedTags((prev) =>
      prev.includes(name) ? prev.filter((t) => t !== name) : [...prev, name],
    );
  }, []);

  const handleEditNav = useCallback(
    (id: string) => {
      navigate(`/editor/${id}`);
    },
    [navigate],
  );

  const handleSingleDelete = useCallback((id: string) => {
    setDeleteTargetIds([id]);
  }, []);

  const handleDropFiles = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (submitting.current) return;
    const dropped = Array.from(e.dataTransfer.files).filter((f) => {
      const lower = f.name.toLowerCase();
      return lower.endsWith(".png") || lower.endsWith(".json");
    });
    if (dropped.length > 0) {
      setImportFiles((prev) => [...prev, ...dropped]);
    }
  };

  const detailInner = detail ? getCardInner(detail) : {};
  const visibleTags = showAllTags ? allTags : allTags.slice(0, 14);
  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  return (
    <div className="space-y-4 pb-20">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-ink">角色卡仓库</h1>
          <p className="mt-1 text-sm text-ink-muted">
            共 <span className="font-semibold text-ink-secondary">{total}</span> 张角色卡 · 点击封面查看详情或管理标签与推送
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* 图片展示模式切换 */}
          <div className="cv-glass-pill hidden items-center rounded-xl border border-line/80 p-1 text-xs sm:flex">
            <button
              type="button"
              onClick={() => updateFitMode("contain")}
              className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 font-medium transition-colors ${
                fitMode === "contain"
                  ? "bg-indigo-600 text-white shadow-xs"
                  : "text-ink-muted hover:text-ink"
              }`}
              title="完整展示原图比例（不裁切）"
            >
              <Minimize2 className="h-3.5 w-3.5" />
              完整原图
            </button>
            <button
              type="button"
              onClick={() => updateFitMode("cover")}
              className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 font-medium transition-colors ${
                fitMode === "cover"
                  ? "bg-indigo-600 text-white shadow-xs"
                  : "text-ink-muted hover:text-ink"
              }`}
              title="铺满海报框"
            >
              <Maximize2 className="h-3.5 w-3.5" />
              铺满封面
            </button>
          </div>

          {/* 尺寸切换 */}
          <div className="cv-glass-pill hidden items-center rounded-xl border border-line/80 p-1 text-xs md:flex">
            {(
              [
                { value: "compact", label: "紧凑" },
                { value: "medium", label: "标准" },
                { value: "large", label: "大图" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => updatePosterSize(opt.value)}
                className={`rounded-lg px-2.5 py-1 font-medium transition-colors ${
                  posterSize === opt.value
                    ? "bg-panel-subtle text-ink shadow-xs ring-1 ring-line"
                    : "text-ink-muted hover:text-ink"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <Button variant="secondary" onClick={() => setTagModalOpen(true)}>
            <TagIcon className="h-4 w-4" />
            管理标签
          </Button>
          <Button
            variant="primary"
            onClick={() => {
              setImportFiles([]);
              setImportResults(null);
              setImportOpen(true);
            }}
          >
            <Plus className="h-4 w-4" />
            导入角色卡
          </Button>
        </div>
      </div>

      {/* 搜索与筛选面板 */}
      <div className="cv-glass space-y-3.5 rounded-2xl border border-line/80 p-4">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative min-w-0 basis-full sm:min-w-[220px] sm:flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-faint" />
            <input
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setPage(1);
              }}
              placeholder="实时搜索名称、描述、作者、标签..."
              className="w-full rounded-xl border border-line bg-inset py-2 pl-9 pr-8 text-sm text-ink placeholder:text-ink-faint focus:border-indigo-500 focus:outline-none"
            />
            {q && (
              <button
                type="button"
                onClick={() => {
                  setQ("");
                  setPage(1);
                }}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-ink-muted hover:text-ink"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <select
            value={platform}
            onChange={(e) => {
              setPage(1);
              setPlatform(e.target.value);
            }}
            className="rounded-xl border border-line bg-inset px-3 py-2 text-xs text-ink-secondary focus:border-indigo-500 focus:outline-none"
          >
            <option value="all">全部平台</option>
            <option value="sillytavern">仅酒馆</option>
            <option value="rphub">仅 RP-Hub</option>
            <option value="both">双端通用</option>
          </select>

          <select
            value={deployedTo}
            onChange={(e) => {
              setPage(1);
              setDeployedTo(e.target.value);
            }}
            className="rounded-xl border border-line bg-inset px-3 py-2 text-xs text-ink-secondary focus:border-indigo-500 focus:outline-none"
          >
            <option value="all">全部部署状态</option>
            <option value="sillytavern">已部署至酒馆</option>
            <option value="rphub">已部署至 RP-Hub</option>
            <option value="none">尚未部署</option>
          </select>

          <select
            value={minRating}
            onChange={(e) => {
              setPage(1);
              setMinRating(Number(e.target.value));
            }}
            className="rounded-xl border border-line bg-inset px-3 py-2 text-xs text-ink-secondary focus:border-indigo-500 focus:outline-none"
          >
            <option value={0}>全部评分</option>
            <option value={3}>3.0★ 及以上</option>
            <option value={4}>4.0★ 及以上</option>
            <option value={4.5}>4.5★ 及以上</option>
          </select>

          <select
            value={`${sortBy}:${sortOrder}`}
            onChange={(e) => {
              const [sb, so] = e.target.value.split(":");
              setSortBy(sb);
              setSortOrder(so as "asc" | "desc");
              setPage(1);
            }}
            className="rounded-xl border border-line bg-inset px-3 py-2 text-xs text-ink-secondary focus:border-indigo-500 focus:outline-none"
          >
            <option value="updated_at:desc">最近更新</option>
            <option value="created_at:desc">最新导入</option>
            <option value="rating:desc">评分从高到低</option>
            <option value="rating:asc">评分从低到高</option>
            <option value="name:asc">名称 A-Z</option>
          </select>

          {cards.length > 0 && (
            <Button variant="ghost" size="sm" onClick={toggleSelectAll}>
              {selectedIds.size === cards.length ? (
                <CheckSquare className="h-4 w-4 text-indigo-500" />
              ) : (
                <Square className="h-4 w-4" />
              )}
              {selectedIds.size === cards.length ? "取消全选" : "全选本页"}
            </Button>
          )}
        </div>

        {/* 标签多选筛选 */}
        {allTags.length > 0 && (
          <div className="flex max-h-36 flex-wrap items-center gap-1.5 overflow-y-auto border-t border-line pt-3">
            <div className="mr-1 flex items-center gap-1.5 text-xs text-ink-muted">
              <span>标签:</span>
              <button
                type="button"
                onClick={() => setTagMode((m) => (m === "and" ? "or" : "and"))}
                className="rounded-lg border border-line bg-inset px-2 py-0.5 text-[11px] font-semibold text-indigo-600 hover:border-indigo-500 dark:text-indigo-300"
                title="切换标签交集(AND)/并集(OR)"
              >
                {tagMode === "and" ? "交集 AND" : "并集 OR"}
              </button>
            </div>
            {visibleTags.map((tag) => {
              const active = selectedTags.includes(tag.name);
              return (
                <button
                  key={tag.id}
                  type="button"
                  onClick={() => toggleFilterTag(tag.name)}
                  className={`rounded-lg border px-2.5 py-1 text-xs transition-colors ${
                    active
                      ? "border-indigo-500 bg-indigo-500/15 font-medium text-indigo-700 dark:text-indigo-200"
                      : "border-line bg-inset text-ink-muted hover:border-line-strong hover:text-ink"
                  }`}
                >
                  #{tag.name} <span className="text-[10px] opacity-65">({tag.card_count})</span>
                </button>
              );
            })}
            {allTags.length > 14 && (
              <button
                type="button"
                onClick={() => setShowAllTags((v) => !v)}
                className="inline-flex items-center gap-0.5 rounded-lg px-2 py-1 text-xs text-indigo-600 hover:bg-panel-subtle dark:text-indigo-300"
              >
                {showAllTags ? (
                  <>
                    收起 <ChevronUp className="h-3.5 w-3.5" />
                  </>
                ) : (
                  <>
                    展开全部 ({allTags.length}) <ChevronDown className="h-3.5 w-3.5" />
                  </>
                )}
              </button>
            )}
            {selectedTags.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setSelectedTags([]);
                  setPage(1);
                }}
                className="ml-1 text-xs font-medium text-rose-500 hover:underline dark:text-rose-400"
              >
                清除标签
              </button>
            )}
          </div>
        )}
      </div>

      {/* 画廊网格 */}
      {loading ? (
        <PosterGridSkeleton count={12} className={GRID_CLASSES[posterSize]} />
      ) : cards.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-line-strong bg-panel/60 py-20 text-center text-sm text-ink-muted">
          没有符合条件的角色卡，点击右上角「导入角色卡」上传 PNG (V2/V3) 或 JSON 文件。
        </div>
      ) : (
        <div className={GRID_CLASSES[posterSize]}>
          {cards.map((card) => (
            <VaultPosterCard
              key={card.id}
              card={card}
              checked={selectedIds.has(card.id)}
              fitMode={fitMode}
              thumbWidth={posterSize === "compact" ? 240 : 480}
              onToggleSelect={toggleCardSelection}
              onOpenDetail={handleOpenDetail}
              onEdit={handleEditNav}
              onDelete={handleSingleDelete}
              onTagClick={toggleFilterTag}
            />
          ))}
        </div>
      )}

      {/* 分页控制 */}
      {total > 0 && (
        <div className="cv-glass flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line/80 px-4 py-3">
          <div className="flex items-center gap-2 text-xs text-ink-muted">
            <span>每页展示</span>
            {[24, 48, 96].map((size) => (
              <button
                key={size}
                type="button"
                onClick={() => {
                  setPageSize(size);
                  setPage(1);
                }}
                className={`rounded-lg px-2.5 py-1 font-medium transition-colors ${
                  pageSize === size
                    ? "bg-indigo-600 text-white"
                    : "bg-inset text-ink-secondary hover:bg-panel-subtle"
                }`}
              >
                {size}
              </button>
            ))}
          </div>

          {totalPages > 1 && (
            <div className="flex items-center gap-3">
              <Button
                variant="secondary"
                size="sm"
                disabled={page <= 1}
                onClick={() => {
                  setPage((p) => p - 1);
                  window.scrollTo({ top: 0, behavior: "smooth" });
                }}
              >
                上一页
              </Button>
              <span className="text-xs font-medium text-ink-secondary">
                第 {page} / {totalPages} 页
              </span>
              <Button
                variant="secondary"
                size="sm"
                disabled={page >= totalPages}
                onClick={() => {
                  setPage((p) => p + 1);
                  window.scrollTo({ top: 0, behavior: "smooth" });
                }}
              >
                下一页
              </Button>
            </div>
          )}
        </div>
      )}

      {/* 底部悬浮批量操作条 */}
      <AnimatePresence>
        {selectedIds.size > 0 && (
          <motion.div
            initial={{ opacity: 0, y: 24 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 24 }}
            className="cv-glass-strong fixed bottom-5 left-1/2 z-40 flex -translate-x-1/2 flex-wrap items-center gap-2 rounded-2xl border border-indigo-400/45 px-4 py-2.5 shadow-2xl"
          >
            <span className="mr-1 text-xs font-semibold text-indigo-600 dark:text-indigo-300">
              已选 {selectedIds.size} 张
            </span>
            <Button
              size="sm"
              variant="primary"
              disabled={deployingBatch}
              onClick={() => void handleBatchDeploy("sillytavern", Array.from(selectedIds))}
            >
              <Send className="h-3.5 w-3.5" />
              推送酒馆
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={deployingBatch}
              onClick={() => void handleBatchDeploy("rphub", Array.from(selectedIds))}
            >
              <Send className="h-3.5 w-3.5" />
              推送 RP-Hub
            </Button>
            <Button
              size="sm"
              variant="danger"
              onClick={() => setDeleteTargetIds(Array.from(selectedIds))}
            >
              <Trash2 className="h-3.5 w-3.5" />
              移入回收站
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setSelectedIds(new Set())}>
              取消
            </Button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* 批量导入弹窗 */}
      <Modal
        open={importOpen}
        onClose={() => { if (!submitting.current) setImportOpen(false); }}
        title="导入角色卡 (PNG V2/V3 & JSON)"
        subtitle="自动提取标签并跳过重复卡片。导入完成后仅保留失败文件。"
        maxWidth="max-w-2xl"
      >
        <fieldset disabled={importing} className="min-w-0 space-y-4">
          <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={handleDropFiles}
            className="flex flex-col items-center justify-center rounded-2xl border-2 border-dashed border-line-strong bg-inset p-8 text-center"
          >
            <Upload className="mb-2 h-8 w-8 text-indigo-500 dark:text-indigo-400" />
            <p className="text-sm text-ink-secondary">
              拖放多张 PNG 或 JSON 角色卡到此处，或点击下方按钮选择
            </p>
            <label className="mt-3 cursor-pointer rounded-xl bg-indigo-600 px-4 py-2 text-xs font-medium text-white hover:bg-indigo-500">
              选择角色卡文件
              <input
                type="file"
                multiple
                accept=".png,.json,image/png,application/json"
                className="hidden"
                onChange={(e) => {
                  const files = Array.from(e.target.files ?? []);
                  setImportFiles((prev) => [...prev, ...files]);
                  e.target.value = "";
                }}
              />
            </label>
          </div>

          {importFiles.length > 0 && (
            <div className="max-h-36 overflow-y-auto rounded-xl border border-line bg-inset p-3 text-xs text-ink-secondary">
              <div className="mb-1.5 flex items-center justify-between text-ink-muted">
                <span>待导入 {importFiles.length} 个文件</span>
                <button
                  type="button"
                  onClick={() => { setImportFiles([]); setImportResults(null); }}
                  className="text-rose-500 hover:underline"
                >
                  清空列表
                </button>
              </div>
              {importFiles.map((f, i) => (
                <div key={`${f.name}-${i}`} className="truncate py-0.5">
                  • {f.name} ({formatBytes(f.size)})
                </div>
              ))}
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs text-ink-muted">默认平台支持</label>
              <select
                value={importPlatform}
                onChange={(e) => setImportPlatform(e.target.value as PlatformSupport)}
                className="w-full rounded-xl border border-line-strong bg-inset px-3 py-2 text-sm text-ink"
              >
                <option value="both">双端通用</option>
                <option value="sillytavern">仅酒馆</option>
                <option value="rphub">仅 RP-Hub</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs text-ink-muted">附加手动标签（逗号分隔）</label>
              <input
                value={importExtraTags}
                onChange={(e) => setImportExtraTags(e.target.value)}
                placeholder="例如: 奇幻, 精选"
                className="w-full rounded-xl border border-line-strong bg-inset px-3 py-2 text-sm text-ink"
              />
            </div>
          </div>

          {importResults && (
            <div className="max-h-48 space-y-1.5 overflow-y-auto rounded-xl border border-line bg-inset p-3 text-xs">
              <div className="font-semibold text-ink-secondary">以下文件未导入，可修正后重试</div>
              {importResults.map((r, idx) => (
                <div key={idx} className="break-words rounded-lg bg-rose-50 px-2.5 py-1.5 text-rose-800 dark:bg-rose-950/40 dark:text-rose-200">
                  {r.filename} — {r.error}
                </div>
              ))}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setImportOpen(false)}>
              关闭
            </Button>
            <Button
              variant="primary"
              disabled={importFiles.length === 0 || importing}
              onClick={() => void handleImportSubmit()}
            >
              {importing ? "正在解析导入..." : `开始导入 (${importFiles.length})`}
            </Button>
          </div>
        </fieldset>
      </Modal>

      {/* 标签管理弹窗 */}
      <Modal
        open={tagModalOpen}
        onClose={() => setTagModalOpen(false)}
        title="仓库标签管理"
        subtitle="支持新增、重命名与删除仓库标签（酒馆导入标签也会自动汇总于此）"
        maxWidth="max-w-lg"
      >
        <div className="space-y-4">
          <div className="flex gap-2">
            <input
              value={newTagName}
              onChange={(e) => setNewTagName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void handleCreateTag();
              }}
              placeholder="输入新标签名称..."
              className="flex-1 rounded-xl border border-line-strong bg-inset px-3 py-2 text-sm text-ink"
            />
            <Button variant="primary" onClick={() => void handleCreateTag()}>
              添加
            </Button>
          </div>

          <div className="max-h-80 divide-y divide-line overflow-y-auto rounded-xl border border-line bg-inset">
            {allTags.length === 0 ? (
              <div className="p-6 text-center text-xs text-ink-muted">暂无标签</div>
            ) : (
              allTags.map((tag) => (
                <div key={tag.id} className="flex items-center justify-between gap-2 px-3 py-2.5">
                  {editingTagId === tag.id ? (
                    <div className="flex flex-1 items-center gap-2">
                      <input
                        value={editingTagName}
                        onChange={(e) => setEditingTagName(e.target.value)}
                        className="flex-1 rounded-lg border border-indigo-500 bg-panel px-2 py-1 text-xs text-ink"
                      />
                      <Button size="sm" variant="primary" onClick={() => void handleSaveRenameTag(tag.id)}>
                        保存
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => setEditingTagId(null)}>
                        取消
                      </Button>
                    </div>
                  ) : (
                    <>
                      <div className="flex items-center gap-2">
                        <span className="text-sm text-ink">#{tag.name}</span>
                        <span className="text-xs text-ink-muted">({tag.card_count} 张卡)</span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => {
                            setEditingTagId(tag.id);
                            setEditingTagName(tag.name);
                          }}
                        >
                          重命名
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => void handleDeleteTag(tag.id)}
                        >
                          <X className="h-3.5 w-3.5 text-rose-500 dark:text-rose-400" />
                        </Button>
                      </div>
                    </>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      </Modal>

      {/* 卡片详情弹窗（原图完整查看） */}
      <Modal
        open={detail !== null}
        onClose={() => setDetail(null)}
        title={detail?.name ?? ""}
        subtitle={
          detail
            ? `${detail.source_format.toUpperCase()} · ${formatBytes(detail.file_size)} · 更新于 ${formatDateTime(detail.updated_at)}`
            : ""
        }
        maxWidth="max-w-4xl"
      >
        {detail && (
          <div className="space-y-5">
            <div className="grid grid-cols-1 gap-5 md:grid-cols-[240px_1fr]">
              <div>
                {detail.avatar_url ? (
                  <div className="relative flex aspect-[2/3] w-full items-center justify-center overflow-hidden rounded-2xl border border-line bg-slate-900">
                    <img
                      src={detail.avatar_url}
                      alt=""
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0 h-full w-full scale-110 object-cover opacity-40 blur-xl"
                    />
                    <img
                      src={detail.avatar_url}
                      alt={detail.name}
                      className="relative z-[1] h-full w-full object-contain"
                    />
                  </div>
                ) : (
                  <div className="flex aspect-[2/3] w-full items-center justify-center rounded-2xl border border-line bg-panel-subtle text-ink-muted">
                    <UserSquare2 className="h-12 w-12" />
                  </div>
                )}

                <div className="mt-3 flex flex-col gap-2">
                  <a
                    href={`/api/cards/${detail.id}/export?format=png`}
                    className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-line-strong bg-panel-subtle px-3 py-2 text-xs font-medium text-ink-secondary hover:bg-panel hover:text-ink"
                  >
                    <Download className="h-3.5 w-3.5" />
                    导出无损 PNG
                  </a>
                  <a
                    href={`/api/cards/${detail.id}/export?format=json`}
                    className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-line-strong bg-panel-subtle px-3 py-2 text-xs font-medium text-ink-secondary hover:bg-panel hover:text-ink"
                  >
                    <FileCode2 className="h-3.5 w-3.5" />
                    导出 JSON
                  </a>
                  <div className="grid grid-cols-2 gap-1.5 pt-1">
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={deployingBatch}
                      onClick={() => void handleBatchDeploy("sillytavern", [detail.id])}
                    >
                      <Send className="h-3 w-3" />
                      推酒馆
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={deployingBatch}
                      onClick={() => void handleBatchDeploy("rphub", [detail.id])}
                    >
                      <Send className="h-3 w-3" />
                      推 RP-Hub
                    </Button>
                  </div>
                </div>
              </div>

              <div className="space-y-4">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs text-ink-muted">平台支持</label>
                    <select
                      value={detail.platform_support}
                      onChange={(e) =>
                        setDetail({
                          ...detail,
                          platform_support: e.target.value as PlatformSupport,
                        })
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
                        value={detail.rating}
                        onChange={(val) => setDetail({ ...detail, rating: val })}
                      />
                    </div>
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-xs text-ink-muted">
                    标签（逗号分隔；保存后将同步更新至角色卡元数据）
                  </label>
                  <input
                    value={detailTagsInput}
                    onChange={(e) => setDetailTagsInput(e.target.value)}
                    className="w-full rounded-xl border border-line-strong bg-inset px-3 py-2 text-sm text-ink"
                  />
                </div>

                <div className="flex flex-wrap gap-2 text-xs">
                  <Badge tone="neutral">作者: {detail.creator || "未填写"}</Badge>
                  <Badge tone="indigo">世界书条目: {detail.lorebook_count}</Badge>
                  <Badge tone="emerald">正则规则: {detail.regex_count}</Badge>
                  <Badge tone="amber">备用开场白: {detail.alt_greetings_count}</Badge>
                </div>

                <div className="space-y-3 rounded-xl border border-line bg-inset p-4 text-xs leading-relaxed">
                  <div>
                    <div className="font-semibold text-ink-secondary">角色描述 (Description)</div>
                    <p className="mt-1 max-h-36 overflow-y-auto whitespace-pre-wrap text-ink-muted">
                      {String(detailInner.description || detail.description || "无")}
                    </p>
                  </div>
                  <div>
                    <div className="font-semibold text-ink-secondary">开场白 (First Message)</div>
                    <p className="mt-1 max-h-36 overflow-y-auto whitespace-pre-wrap text-ink-muted">
                      {String(detailInner.first_mes || "无")}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                  <Button
                    variant="danger"
                    onClick={() => setDeleteTargetIds([detail.id])}
                  >
                    <Trash2 className="h-4 w-4" />
                    移入回收站
                  </Button>
                  <div className="flex gap-2">
                    <Button
                      variant="secondary"
                      onClick={() => {
                        const targetId = detail.id;
                        setDetail(null);
                        navigate(`/editor/${targetId}`);
                      }}
                    >
                      <Edit3 className="h-4 w-4" />
                      进入深度编辑
                    </Button>
                    <Button variant="secondary" onClick={() => setDetail(null)}>
                      关闭
                    </Button>
                    <Button
                      variant="primary"
                      disabled={savingDetail}
                      onClick={() => void handleSaveDetailMeta()}
                    >
                      {savingDetail ? "保存中..." : "保存属性"}
                    </Button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={deleteTargetIds !== null}
        title="移入回收站？"
        description={`将把选中的 ${deleteTargetIds?.length ?? 0} 张角色卡移入回收站（不会删除磁盘原图，可在回收站随时恢复）。`}
        confirmText="移入回收站"
        loading={deleting}
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => setDeleteTargetIds(null)}
      />
    </div>
  );
}
