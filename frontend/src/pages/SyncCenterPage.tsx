import { memo, useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { AnimatePresence, motion } from "framer-motion";
import {
  AlertTriangle,
  ArrowRightLeft,
  Check,
  CheckSquare,
  Copy,
  DownloadCloud,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  Maximize2,
  Minimize2,
  PlugZap,
  RefreshCw,
  Search,
  Send,
  Settings2,
  Square,
  Trash2,
  UserSquare2,
  X,
} from "lucide-react";
import { api, formatDateTime } from "@/api/client";
import type {
  CardSummary,
  SyncDeployedCard,
  SyncOverviewResponse,
  SyncTargetConfig,
  SyncTargetType,
} from "@/types";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { PosterGridSkeleton } from "@/components/ui/Skeleton";
import { useToast } from "@/components/ui/Toast";
import { useDebounce } from "@/hooks/useDebounce";

type DragSource = "vault" | SyncTargetType;
type TileSize = "large" | "standard";

interface DragPayload {
  source: DragSource;
  card: CardSummary;
  cardIds: string[];
}

const VAULT_GRID: Record<TileSize, string> = {
  large: "grid grid-cols-2 gap-3 sm:grid-cols-3",
  standard: "grid grid-cols-3 gap-2.5 sm:grid-cols-4",
};

const TARGET_GRID: Record<TileSize, string> = {
  large: "grid grid-cols-2 gap-3 sm:grid-cols-3",
  standard: "grid grid-cols-3 gap-2.5 sm:grid-cols-4",
};

interface SyncPosterTileProps {
  dragId: string;
  source: DragSource;
  card: CardSummary;
  batchIds: string[];
  checked: boolean;
  syncState?: "synced" | "pending";
  onToggleSelect: (id: string) => void;
  onQuickRemove?: (id: string) => void;
  onOpenEditor: (id: string) => void;
}

const SyncPosterTile = memo(function SyncPosterTile({
  dragId,
  source,
  card,
  batchIds,
  checked,
  syncState,
  onToggleSelect,
  onQuickRemove,
  onOpenEditor,
}: SyncPosterTileProps) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: dragId,
    data: {
      source,
      card,
      cardIds: checked && batchIds.length > 0 ? batchIds : [card.id],
    } satisfies DragPayload,
  });

  const imgSrc = card.thumb_url || card.avatar_url;
  const isVault = source === "vault";

  return (
    <div
      ref={setNodeRef}
      {...attributes}
      {...listeners}
      onClick={() => onToggleSelect(card.id)}
      title={
        isVault
          ? "点击选中/取消；按住拖拽至右侧移入客户端"
          : "点击选中/取消；按住拖回左侧卡池或底部移除区"
      }
      className={`cv-card-tile group relative aspect-[2/3] cursor-grab select-none overflow-hidden rounded-2xl border bg-slate-900 transition-all duration-150 active:cursor-grabbing ${
        isDragging
          ? "scale-95 opacity-35 ring-2 ring-indigo-500"
          : checked
            ? isVault
              ? "border-indigo-500 ring-2 ring-indigo-500/80 shadow-lg shadow-indigo-500/20"
              : "border-rose-500 ring-2 ring-rose-500/80 shadow-lg shadow-rose-500/20"
            : "border-line hover:-translate-y-0.5 hover:border-indigo-400/70 hover:shadow-md"
      }`}
    >
      {/* 完整比例立绘展示 */}
      {imgSrc ? (
        <>
          <img
            src={imgSrc}
            alt=""
            aria-hidden="true"
            loading="lazy"
            decoding="async"
            className="pointer-events-none absolute inset-0 h-full w-full scale-110 object-cover opacity-45 blur-xl"
          />
          <img
            src={imgSrc}
            alt={card.name}
            loading="lazy"
            decoding="async"
            draggable={false}
            className="pointer-events-none relative z-[1] h-full w-full object-contain p-0.5 transition-transform duration-200 group-hover:scale-[1.03]"
          />
        </>
      ) : (
        <div className="flex h-full w-full flex-col items-center justify-center bg-gradient-to-br from-slate-800 to-slate-950 text-slate-400">
          <UserSquare2 className="h-10 w-10 opacity-60" />
          <span className="mt-1.5 text-[10px]">{card.source_format.toUpperCase()}</span>
        </div>
      )}

      {/* 左上角：超大直观选择指示框 */}
      <div
        className={`absolute left-2 top-2 z-[4] flex h-7 w-7 items-center justify-center rounded-xl border backdrop-blur-md transition-all ${
          checked
            ? isVault
              ? "border-indigo-400 bg-indigo-600 text-white shadow-md shadow-indigo-600/40"
              : "border-rose-400 bg-rose-600 text-white shadow-md shadow-rose-600/40"
            : "border-white/40 bg-black/45 text-transparent group-hover:border-white/80"
        }`}
      >
        <Check className="h-4 w-4 stroke-[2.75]" />
      </div>

      {/* 右上角：部署/同步状态 & 悬浮快捷按钮 */}
      <div className="absolute right-2 top-2 z-[4] flex items-center gap-1">
        {isVault ? (
          <div className="flex items-center gap-1 group-hover:hidden">
            {card.deployed_targets.includes("sillytavern") && (
              <span className="rounded-md bg-amber-500/85 px-1.5 py-0.5 text-[10px] font-bold text-slate-950 shadow-sm">
                ST
              </span>
            )}
            {card.deployed_targets.includes("rphub") && (
              <span className="rounded-md bg-cyan-400/90 px-1.5 py-0.5 text-[10px] font-bold text-slate-950 shadow-sm">
                RP
              </span>
            )}
          </div>
        ) : (
          <span
            className={`rounded-md px-1.5 py-0.5 text-[10px] font-semibold backdrop-blur-md group-hover:hidden ${
              syncState === "synced"
                ? "bg-emerald-500/80 text-white"
                : "bg-amber-500/85 text-slate-950"
            }`}
          >
            {syncState === "synced" ? "已同步" : "待同步"}
          </span>
        )}

        <div
          className="hidden items-center gap-1 rounded-xl border border-white/20 bg-black/65 p-1 backdrop-blur-md group-hover:flex"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            onClick={() => onOpenEditor(card.id)}
            className="rounded-lg p-1 text-white/90 hover:bg-white/15 hover:text-indigo-300"
            title="打开编辑器查看详情"
          >
            <ExternalLink className="h-3.5 w-3.5" />
          </button>
          {onQuickRemove && (
            <button
              type="button"
              onClick={() => onQuickRemove(card.id)}
              className="rounded-lg p-1 text-white/90 hover:bg-rose-500/40 hover:text-rose-200"
              title="从客户端移出（保留仓库本体）"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* 底部悬浮角色名称 */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 z-[3] bg-gradient-to-t from-black/92 via-black/50 to-transparent px-2.5 pb-2.5 pt-12">
        <div className="truncate text-xs font-bold text-white drop-shadow-[0_1px_3px_rgba(0,0,0,0.95)]">
          {card.name}
        </div>
      </div>
    </div>
  );
});

