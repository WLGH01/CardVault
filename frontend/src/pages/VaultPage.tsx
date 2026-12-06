import { useEffect, useState, type DragEvent } from "react";
import { useNavigate } from "react-router-dom";
import {
  CheckSquare,
  Download,
  Edit3,
  FileCode2,
  Filter,
  Plus,
  Search,
  Square,
  Tag as TagIcon,
  Trash2,
  Upload,
  UserSquare2,
  X,
} from "lucide-react";
import { api, formatBytes, formatDateTime } from "@/api/client";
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
import { StarRating } from "@/components/ui/StarRating";
import { useToast } from "@/components/ui/Toast";

interface VaultPageProps {
  onTrashChange?: (count: number) => void;
}

function getCardInner(detail: CardDetail): Record<string, unknown> {
  const d = detail.card_data?.data;
  if (d && typeof d === "object" && !Array.isArray(d)) {
    return d as Record<string, unknown>;
  }
  return detail.card_data ?? {};
}

export function VaultPage({ onTrashChange }: VaultPageProps) {
  const [cards, setCards] = useState<CardSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [allTags, setAllTags] = useState<TagItem[]>([]);
  const [loading, setLoading] = useState(true);

  // Filters & sorting
  const [q, setQ] = useState("");
  const [platform, setPlatform] = useState("all");
  const [deployedTo, setDeployedTo] = useState("all");
  const [minRating, setMinRating] = useState<number>(0);
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [tagMode, setTagMode] = useState<"and" | "or">("and");
  const [sortBy, setSortBy] = useState("updated_at");
  const [sortOrder, setSortOrder] = useState<"asc" | "desc">("desc");
  const [page, setPage] = useState(1);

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

  const { notify } = useToast();
  const navigate = useNavigate();

  const loadTags = async () => {
    try {
      const tags = await api.listTags();
      setAllTags(tags);
    } catch {
      // ignore
    }
  };

  const loadCards = async () => {
    setLoading(true);
    try {
      const res = await api.listCards({
        platform_support: platform,
        deployed_to: deployedTo,
        tags: selectedTags,
        tag_mode: tagMode,
        min_rating: minRating > 0 ? minRating : null,
        q,
        sort_by: sortBy,
        sort_order: sortOrder,
        page,
        page_size: 40,
      });
      setCards(res.items);
      setTotal(res.total);
      setSelectedIds(new Set());
    } catch (err) {
      notify(err instanceof Error ? err.message : "加载角色卡失败", "error");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadTags();
  }, []);

  useEffect(() => {
    void loadCards();
  }, [platform, deployedTo, minRating, selectedTags, tagMode, sortBy, sortOrder, page]);

  const refreshTrashBadge = () => {
    api
      .getDashboardStats()
      .then((s) => onTrashChange?.(s.trash_count))
      .catch(() => {});
  };

  const handleRatingChange = async (cardId: string, nextRating: number) => {
    try {
      const updated = await api.updateCard(cardId, { rating: nextRating });
      setCards((prev) => prev.map((c) => (c.id === cardId ? { ...c, rating: updated.rating } : c)));
      if (detail?.id === cardId) setDetail(updated);
    } catch (err) {
      notify(err instanceof Error ? err.message : "评分更新失败", "error");
    }
  };

  const handleOpenDetail = async (cardId: string) => {
    try {
      const full = await api.getCard(cardId);
      setDetail(full);
      setDetailTagsInput(full.tags.map((t) => t.name).join(", "));
    } catch (err) {
      notify(err instanceof Error ? err.message : "获取详情失败", "error");
    }
  };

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

  const handleImportSubmit = async () => {
    if (importFiles.length === 0) return;
    setImporting(true);
    try {
      const res = await api.importCards(importFiles, importPlatform, importExtraTags);
      setImportResults(res.results);
      if (res.imported_count > 0) {
        notify(
          `成功导入 ${res.imported_count} 张角色卡${res.failed_count > 0 ? `，失败 ${res.failed_count} 张` : ""}`,
        );
        await Promise.all([loadCards(), loadTags()]);
      } else {
        notify("导入失败，请检查文件是否为有效的酒馆 PNG/JSON 卡", "error");
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : "导入失败", "error");
    } finally {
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

  const toggleCardSelection = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAll = () => {
    if (selectedIds.size === cards.length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(cards.map((c) => c.id)));
    }
  };

  const toggleFilterTag = (name: string) => {
    setPage(1);
    setSelectedTags((prev) =>
      prev.includes(name) ? prev.filter((t) => t !== name) : [...prev, name],
    );
  };

  const handleDropFiles = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    const dropped = Array.from(e.dataTransfer.files).filter((f) => {
      const lower = f.name.toLowerCase();
      return lower.endsWith(".png") || lower.endsWith(".json");
    });
    if (dropped.length > 0) {
      setImportFiles((prev) => [...prev, ...dropped]);
    }
  };

  const detailInner = detail ? getCardInner(detail) : {};

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white">角色卡仓库</h1>
          <p className="mt-1 text-sm text-slate-400">
            共 {total} 张可用角色卡 · 自动提取 PNG V2/V3 与 JSON 内嵌标签
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {selectedIds.size > 0 && (
            <Button
              variant="danger"
              onClick={() => setDeleteTargetIds(Array.from(selectedIds))}
            >
              <Trash2 className="h-4 w-4" />
              移入回收站 ({selectedIds.size})
            </Button>
          )}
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
      <div className="space-y-4 rounded-2xl border border-slate-800 bg-surface-900 p-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  setPage(1);
                  void loadCards();
                }
              }}
              placeholder="全文模糊搜索名称、描述、作者、标签..."
              className="w-full rounded-xl border border-slate-700/80 bg-surface-950 py-2 pl-9 pr-3 text-sm text-slate-100 placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
            />
          </div>

          <select
            value={platform}
            onChange={(e) => {
              setPage(1);
              setPlatform(e.target.value);
            }}
            className="rounded-xl border border-slate-700/80 bg-surface-950 px-3 py-2 text-xs text-slate-200"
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
            className="rounded-xl border border-slate-700/80 bg-surface-950 px-3 py-2 text-xs text-slate-200"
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
            className="rounded-xl border border-slate-700/80 bg-surface-950 px-3 py-2 text-xs text-slate-200"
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
            }}
            className="rounded-xl border border-slate-700/80 bg-surface-950 px-3 py-2 text-xs text-slate-200"
          >
            <option value="updated_at:desc">最近更新</option>
            <option value="created_at:desc">最新导入</option>
            <option value="rating:desc">评分从高到低</option>
            <option value="rating:asc">评分从低到高</option>
            <option value="name:asc">名称 A-Z</option>
          </select>

          <Button
            variant="secondary"
            onClick={() => {
              setPage(1);
              void loadCards();
            }}
          >
            <Filter className="h-4 w-4" />
            检索
          </Button>

          {cards.length > 0 && (
            <Button variant="ghost" onClick={toggleSelectAll}>
              {selectedIds.size === cards.length ? (
                <CheckSquare className="h-4 w-4 text-indigo-400" />
              ) : (
                <Square className="h-4 w-4" />
              )}
              全选
            </Button>
          )}
        </div>

        {/* 标签多选筛选 */}
        {allTags.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 border-t border-slate-800/80 pt-3">
            <div className="flex items-center gap-1.5 text-xs text-slate-400">
              <span>标签筛选:</span>
              <button
                onClick={() => setTagMode((m) => (m === "and" ? "or" : "and"))}
                className="rounded-md border border-slate-700 bg-surface-950 px-2 py-0.5 text-[11px] font-semibold text-indigo-300 hover:border-indigo-500"
                title="切换标签交集(AND)/并集(OR)"
              >
                {tagMode === "and" ? "交集 (AND)" : "并集 (OR)"}
              </button>
            </div>
            {allTags.slice(0, 25).map((tag) => {
              const active = selectedTags.includes(tag.name);
              return (
                <button
                  key={tag.id}
                  onClick={() => toggleFilterTag(tag.name)}
                  className={`rounded-lg border px-2.5 py-1 text-xs transition-colors ${
                    active
                      ? "border-indigo-500 bg-indigo-500/20 text-indigo-200"
                      : "border-slate-800 bg-surface-950 text-slate-400 hover:border-slate-700 hover:text-slate-200"
                  }`}
                >
                  #{tag.name} <span className="text-[10px] opacity-70">({tag.card_count})</span>
                </button>
              );
            })}
            {selectedTags.length > 0 && (
              <button
                onClick={() => setSelectedTags([])}
                className="text-xs text-rose-400 hover:underline"
              >
                清除标签筛选
              </button>
            )}
          </div>
        )}
      </div>

      {/* 卡片网格 */}
      {loading ? (
        <div className="py-20 text-center text-sm text-slate-400">正在加载角色卡...</div>
      ) : cards.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-800 bg-surface-900/50 py-20 text-center text-sm text-slate-500">
          没有符合条件的角色卡，点击右上角“导入角色卡”上传 PNG (V2/V3) 或 JSON 文件。
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {cards.map((card) => {
            const pInfo = platformLabel(card.platform_support);
            const checked = selectedIds.has(card.id);
            return (
              <div
                key={card.id}
                className={`group relative flex flex-col overflow-hidden rounded-2xl border transition-all ${
                  checked
                    ? "border-indigo-500 ring-1 ring-indigo-500/50 bg-surface-900"
                    : "border-slate-800 bg-surface-900 hover:border-slate-700"
                }`}
              >
                {/* 封面区 */}
                <div
                  className="relative aspect-[4/3] cursor-pointer overflow-hidden bg-gradient-to-br from-slate-800 to-surface-950"
                  onClick={() => void handleOpenDetail(card.id)}
                >
                  {card.avatar_url ? (
                    <img
                      src={card.avatar_url}
                      alt={card.name}
                      className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                      loading="lazy"
                    />
                  ) : (
                    <div className="flex h-full w-full flex-col items-center justify-center text-slate-500">
                      <UserSquare2 className="h-12 w-12 opacity-60" />
                      <span className="mt-2 text-xs">JSON 角色卡</span>
                    </div>
                  )}

                  <div
                    className="absolute left-3 top-3"
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleCardSelection(card.id);
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => {}}
                      className="h-4 w-4 cursor-pointer rounded border-slate-400 bg-surface-950/90 accent-indigo-500"
                    />
                  </div>

                  <div className="absolute right-3 top-3 flex gap-1.5">
                    <Badge tone={pInfo.tone}>{pInfo.label}</Badge>
                  </div>

                  <div className="absolute bottom-2 left-3 right-3 flex items-center justify-between text-[11px] text-slate-200">
                    <span className="rounded bg-black/60 px-2 py-0.5 backdrop-blur-sm">
                      {card.source_format.toUpperCase()}
                    </span>
                    {card.lorebook_count > 0 && (
                      <span className="rounded bg-black/60 px-2 py-0.5 backdrop-blur-sm">
                        世界书 {card.lorebook_count}
                      </span>
                    )}
                  </div>
                </div>

                {/* 内容区 */}
                <div className="flex flex-1 flex-col justify-between p-4">
                  <div>
                    <h3
                      onClick={() => void handleOpenDetail(card.id)}
                      className="cursor-pointer truncate text-base font-semibold text-white hover:text-indigo-300"
                    >
                      {card.name}
                    </h3>
                    <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-slate-400">
                      {card.description || "暂无角色描述"}
                    </p>

                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {card.tags.slice(0, 4).map((t) => (
                        <span
                          key={t.id}
                          onClick={() => toggleFilterTag(t.name)}
                          className={`cursor-pointer rounded-md px-2 py-0.5 text-[11px] ${
                            t.source === "st_import"
                              ? "bg-amber-500/10 text-amber-300 border border-amber-500/20"
                              : "bg-surface-800 text-slate-300 border border-slate-700/60"
                          }`}
                          title={t.source === "st_import" ? "酒馆内嵌标签" : "手动标签"}
                        >
                          #{t.name}
                        </span>
                      ))}
                      {card.tags.length > 4 && (
                        <span className="text-[11px] text-slate-500">
                          +{card.tags.length - 4}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="mt-4 flex items-center justify-between border-t border-slate-800/80 pt-3">
                    <StarRating
                      value={card.rating}
                      onChange={(val) => void handleRatingChange(card.id, val)}
                    />
                    <div className="flex items-center gap-1">
                      <button
                        onClick={() => navigate(`/editor/${card.id}`)}
                        className="rounded-lg p-1.5 text-slate-400 hover:bg-surface-800 hover:text-indigo-300"
                        title="深度编辑"
                      >
                        <Edit3 className="h-4 w-4" />
                      </button>
                      <a
                        href={`/api/cards/${card.id}/export?format=png`}
                        className="rounded-lg p-1.5 text-slate-400 hover:bg-surface-800 hover:text-slate-100"
                        title="无损导出 PNG"
                      >
                        <Download className="h-4 w-4" />
                      </a>
                      <button
                        onClick={() => setDeleteTargetIds([card.id])}
                        className="rounded-lg p-1.5 text-slate-400 hover:bg-surface-800 hover:text-rose-400"
                        title="移入回收站"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* 分页 */}
      {total > 40 && (
        <div className="flex items-center justify-center gap-3 pt-2">
          <Button
            variant="secondary"
            size="sm"
            disabled={page <= 1}
            onClick={() => setPage((p) => p - 1)}
          >
            上一页
          </Button>
          <span className="text-xs text-slate-400">
            第 {page} 页 / 共 {Math.ceil(total / 40)} 页
          </span>
          <Button
            variant="secondary"
            size="sm"
            disabled={page * 40 >= total}
            onClick={() => setPage((p) => p + 1)}
          >
            下一页
          </Button>
        </div>
      )}

      {/* 批量导入弹窗 */}
      <Modal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        title="导入角色卡 (PNG V2/V3 & JSON)"
        subtitle="支持批量上传，系统将自动提取酒馆角色卡内嵌标签并写入标签库"
        maxWidth="max-w-2xl"
      >
        <div className="space-y-4">
          <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={handleDropFiles}
            className="flex flex-col items-center justify-center rounded-2xl border-2 border-dashed border-slate-700 bg-surface-950/60 p-8 text-center"
          >
            <Upload className="mb-2 h-8 w-8 text-indigo-400" />
            <p className="text-sm text-slate-300">
              拖放多张 `.png` 或 `.json` 角色卡到此处，或点击下方按钮选择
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
                }}
              />
            </label>
          </div>

          {importFiles.length > 0 && (
            <div className="max-h-36 overflow-y-auto rounded-xl border border-slate-800 bg-surface-950 p-3 text-xs text-slate-300">
              <div className="mb-1.5 flex items-center justify-between text-slate-400">
                <span>待导入 {importFiles.length} 个文件</span>
                <button
                  onClick={() => setImportFiles([])}
                  className="text-rose-400 hover:underline"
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
              <label className="mb-1 block text-xs text-slate-400">默认平台支持</label>
              <select
                value={importPlatform}
                onChange={(e) => setImportPlatform(e.target.value as PlatformSupport)}
                className="w-full rounded-xl border border-slate-700 bg-surface-950 px-3 py-2 text-sm text-slate-200"
              >
                <option value="both">双端通用</option>
                <option value="sillytavern">仅酒馆</option>
                <option value="rphub">仅 RP-Hub</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-400">附加手动标签（逗号分隔）</label>
              <input
                value={importExtraTags}
                onChange={(e) => setImportExtraTags(e.target.value)}
                placeholder="例如: 奇幻, 精选"
                className="w-full rounded-xl border border-slate-700 bg-surface-950 px-3 py-2 text-sm text-slate-100"
              />
            </div>
          </div>

          {importResults && (
            <div className="max-h-48 space-y-1.5 overflow-y-auto rounded-xl border border-slate-800 bg-surface-950 p-3 text-xs">
              <div className="font-semibold text-slate-300">导入结果明细：</div>
              {importResults.map((r, idx) => (
                <div
                  key={`${r.filename}-${idx}`}
                  className={`rounded-lg px-2.5 py-1.5 ${
                    r.success ? "bg-emerald-950/40 text-emerald-200" : "bg-rose-950/40 text-rose-200"
                  }`}
                >
                  <div className="font-medium">
                    {r.filename} — {r.success ? `成功 (${r.card?.name})` : `失败: ${r.error}`}
                  </div>
                  {r.success && r.extracted_tags.length > 0 && (
                    <div className="mt-0.5 text-[11px] text-amber-300">
                      自动提取酒馆标签: {r.extracted_tags.join(", ")}
                    </div>
                  )}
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
        </div>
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
              className="flex-1 rounded-xl border border-slate-700 bg-surface-950 px-3 py-2 text-sm text-slate-100"
            />
            <Button variant="primary" onClick={() => void handleCreateTag()}>
              添加
            </Button>
          </div>

          <div className="max-h-80 divide-y divide-slate-800 overflow-y-auto rounded-xl border border-slate-800 bg-surface-950">
            {allTags.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">暂无标签</div>
            ) : (
              allTags.map((tag) => (
                <div key={tag.id} className="flex items-center justify-between gap-2 px-3 py-2.5">
                  {editingTagId === tag.id ? (
                    <div className="flex flex-1 items-center gap-2">
                      <input
                        value={editingTagName}
                        onChange={(e) => setEditingTagName(e.target.value)}
                        className="flex-1 rounded-lg border border-indigo-500 bg-surface-900 px-2 py-1 text-xs text-white"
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
                        <span className="text-sm text-slate-200">#{tag.name}</span>
                        <span className="text-xs text-slate-500">({tag.card_count} 张卡)</span>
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
                          <X className="h-3.5 w-3.5 text-rose-400" />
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

      {/* 卡片详情弹窗 */}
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
            <div className="grid grid-cols-1 gap-5 md:grid-cols-[200px_1fr]">
              <div>
                {detail.avatar_url ? (
                  <img
                    src={detail.avatar_url}
                    alt={detail.name}
                    className="aspect-[3/4] w-full rounded-xl object-cover border border-slate-700"
                  />
                ) : (
                  <div className="flex aspect-[3/4] w-full items-center justify-center rounded-xl bg-surface-800 text-slate-500">
                    <UserSquare2 className="h-12 w-12" />
                  </div>
                )}

                <div className="mt-3 flex flex-col gap-2">
                  <a
                    href={`/api/cards/${detail.id}/export?format=png`}
                    className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-700 bg-surface-800 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-surface-700"
                  >
                    <Download className="h-3.5 w-3.5" />
                    导出无损 PNG
                  </a>
                  <a
                    href={`/api/cards/${detail.id}/export?format=json`}
                    className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-700 bg-surface-800 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-surface-700"
                  >
                    <FileCode2 className="h-3.5 w-3.5" />
                    导出 JSON
                  </a>
                </div>
              </div>

              <div className="space-y-4">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs text-slate-400">平台支持</label>
                    <select
                      value={detail.platform_support}
                      onChange={(e) =>
                        setDetail({
                          ...detail,
                          platform_support: e.target.value as PlatformSupport,
                        })
                      }
                      className="w-full rounded-xl border border-slate-700 bg-surface-950 px-3 py-2 text-sm text-slate-100"
                    >
                      <option value="both">双端通用</option>
                      <option value="sillytavern">仅酒馆</option>
                      <option value="rphub">仅 RP-Hub</option>
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs text-slate-400">评分</label>
                    <div className="flex h-10 items-center rounded-xl border border-slate-700 bg-surface-950 px-3">
                      <StarRating
                        size="md"
                        value={detail.rating}
                        onChange={(val) => setDetail({ ...detail, rating: val })}
                      />
                    </div>
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-xs text-slate-400">
                    标签（逗号分隔；保存后将同步更新至角色卡元数据）
                  </label>
                  <input
                    value={detailTagsInput}
                    onChange={(e) => setDetailTagsInput(e.target.value)}
                    className="w-full rounded-xl border border-slate-700 bg-surface-950 px-3 py-2 text-sm text-slate-100"
                  />
                </div>

                <div className="flex flex-wrap gap-2 text-xs text-slate-400">
                  <Badge tone="neutral">作者: {detail.creator || "未填写"}</Badge>
                  <Badge tone="indigo">世界书条目: {detail.lorebook_count}</Badge>
                  <Badge tone="emerald">正则规则: {detail.regex_count}</Badge>
                  <Badge tone="amber">备用开场白: {detail.alt_greetings_count}</Badge>
                </div>

                <div className="space-y-3 rounded-xl border border-slate-800 bg-surface-950 p-4 text-xs leading-relaxed">
                  <div>
                    <div className="font-semibold text-slate-300">角色描述 (Description)</div>
                    <p className="mt-1 whitespace-pre-wrap text-slate-400 max-h-36 overflow-y-auto">
                      {String(detailInner.description || detail.description || "无")}
                    </p>
                  </div>
                  <div>
                    <div className="font-semibold text-slate-300">开场白 (First Message)</div>
                    <p className="mt-1 whitespace-pre-wrap text-slate-400 max-h-36 overflow-y-auto">
                      {String(detailInner.first_mes || "无")}
                    </p>
                  </div>
                </div>

                <div className="flex items-center justify-between pt-2">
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