function DroppableZone({
  id,
  accent,
  activeHighlight,
  hintText,
  children,
}: {
  id: string;
  accent: "amber" | "cyan" | "rose";
  activeHighlight?: boolean;
  hintText?: string;
  children: ReactNode;
}) {
  const { isOver, setNodeRef } = useDroppable({ id });

  const overClass =
    accent === "amber"
      ? "border-amber-500 ring-2 ring-amber-500/45 bg-amber-50/40 dark:bg-amber-950/20"
      : accent === "cyan"
        ? "border-cyan-500 ring-2 ring-cyan-500/45 bg-cyan-50/40 dark:bg-cyan-950/20"
        : "border-rose-500 ring-2 ring-rose-500/45 bg-rose-50/40 dark:bg-rose-950/25";

  const readyClass =
    accent === "rose"
      ? "border-rose-400/70 border-dashed"
      : accent === "amber"
        ? "border-amber-400/60"
        : "border-cyan-400/60";

  return (
    <div
      ref={setNodeRef}
      className={`cv-card-elevated relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border bg-panel transition-all ${
        isOver ? overClass : activeHighlight ? readyClass : "border-line"
      }`}
    >
      {children}
      {isOver && hintText && (
        <div className="pointer-events-none absolute inset-x-4 bottom-4 z-20 rounded-xl border border-white/20 bg-slate-950/85 px-4 py-2.5 text-center text-xs font-semibold text-white shadow-xl backdrop-blur-md">
          {hintText}
        </div>
      )}
    </div>
  );
}

function BottomRemoveDropBar({ sourceLabel }: { sourceLabel: string }) {
  const { isOver, setNodeRef } = useDroppable({ id: "drop-remove-bar" });
  return (
    <motion.div
      ref={setNodeRef}
      initial={{ opacity: 0, y: 24 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: 24 }}
      className={`fixed bottom-5 left-1/2 z-50 flex -translate-x-1/2 items-center gap-2.5 rounded-2xl border-2 border-dashed px-6 py-3.5 text-sm font-semibold shadow-2xl backdrop-blur-xl transition-all ${
        isOver
          ? "scale-105 border-rose-400 bg-rose-600 text-white"
          : "border-rose-500/70 bg-rose-950/90 text-rose-100"
      }`}
    >
      <Trash2 className="h-4 w-4" />
      <span>松手将卡片从 {sourceLabel} 移出（默认保留仓库本体）</span>
    </motion.div>
  );
}

export function SyncCenterPage() {
  const [overview, setOverview] = useState<SyncOverviewResponse | null>(null);
  const [vaultCards, setVaultCards] = useState<CardSummary[]>([]);
  const [vaultTotal, setVaultTotal] = useState(0);
  const [vaultPage, setVaultPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);

  // Fullscreen & card size
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [tileSize, setTileSize] = useState<TileSize>(() => {
    try {
      return window.localStorage.getItem("cardvault-sync-size") === "standard"
        ? "standard"
        : "large";
    } catch {
      return "large";
    }
  });

  // Column search filters
  const [q, setQ] = useState("");
  const debouncedQ = useDebounce(q, 250);
  const [platform, setPlatform] = useState("all");
  const [onlyUndeployed, setOnlyUndeployed] = useState(false);
  const [stFilter, setStFilter] = useState("");
  const [rpFilter, setRpFilter] = useState("");

  // Selections per column
  const [selectedVault, setSelectedVault] = useState<Set<string>>(new Set());
  const [selectedST, setSelectedST] = useState<Set<string>>(new Set());
  const [selectedRP, setSelectedRP] = useState<Set<string>>(new Set());

  // Drag overlay state
  const [activeDrag, setActiveDrag] = useState<DragPayload | null>(null);

  // Remove confirmation modal
  const [removeModal, setRemoveModal] = useState<{
    target: SyncTargetType;
    cardIds: string[];
  } | null>(null);
  const [alsoTrash, setAlsoTrash] = useState(false);
  const [removing, setRemoving] = useState(false);

  // Config / API key modal
  const [configModalTarget, setConfigModalTarget] = useState<SyncTargetType | null>(null);
  const [showKey, setShowKey] = useState(false);
  const [editEndpoint, setEditEndpoint] = useState("");
  const [editTargetApiKey, setEditTargetApiKey] = useState("");
  const [savingConfig, setSavingConfig] = useState(false);
  const [testingTarget, setTestingTarget] = useState<SyncTargetType | null>(null);

  const { notify } = useToast();
  const navigate = useNavigate();

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
  );

  const updateTileSize = (next: TileSize) => {
    setTileSize(next);
    try {
      window.localStorage.setItem("cardvault-sync-size", next);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    if (!isFullscreen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !removeModal && !configModalTarget) {
        setIsFullscreen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isFullscreen, removeModal, configModalTarget]);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [ov, vc] = await Promise.all([
        api.getSyncOverview(),
        api.listCards({
          q: debouncedQ,
          platform_support: platform,
          deployed_to: onlyUndeployed ? "none" : "all",
          page: 1,
          page_size: 60,
        }),
      ]);
      setOverview(ov);
      setVaultCards(vc.items);
      setVaultTotal(vc.total);
      setVaultPage(1);
      setSelectedVault(new Set());
      setSelectedST(new Set());
      setSelectedRP(new Set());
    } catch (err) {
      notify(err instanceof Error ? err.message : "加载同步中心失败", "error");
    } finally {
      setLoading(false);
    }
  }, [debouncedQ, platform, onlyUndeployed, notify]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const loadMoreVault = async () => {
    if (loadingMore || vaultCards.length >= vaultTotal) return;
    setLoadingMore(true);
    try {
      const nextPage = vaultPage + 1;
      const res = await api.listCards({
        q: debouncedQ,
        platform_support: platform,
        deployed_to: onlyUndeployed ? "none" : "all",
        page: nextPage,
        page_size: 60,
      });
      setVaultCards((prev) => {
        const existing = new Set(prev.map((c) => c.id));
        const extra = res.items.filter((c) => !existing.has(c.id));
        return [...prev, ...extra];
      });
      setVaultTotal(res.total);
      setVaultPage(nextPage);
    } catch (err) {
      notify(err instanceof Error ? err.message : "加载更多失败", "error");
    } finally {
      setLoadingMore(false);
    }
  };

  const targetByType = (t: SyncTargetType): SyncTargetConfig | undefined =>
    overview?.targets.find((item) => item.type === t);

  const handleDeploy = async (targetType: SyncTargetType, cardIds: string[]) => {
    if (cardIds.length === 0) return;
    try {
      const res = await api.deployCards(targetType, cardIds);
      if (res.deployed_count > 0) {
        const label = targetType === "sillytavern" ? "SillyTavern 队列" : "RP-Hub";
        notify(
          `已向 ${label} 推送 ${res.deployed_count} 张角色卡${
            res.failed_count > 0 ? `，失败 ${res.failed_count} 张` : ""
          }`,
        );
      } else {
        notify(res.results[0]?.error || "推送失败", "error");
      }
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : "推送失败", "error");
    }
  };

  const handleDragStart = (event: DragStartEvent) => {
    const payload = event.active.data.current as DragPayload | undefined;
    if (payload) {
      setActiveDrag(payload);
    }
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const currentDrag = activeDrag;
    setActiveDrag(null);
    if (!currentDrag) return;
    const overId = event.over?.id ? String(event.over.id) : null;
    if (!overId) return;

    const { source, cardIds } = currentDrag;

    // 1. Deploy / move into SillyTavern or RP-Hub
    if (overId === "drop-sillytavern" && source !== "sillytavern") {
      void handleDeploy("sillytavern", cardIds);
      return;
    }
    if (overId === "drop-rphub" && source !== "rphub") {
      void handleDeploy("rphub", cardIds);
      return;
    }

    // 2. Remove from deployed column back to Vault or bottom drop bar
    if (
      (source === "sillytavern" || source === "rphub") &&
      (overId === "drop-vault-remove" || overId === "drop-remove-bar")
    ) {
      setAlsoTrash(false);
      setRemoveModal({ target: source, cardIds });
    }
  };

  const handleConfirmRemove = async () => {
    if (!removeModal) return;
    setRemoving(true);
    try {
      const res = await api.removeDeployedCards(
        removeModal.target,
        removeModal.cardIds,
        alsoTrash,
      );
      notify(
        `已从客户端移除 ${res.removed_count} 张卡片${
          res.trashed_count > 0 ? `，并移入仓库回收站 ${res.trashed_count} 张` : ""
        }`,
      );
      setRemoveModal(null);
      setAlsoTrash(false);
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : "移除失败", "error");
    } finally {
      setRemoving(false);
    }
  };

  const handleOpenConfig = (t: SyncTargetType) => {
    const cfg = targetByType(t);
    setEditEndpoint(cfg?.endpoint_url ?? "");
    setEditTargetApiKey("");
    setConfigModalTarget(t);
  };

  const handleSaveConfig = async () => {
    if (!configModalTarget) return;
    setSavingConfig(true);
    try {
      await api.updateSyncTarget(configModalTarget, {
        endpoint_url: editEndpoint,
        api_key: editTargetApiKey || undefined,
      });
      notify("目标连接配置已保存");
      setConfigModalTarget(null);
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : "保存配置失败", "error");
    } finally {
      setSavingConfig(false);
    }
  };

  const handleTestTarget = async (t: SyncTargetType) => {
    setTestingTarget(t);
    try {
      const res = await api.testSyncTarget(t);
      notify(res.message, res.reachable ? "success" : "error");
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : "测试连接失败", "error");
    } finally {
      setTestingTarget(null);
    }
  };

  const handlePull = async (t: SyncTargetType) => {
    try {
      const res = await api.pullFromTarget(t);
      notify(res.message);
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : "触发拉取失败", "error");
    }
  };

  const handleRotateApiKey = async () => {
    try {
      await api.rotateSyncApiKey();
      notify("已轮换 CardVault X-API-Key，请同步更新客户端插件配置");
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : "轮换失败", "error");
    }
  };

  const copyApiKey = async () => {
    if (!overview?.api_key) return;
    try {
      await navigator.clipboard.writeText(overview.api_key);
      notify("已复制 X-API-Key");
    } catch {
      notify("复制失败，请手动选中复制", "error");
    }
  };

  const toggleInSet = useCallback(
    (setter: React.Dispatch<React.SetStateAction<Set<string>>>, id: string) => {
      setter((prev) => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      });
    },
    [],
  );

  const toggleSelectAllIds = (
    ids: string[],
    current: Set<string>,
    setter: React.Dispatch<React.SetStateAction<Set<string>>>,
  ) => {
    if (ids.length > 0 && ids.every((id) => current.has(id))) {
      setter(new Set());
    } else {
      setter(new Set(ids));
    }
  };

  const filteredST = useMemo(() => {
    const list = overview?.sillytavern_cards ?? [];
    const needle = stFilter.trim().toLowerCase();
    if (!needle) return list;
    return list.filter((item) => item.card.name.toLowerCase().includes(needle));
  }, [overview?.sillytavern_cards, stFilter]);

  const filteredRP = useMemo(() => {
    const list = overview?.rphub_cards ?? [];
    const needle = rpFilter.trim().toLowerCase();
    if (!needle) return list;
    return list.filter((item) => item.card.name.toLowerCase().includes(needle));
  }, [overview?.rphub_cards, rpFilter]);

  const selectedVaultArray = useMemo(() => Array.from(selectedVault), [selectedVault]);
  const selectedSTArray = useMemo(() => Array.from(selectedST), [selectedST]);
  const selectedRPArray = useMemo(() => Array.from(selectedRP), [selectedRP]);

  const openEditor = useCallback(
    (id: string) => {
      setIsFullscreen(false);
      navigate(`/editor/${id}`);
    },
    [navigate],
  );

  const statusBadge = (cfg: SyncTargetConfig | undefined) => {
    if (!cfg) return <Badge tone="neutral">未知</Badge>;
    if (cfg.status === "online") return <Badge tone="emerald">在线</Badge>;
    if (cfg.status === "error") return <Badge tone="rose">连接异常</Badge>;
    return <Badge tone="neutral">离线</Badge>;
  };

  const draggingDeployed = activeDrag?.source === "sillytavern" || activeDrag?.source === "rphub";
  const draggingFromVault = activeDrag?.source === "vault";

  const renderDeployedColumn = (
    targetType: SyncTargetType,
    title: string,
    accent: "amber" | "cyan",
    items: SyncDeployedCard[],
    filterValue: string,
    setFilterValue: (v: string) => void,
    selectedSet: Set<string>,
    selectedArray: string[],
    setSelectedSet: React.Dispatch<React.SetStateAction<Set<string>>>,
  ) => {
    const cfg = targetByType(targetType);
    const allIds = items.map((i) => i.card_id);
    const allChecked = allIds.length > 0 && allIds.every((id) => selectedSet.has(id));
    const canDropDeploy =
      draggingFromVault || (activeDrag !== null && activeDrag.source !== targetType);

    return (
      <DroppableZone
        id={`drop-${targetType}`}
        accent={accent}
        activeHighlight={canDropDeploy}
        hintText={`松手部署至 ${title}（${activeDrag?.cardIds.length ?? 1} 张）`}
      >
        <div className="space-y-2.5 border-b border-line p-3.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <h2 className="truncate text-sm font-bold text-ink">{title}</h2>
              {statusBadge(cfg)}
            </div>
            <div className="flex items-center gap-1">
              <Button
                size="sm"
                variant="ghost"
                onClick={() => void handleTestTarget(targetType)}
                disabled={testingTarget === targetType}
                title="测试连接"
              >
                <PlugZap className="h-3.5 w-3.5" />
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => void handlePull(targetType)}
                title="拉取远端卡片与标签"
              >
                <DownloadCloud className="h-3.5 w-3.5" />
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => handleOpenConfig(targetType)}
              >
                <Settings2 className="h-3.5 w-3.5" />
                配置
              </Button>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-ink-muted">
            <span>
              已部署 <strong className="text-ink-secondary">{items.length}</strong> 张 · 最后同步:{" "}
              {formatDateTime(cfg?.last_sync_at ?? null)}
            </span>
            {cfg && cfg.pending_commands > 0 && (
              <Badge tone="amber">队列待处理 {cfg.pending_commands}</Badge>
            )}
          </div>

          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-faint" />
              <input
                value={filterValue}
                onChange={(e) => setFilterValue(e.target.value)}
                placeholder="筛选已部署卡片..."
                className="w-full rounded-xl border border-line bg-inset py-1.5 pl-8 pr-2 text-xs text-ink placeholder:text-ink-faint focus:border-indigo-500 focus:outline-none"
              />
            </div>
            {items.length > 0 && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => toggleSelectAllIds(allIds, selectedSet, setSelectedSet)}
              >
                {allChecked ? (
                  <CheckSquare className="h-3.5 w-3.5 text-rose-500" />
                ) : (
                  <Square className="h-3.5 w-3.5" />
                )}
                {allChecked ? "取消" : "全选"}
              </Button>
            )}
          </div>

          {selectedSet.size > 0 && (
            <div className="flex items-center justify-between rounded-xl border border-rose-300 bg-rose-50 px-3 py-2 dark:border-rose-500/35 dark:bg-rose-950/30">
              <span className="text-xs font-semibold text-rose-700 dark:text-rose-200">
                已选 {selectedSet.size} 张（可直接拖回左侧移出）
              </span>
              <Button
                size="sm"
                variant="danger"
                onClick={() => {
                  setAlsoTrash(false);
                  setRemoveModal({
                    target: targetType,
                    cardIds: selectedArray,
                  });
                }}
              >
                <Trash2 className="h-3.5 w-3.5" />
                批量移出
              </Button>
            </div>
          )}
        </div>

        <div className="flex-1 overflow-y-auto p-3">
          {loading ? (
            <PosterGridSkeleton count={6} className={TARGET_GRID[tileSize]} />
          ) : items.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center rounded-xl border border-dashed border-line-strong p-6 text-center text-xs text-ink-muted">
              从左侧仓库拖入角色卡到此处，或点选后点击推送按钮
            </div>
          ) : (
            <div className={TARGET_GRID[tileSize]}>
              {items.map((item) => (
                <SyncPosterTile
                  key={item.mapping_id}
                  dragId={`${targetType}:${item.card_id}`}
                  source={targetType}
                  card={item.card}
                  batchIds={selectedArray}
                  checked={selectedSet.has(item.card_id)}
                  syncState={item.sync_state}
                  onToggleSelect={(id) => toggleInSet(setSelectedSet, id)}
                  onQuickRemove={(id) => {
                    setAlsoTrash(false);
                    setRemoveModal({ target: targetType, cardIds: [id] });
                  }}
                  onOpenEditor={openEditor}
                />
              ))}
            </div>
          )}
        </div>
      </DroppableZone>
    );
  };

  const allVaultIds = vaultCards.map((c) => c.id);
  const allVaultChecked =
    allVaultIds.length > 0 && allVaultIds.every((id) => selectedVault.has(id));

  return (
    <div
      className={
        isFullscreen
          ? "fixed inset-0 z-40 flex flex-col gap-3 bg-canvas p-4"
          : "flex flex-col gap-4"
      }
    >
      {/* 顶部工具栏 */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-ink sm:text-2xl">
            双端同步与调度中心
          </h1>
          <p className="mt-0.5 text-xs text-ink-muted sm:text-sm">
            点击卡片大图一键多选 · 双向拖拽即可完成「移入部署」与「移出客户端」（支持批量拖拽）
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* 卡片大小切换 */}
          <div className="hidden items-center rounded-xl border border-line bg-panel p-1 text-xs sm:flex">
            <button
              type="button"
              onClick={() => updateTileSize("large")}
              className={`rounded-lg px-2.5 py-1 font-medium transition-colors ${
                tileSize === "large"
                  ? "bg-indigo-600 text-white"
                  : "text-ink-muted hover:text-ink"
              }`}
            >
              大图海报
            </button>
            <button
              type="button"
              onClick={() => updateTileSize("standard")}
              className={`rounded-lg px-2.5 py-1 font-medium transition-colors ${
                tileSize === "standard"
                  ? "bg-indigo-600 text-white"
                  : "text-ink-muted hover:text-ink"
              }`}
            >
              紧凑网格
            </button>
          </div>

          <Button
            variant={isFullscreen ? "primary" : "secondary"}
            onClick={() => setIsFullscreen((f) => !f)}
            title={isFullscreen ? "退出全屏视图 (Esc)" : "进入全屏大图调度"}
          >
            {isFullscreen ? (
              <>
                <Minimize2 className="h-4 w-4" />
                退出全屏
              </>
            ) : (
              <>
                <Maximize2 className="h-4 w-4" />
                全屏视图
              </>
            )}
          </Button>

          <Button variant="secondary" onClick={() => handleOpenConfig("sillytavern")}>
            <KeyRound className="h-4 w-4" />
            接入与密钥
          </Button>

          <Button variant="secondary" onClick={() => void loadAll()} disabled={loading}>
            <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
            刷新
          </Button>
        </div>
      </div>

      {/* 三栏全屏拖拽调度面板 */}
      <DndContext
        sensors={sensors}
        onDragStart={handleDragStart}
        onDragEnd={handleDragEnd}
      >
        <div
          className={`grid grid-cols-1 gap-4 xl:grid-cols-3 ${
            isFullscreen ? "min-h-0 flex-1" : "h-[calc(100vh-10rem)] min-h-[620px]"
          }`}
        >
          {/* 左栏: 仓库卡池（同时也是拖回移出落区） */}
          <DroppableZone
            id="drop-vault-remove"
            accent="rose"
            activeHighlight={draggingDeployed}
            hintText={`松手将 ${activeDrag?.cardIds.length ?? 1} 张卡片从客户端移出（保留仓库本体）`}
          >
            <div className="space-y-2.5 border-b border-line p-3.5">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-bold text-ink">
                  仓库卡池 ({vaultCards.length} / {vaultTotal})
                </h2>
                <div className="flex items-center gap-2">
                  <label className="flex cursor-pointer items-center gap-1.5 text-xs text-ink-muted">
                    <input
                      type="checkbox"
                      checked={onlyUndeployed}
                      onChange={(e) => setOnlyUndeployed(e.target.checked)}
                      className="accent-indigo-500"
                    />
                    仅看未部署
                  </label>
                  {vaultCards.length > 0 && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() =>
                        toggleSelectAllIds(allVaultIds, selectedVault, setSelectedVault)
                      }
                    >
                      {allVaultChecked ? (
                        <CheckSquare className="h-3.5 w-3.5 text-indigo-500" />
                      ) : (
                        <Square className="h-3.5 w-3.5" />
                      )}
                      {allVaultChecked ? "取消" : "全选"}
                    </Button>
                  )}
                </div>
              </div>

              <div className="flex gap-2">
                <div className="relative flex-1">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-faint" />
                  <input
                    value={q}
                    onChange={(e) => setQ(e.target.value)}
                    placeholder="实时搜索卡池..."
                    className="w-full rounded-xl border border-line bg-inset py-1.5 pl-8 pr-7 text-xs text-ink placeholder:text-ink-faint focus:border-indigo-500 focus:outline-none"
                  />
                  {q && (
                    <button
                      type="button"
                      onClick={() => setQ("")}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-ink-muted hover:text-ink"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  )}
                </div>
                <select
                  value={platform}
                  onChange={(e) => setPlatform(e.target.value)}
                  className="rounded-xl border border-line bg-inset px-2.5 py-1.5 text-xs text-ink-secondary"
                >
                  <option value="all">全部平台</option>
                  <option value="sillytavern">仅酒馆</option>
                  <option value="rphub">仅 RP-Hub</option>
                  <option value="both">双端通用</option>
                </select>
              </div>

              {selectedVault.size > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-indigo-300 bg-indigo-50 px-3 py-2 dark:border-indigo-500/35 dark:bg-indigo-950/30">
                  <span className="text-xs font-semibold text-indigo-700 dark:text-indigo-200">
                    已选 {selectedVault.size} 张（可按住拖入右侧）
                  </span>
                  <div className="flex items-center gap-1.5">
                    <Button
                      size="sm"
                      variant="primary"
                      onClick={() => void handleDeploy("sillytavern", selectedVaultArray)}
                    >
                      <Send className="h-3 w-3" />
                      推酒馆
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => void handleDeploy("rphub", selectedVaultArray)}
                    >
                      <Send className="h-3 w-3" />
                      推 RP-Hub
                    </Button>
                  </div>
                </div>
              )}
            </div>

            <div className="flex-1 overflow-y-auto p-3">
              {loading ? (
                <PosterGridSkeleton count={6} className={VAULT_GRID[tileSize]} />
              ) : vaultCards.length === 0 ? (
                <div className="flex h-full items-center justify-center rounded-xl border border-dashed border-line-strong text-xs text-ink-muted">
                  暂无符合条件的角色卡
                </div>
              ) : (
                <div className="space-y-3">
                  <div className={VAULT_GRID[tileSize]}>
                    {vaultCards.map((card) => (
                      <SyncPosterTile
                        key={card.id}
                        dragId={`vault:${card.id}`}
                        source="vault"
                        card={card}
                        batchIds={selectedVaultArray}
                        checked={selectedVault.has(card.id)}
                        onToggleSelect={(id) => toggleInSet(setSelectedVault, id)}
                        onOpenEditor={openEditor}
                      />
                    ))}
                  </div>
                  {vaultCards.length < vaultTotal && (
                    <div className="flex justify-center pt-1">
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={loadingMore}
                        onClick={() => void loadMoreVault()}
                      >
                        {loadingMore
                          ? "加载中..."
                          : `加载更多 (${vaultCards.length} / ${vaultTotal})`}
                      </Button>
                    </div>
                  )}
                </div>
              )}
            </div>
          </DroppableZone>

          {/* 中栏: SillyTavern 已部署区 */}
          {renderDeployedColumn(
            "sillytavern",
            "SillyTavern 已部署区",
            "amber",
            filteredST,
            stFilter,
            setStFilter,
            selectedST,
            selectedSTArray,
            setSelectedST,
          )}

          {/* 右栏: RP-Hub 已部署区 */}
          {renderDeployedColumn(
            "rphub",
            "RP-Hub 已部署区",
            "cyan",
            filteredRP,
            rpFilter,
            setRpFilter,
            selectedRP,
            selectedRPArray,
            setSelectedRP,
          )}
        </div>

        {/* 拖动已部署卡片时底部出现的移出确认落条 */}
        <AnimatePresence>
          {draggingDeployed && activeDrag && (
            <BottomRemoveDropBar
              sourceLabel={
                activeDrag.source === "sillytavern" ? "SillyTavern" : "RP-Hub"
              }
            />
          )}
        </AnimatePresence>

        {/* 拖拽悬浮海报 */}
        <DragOverlay>
          {activeDrag ? (
            <div className="flex w-40 flex-col overflow-hidden rounded-2xl border-2 border-indigo-400 bg-slate-900 shadow-2xl ring-4 ring-indigo-500/25">
              <div className="relative aspect-[2/3] w-full bg-slate-950">
                {activeDrag.card.thumb_url || activeDrag.card.avatar_url ? (
                  <img
                    src={activeDrag.card.thumb_url || activeDrag.card.avatar_url || ""}
                    alt={activeDrag.card.name}
                    className="h-full w-full object-contain"
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center text-slate-400">
                    <UserSquare2 className="h-10 w-10" />
                  </div>
                )}
                {activeDrag.cardIds.length > 1 && (
                  <span className="absolute right-2 top-2 rounded-full bg-indigo-600 px-2 py-0.5 text-xs font-bold text-white shadow">
                    +{activeDrag.cardIds.length} 张
                  </span>
                )}
                <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 to-transparent px-2.5 pb-2 pt-8">
                  <div className="truncate text-xs font-bold text-white">
                    {activeDrag.card.name}
                  </div>
                </div>
              </div>
              <div className="flex items-center justify-center gap-1 bg-indigo-600 py-1 text-[11px] font-semibold text-white">
                <ArrowRightLeft className="h-3 w-3" />
                {activeDrag.source === "vault"
                  ? `移入客户端 (${activeDrag.cardIds.length})`
                  : `拖拽调度 (${activeDrag.cardIds.length})`}
              </div>
            </div>
          ) : null}
        </DragOverlay>
      </DndContext>

      {/* 安全移除二次确认弹窗 */}
      <Modal
        open={removeModal !== null}
        onClose={() => setRemoveModal(null)}
        title={`从 ${removeModal?.target === "sillytavern" ? "SillyTavern" : "RP-Hub"} 移除角色卡`}
        maxWidth="max-w-md"
      >
        <div className="space-y-4">
          <div className="flex items-start gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-3.5 text-xs text-emerald-900 dark:border-emerald-500/30 dark:bg-emerald-950/25 dark:text-emerald-100">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
            <div>
              <strong>安全保证：</strong>
              从客户端移除选中的 {removeModal?.cardIds.length ?? 0} 张角色卡，
              <strong>默认不会删除或影响 CardVault 仓库中的角色卡本体</strong>。
            </div>
          </div>

          <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-line bg-inset p-3 text-xs text-ink-secondary">
            <input
              type="checkbox"
              checked={alsoTrash}
              onChange={(e) => setAlsoTrash(e.target.checked)}
              className="accent-rose-500"
            />
            <span>同时将这些角色卡移入仓库回收站（谨慎勾选）</span>
          </label>

          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setRemoveModal(null)}>
              取消
            </Button>
            <Button
              variant="danger"
              disabled={removing}
              onClick={() => void handleConfirmRemove()}
            >
              {removing ? "移除中..." : "确认从客户端移除"}
            </Button>
          </div>
        </div>
      </Modal>

      {/* 双端接入与 API Key 配置弹窗 */}
      <Modal
        open={configModalTarget !== null}
        onClose={() => setConfigModalTarget(null)}
        title="双端同步接入与 X-API-Key 配置"
        maxWidth="max-w-xl"
      >
        <div className="space-y-5">
          <div className="space-y-2 rounded-xl border border-line bg-inset p-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-ink">
                CardVault 入站鉴权密钥 (X-API-Key)
              </span>
              <Button size="sm" variant="ghost" onClick={() => void handleRotateApiKey()}>
                <RefreshCw className="h-3.5 w-3.5" />
                重新生成密钥
              </Button>
            </div>
            <p className="text-[11px] text-ink-muted">
              在 SillyTavern 插件设置或 RP-Hub 环境变量中填入当前密钥与 CardVault 地址。
            </p>
            <div className="flex items-center gap-2">
              <input
                readOnly
                type={showKey ? "text" : "password"}
                value={overview?.api_key ?? ""}
                className="flex-1 rounded-lg border border-line-strong bg-panel px-3 py-1.5 font-mono text-xs text-indigo-600 dark:text-indigo-200"
              />
              <Button size="sm" variant="secondary" onClick={() => setShowKey((s) => !s)}>
                {showKey ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
              </Button>
              <Button size="sm" variant="secondary" onClick={() => void copyApiKey()}>
                <Copy className="h-3.5 w-3.5" />
                复制
              </Button>
            </div>
          </div>

          {configModalTarget === "rphub" ? (
            <div className="space-y-3">
              <div>
                <label className="mb-1 block text-xs text-ink-muted">
                  RP-Hub 服务端地址 (例如 http://192.168.1.10:3000)
                </label>
                <input
                  value={editEndpoint}
                  onChange={(e) => setEditEndpoint(e.target.value)}
                  placeholder="http://your-rphub-host:port"
                  className="w-full rounded-xl border border-line-strong bg-inset px-3 py-2 text-sm text-ink"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-ink-muted">
                  RP-Hub 适配器密钥 (`X-API-Key`，留空则保持原值)
                </label>
                <input
                  type="password"
                  value={editTargetApiKey}
                  onChange={(e) => setEditTargetApiKey(e.target.value)}
                  placeholder={targetByType("rphub")?.api_key_preview || "输入 RP-Hub X-API-Key"}
                  className="w-full rounded-xl border border-line-strong bg-inset px-3 py-2 text-sm text-ink"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <Button variant="secondary" onClick={() => setConfigModalTarget(null)}>
                  取消
                </Button>
                <Button
                  variant="primary"
                  disabled={savingConfig}
                  onClick={() => void handleSaveConfig()}
                >
                  {savingConfig ? "保存中..." : "保存配置"}
                </Button>
              </div>
            </div>
          ) : (
            <div className="space-y-2 rounded-xl border border-line bg-inset p-4 text-xs leading-relaxed text-ink-secondary">
              <div className="font-semibold text-amber-600 dark:text-amber-300">
                SillyTavern 插件接入步骤：
              </div>
              <div>1. 在酒馆「扩展」页面安装本仓库 `st-extension` 目录。</div>
              <div>
                2. 在酒馆扩展设置中展开 <strong>CardVault Sync</strong>，填入当前 CardVault
                访问地址与上方 <code>X-API-Key</code>。
              </div>
              <div>3. 开启自动轮询或点击「上报本地卡片与标签」，即可实现与本页面双向实时同步。</div>
            </div>
          )}
        </div>
      </Modal>
    </div>
  );
}
