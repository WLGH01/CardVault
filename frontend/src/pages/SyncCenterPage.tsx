import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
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
  AlertCircle,
  AlertTriangle,
  ArrowRightLeft,
  Check,
  CheckCircle2,
  CheckSquare,
  Copy,
  DownloadCloud,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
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
import { SYNC_COMPLETED_EVENT, api, formatDateTime, getThumbUrl, triggerAutoSync } from "@/api/client";
import type {
  CardSummary,
  SyncAutoResponse,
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

interface DragItemData {
  source: DragSource;
  card: CardSummary;
}

interface DragPayload extends DragItemData {
  cardIds: string[];
}

const POSTER_GRID: Record<TileSize, string> = {
  large: "grid grid-cols-2 gap-3.5 sm:grid-cols-3 2xl:grid-cols-4",
  standard: "grid grid-cols-3 gap-2.5 sm:grid-cols-4 2xl:grid-cols-5",
};

interface SyncPosterTileProps {
  dragId: string;
  source: DragSource;
  card: CardSummary;
  checked: boolean;
  thumbWidth: 240 | 480;
  syncState?: "synced" | "pending";
  onToggleSelect: (id: string) => void;
  onQuickDeploy?: (id: string) => void;
  onQuickRemove?: (id: string) => void;
  onOpenEditor: (id: string) => void;
}

const SyncPosterTile = memo(function SyncPosterTile({
  dragId,
  source,
  card,
  checked,
  thumbWidth,
  syncState,
  onToggleSelect,
  onQuickDeploy,
  onQuickRemove,
  onOpenEditor,
}: SyncPosterTileProps) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: dragId,
    data: {
      source,
      card,
    } satisfies DragItemData,
  });

  const imgSrc = getThumbUrl(card, thumbWidth);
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
      className={`cv-card-tile group relative aspect-[2/3] cursor-grab select-none overflow-hidden rounded-2xl border bg-gradient-to-b from-slate-800/85 via-slate-900 to-slate-950 transition-all duration-150 active:cursor-grabbing ${
        isDragging
          ? "scale-95 opacity-35 ring-2 ring-indigo-500"
          : checked
            ? isVault
              ? "border-indigo-500 ring-2 ring-indigo-500/80 shadow-lg shadow-indigo-500/20"
              : "border-rose-500 ring-2 ring-rose-500/80 shadow-lg shadow-rose-500/20"
            : "border-line/80 hover:-translate-y-0.5 hover:border-indigo-400/70 hover:shadow-md"
      }`}
    >
      {imgSrc ? (
        <img
          src={imgSrc}
          alt={card.name}
          loading="lazy"
          decoding="async"
          draggable={false}
          className="pointer-events-none relative z-[1] h-full w-full object-contain p-0.5 transition-transform duration-200 group-hover:scale-[1.03]"
        />
      ) : (
        <div className="flex h-full w-full flex-col items-center justify-center bg-gradient-to-br from-slate-800 to-slate-950 text-slate-400">
          <UserSquare2 className="h-10 w-10 opacity-60" />
          <span className="mt-1.5 text-[10px]">{card.source_format.toUpperCase()}</span>
        </div>
      )}

      {/* 左上角超大直观勾选徽章 */}
      <div
        className={`absolute left-2.5 top-2.5 z-[4] flex h-7 w-7 items-center justify-center rounded-xl border transition-all ${
          checked
            ? isVault
              ? "border-indigo-400 bg-indigo-600 text-white shadow-md shadow-indigo-600/40"
              : "border-rose-400 bg-rose-600 text-white shadow-md shadow-rose-600/40"
            : "border-white/40 bg-black/55 text-transparent group-hover:border-white/80"
        }`}
      >
        <Check className="h-4 w-4 stroke-[2.75]" />
      </div>

      {/* 右上角状态标签 & 悬浮快捷操作 */}
      <div className="absolute right-2.5 top-2.5 z-[4] flex items-center gap-1">
        {isVault ? (
          <div className="flex items-center gap-1 group-hover:hidden">
            {card.deployed_targets.includes("sillytavern") && (
              <span className="rounded-md bg-amber-500/90 px-1.5 py-0.5 text-[10px] font-bold text-slate-950 shadow-sm">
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
            className={`rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${
              syncState === "synced"
                ? "bg-emerald-500/90 text-white"
                : "bg-amber-500/90 text-slate-950"
            } group-hover:hidden`}
          >
            {syncState === "synced" ? "已同步" : "待同步"}
          </span>
        )}

        <div
          className="hidden items-center gap-1 rounded-xl border border-white/20 bg-slate-950/80 p-1 group-hover:flex"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
        >
          {onQuickDeploy && (
            <button
              type="button"
              onClick={() => onQuickDeploy(card.id)}
              className="rounded-lg p-1 text-white/90 hover:bg-indigo-500/40 hover:text-indigo-200"
              title="一键推送到当前客户端"
            >
              <Send className="h-3.5 w-3.5" />
            </button>
          )}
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

      {/* 底部悬浮清晰名字 */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 z-[3] bg-gradient-to-t from-black/92 via-black/50 to-transparent px-3 pb-2.5 pt-14">
        <div className="truncate text-sm font-bold text-white drop-shadow-[0_1px_3px_rgba(0,0,0,0.95)]">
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
      ? "border-amber-500 ring-2 ring-amber-500/45 bg-amber-500/10"
      : accent === "cyan"
        ? "border-cyan-500 ring-2 ring-cyan-500/45 bg-cyan-500/10"
        : "border-rose-500 ring-2 ring-rose-500/45 bg-rose-500/10";

  const readyClass =
    accent === "rose"
      ? "border-rose-400/70 border-dashed"
      : accent === "amber"
        ? "border-amber-400/60"
        : "border-cyan-400/60";

  return (
    <div
      ref={setNodeRef}
      className={`cv-glass relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border transition-all ${
        isOver ? overClass : activeHighlight ? readyClass : "border-line/80"
      }`}
    >
      {children}
      {isOver && hintText && (
        <div className="pointer-events-none absolute inset-x-4 bottom-4 z-20 rounded-xl border border-white/25 bg-slate-950/85 px-4 py-2.5 text-center text-xs font-semibold text-white shadow-xl backdrop-blur-md">
          {hintText}
        </div>
      )}
    </div>
  );
}

function DroppableTargetTab({
  targetType,
  label,
  count,
  status,
  isActive,
  accent,
  onClick,
}: {
  targetType: SyncTargetType;
  label: string;
  count: number;
  status?: string;
  isActive: boolean;
  accent: "amber" | "cyan";
  onClick: () => void;
}) {
  const { isOver, setNodeRef } = useDroppable({ id: `drop-tab-${targetType}` });

  const statusDot =
    status === "online"
      ? "bg-emerald-500"
      : status === "error"
        ? "bg-rose-500"
        : "bg-slate-400";

  return (
    <button
      ref={setNodeRef}
      type="button"
      onClick={onClick}
      className={`relative flex flex-1 items-center justify-center gap-2 rounded-xl px-3.5 py-2 text-xs font-semibold transition-all sm:text-sm ${
        isOver
          ? accent === "amber"
            ? "ring-2 ring-amber-400 bg-amber-500/20 text-amber-700 dark:text-amber-200"
            : "ring-2 ring-cyan-400 bg-cyan-500/20 text-cyan-700 dark:text-cyan-200"
          : isActive
            ? "text-white"
            : "text-ink-muted hover:text-ink"
      }`}
    >
      {isActive && (
        <motion.div
          layoutId="sync-active-target-pill"
          transition={{ type: "spring", stiffness: 380, damping: 30 }}
          className={`absolute inset-0 rounded-xl shadow-md ${
            accent === "amber"
              ? "bg-gradient-to-r from-amber-500 to-orange-500 shadow-amber-500/25"
              : "bg-gradient-to-r from-cyan-500 to-indigo-500 shadow-cyan-500/25"
          }`}
        />
      )}
      <span className="relative z-10 flex items-center gap-2">
        <span
          className={`h-2 w-2 rounded-full ${isActive ? "bg-white/95" : statusDot}`}
          title={status === "online" ? "在线" : status === "error" ? "连接异常" : "离线"}
        />
        <span>{label}</span>
        <span
          className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${
            isActive
              ? "bg-black/20 text-white"
              : "bg-panel-subtle text-ink-secondary"
          }`}
        >
          {count}
        </span>
      </span>
    </button>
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

  // Active right-column client tab ("sillytavern" | "rphub")
  const [activeTarget, setActiveTarget] = useState<SyncTargetType>("sillytavern");
  const [slideDir, setSlideDir] = useState<1 | -1>(1);
  const [deployedVisibleCount, setDeployedVisibleCount] = useState(60);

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

  // Search filters
  const [q, setQ] = useState("");
  const debouncedQ = useDebounce(q, 250);
  const [platform, setPlatform] = useState("all");
  const [onlyUndeployed, setOnlyUndeployed] = useState(false);
  const [deployedFilter, setDeployedFilter] = useState("");

  // Selections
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
  const [pullingTarget, setPullingTarget] = useState<SyncTargetType | null>(null);
  const [autoSyncing, setAutoSyncing] = useState(false);
  const [actionResult, setActionResult] = useState<{
    status: "pending" | "success" | "error";
    target: SyncTargetType;
    text: string;
  } | null>(null);

  const vaultScrollRef = useRef<HTMLDivElement | null>(null);
  const vaultSentinelRef = useRef<HTMLDivElement | null>(null);
  const deployedScrollRef = useRef<HTMLDivElement | null>(null);
  const deployedSentinelRef = useRef<HTMLDivElement | null>(null);
  const overviewRef = useRef<SyncOverviewResponse | null>(null);
  const vaultCardsRef = useRef<CardSummary[]>([]);
  const inFlightMutationsRef = useRef(0);
  const prevDeployedSigRef = useRef<string | null>(null);
  const overviewLoadedRef = useRef(false);

  overviewRef.current = overview;
  vaultCardsRef.current = vaultCards;

  const { notify } = useToast();
  const navigate = useNavigate();

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
  );

  const switchTarget = useCallback(
    (next: SyncTargetType) => {
      if (next === activeTarget) return;
      setSlideDir(next === "rphub" ? 1 : -1);
      setActiveTarget(next);
      setDeployedVisibleCount(60);
    },
    [activeTarget],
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

  const refreshOverview = useCallback(async () => {
    try {
      const ov = await api.getSyncOverview();
      setOverview(ov);
    } catch {
      // silent background refresh error
    }
  }, []);

  const loadVaultCards = useCallback(
    async (options?: { silent?: boolean }) => {
      const silent = options?.silent ?? false;
      try {
        const vc = await api.listCards({
          q: debouncedQ,
          platform_support: platform,
          deployed_to: onlyUndeployed ? "none" : "all",
          page: 1,
          page_size: 60,
        });
        setVaultCards(vc.items);
        setVaultTotal(vc.total);
        setVaultPage(1);
        if (!silent) {
          setSelectedVault(new Set());
        }
      } catch (err) {
        if (!silent) {
          notify(err instanceof Error ? err.message : "加载仓库卡池失败", "error");
        }
      }
    },
    [debouncedQ, platform, onlyUndeployed, notify],
  );

  const loadAll = useCallback(
    async (options?: { silent?: boolean }) => {
      const silent = options?.silent ?? false;
      if (!silent) {
        setLoading(true);
      }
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
        overviewLoadedRef.current = true;
        setVaultCards(vc.items);
        setVaultTotal(vc.total);
        setVaultPage(1);
        if (!silent) {
          setSelectedVault(new Set());
          setSelectedST(new Set());
          setSelectedRP(new Set());
        }
      } catch (err) {
        notify(err instanceof Error ? err.message : "加载同步中心失败", "error");
      } finally {
        if (!silent) {
          setLoading(false);
        }
      }
    },
    [debouncedQ, platform, onlyUndeployed, notify],
  );

  useEffect(() => {
    if (!overviewLoadedRef.current) {
      void loadAll();
    } else {
      void loadVaultCards();
    }
  }, [loadAll, loadVaultCards]);

  const runAutoSync = useCallback(
    async (options?: { force?: boolean; cooldownMs?: number }) => {
      setAutoSyncing(true);
      try {
        const res = await triggerAutoSync({
          force: options?.force ?? false,
          cooldownMs: options?.cooldownMs ?? 8000,
        });
        if (res && inFlightMutationsRef.current === 0) {
          await refreshOverview();
          if (
            res.rphub.imported_count > 0 ||
            res.rphub.removed_count > 0 ||
            res.rphub.matched_count > 0
          ) {
            await loadVaultCards({ silent: true });
          }
        }
        return res;
      } finally {
        setAutoSyncing(false);
      }
    },
    [refreshOverview, loadVaultCards],
  );

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void runAutoSync({ cooldownMs: 8000 });
    }, 250);
    return () => window.clearTimeout(timer);
  }, [runAutoSync]);

  useEffect(() => {
    const onSynced = (evt: Event) => {
      if (inFlightMutationsRef.current > 0) return;
      const detail = (evt as CustomEvent<SyncAutoResponse>).detail;
      void refreshOverview();
      if (
        detail &&
        (detail.rphub.imported_count > 0 ||
          detail.rphub.removed_count > 0 ||
          detail.rphub.matched_count > 0)
      ) {
        void loadVaultCards({ silent: true });
      }
    };
    window.addEventListener(SYNC_COMPLETED_EVENT, onSynced);
    return () => window.removeEventListener(SYNC_COMPLETED_EVENT, onSynced);
  }, [refreshOverview, loadVaultCards]);

  const loadMoreVault = useCallback(async () => {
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
  }, [loadingMore, vaultCards.length, vaultTotal, vaultPage, debouncedQ, platform, onlyUndeployed, notify]);

  const targetByType = (t: SyncTargetType): SyncTargetConfig | undefined =>
    overview?.targets.find((item) => item.type === t);

  const handleDeploy = useCallback(
    async (targetType: SyncTargetType, cardIds: string[]) => {
      if (cardIds.length === 0) return;
      const idSet = new Set(cardIds);
      const currentOverview = overviewRef.current;
      const currentVaultCards = vaultCardsRef.current;

      // Build lookup across Vault + deployed lists so ST <-> RP-Hub cross-drag also updates optimistically
      const cardsMap = new Map<string, CardSummary>();
      for (const c of currentVaultCards) {
        cardsMap.set(c.id, c);
      }
      if (currentOverview) {
        for (const item of currentOverview.sillytavern_cards) {
          if (!cardsMap.has(item.card_id)) cardsMap.set(item.card_id, item.card);
        }
        for (const item of currentOverview.rphub_cards) {
          if (!cardsMap.has(item.card_id)) cardsMap.set(item.card_id, item.card);
        }
      }

      const nowIso = new Date().toISOString();
      const listKey = targetType === "sillytavern" ? "sillytavern_cards" : "rphub_cards";
      inFlightMutationsRef.current += 1;

      setOverview((prev) => {
        if (!prev) return prev;
        const existingList = prev[listKey];
        const existingCardIds = new Set(existingList.map((item) => item.card_id));
        const optimisticItems: SyncDeployedCard[] = [];
        for (const cid of cardIds) {
          if (existingCardIds.has(cid)) continue;
          const cardObj = cardsMap.get(cid);
          if (!cardObj) continue;
          const nextTargets = cardObj.deployed_targets.includes(targetType)
            ? cardObj.deployed_targets
            : [...cardObj.deployed_targets, targetType];
          optimisticItems.push({
            mapping_id: `optimistic:${targetType}:${cid}`,
            card_id: cid,
            remote_id: targetType === "sillytavern" ? `pending:${cid}` : cid,
            sync_state: targetType === "sillytavern" ? "pending" : "synced",
            synced_at: nowIso,
            card: { ...cardObj, deployed_targets: nextTargets },
          });
        }
        const nextList = [...optimisticItems, ...existingList];
        return {
          ...prev,
          [listKey]: nextList,
          targets: prev.targets.map((t) =>
            t.type === targetType
              ? {
                  ...t,
                  deployed_count: nextList.length,
                  pending_commands:
                    targetType === "sillytavern"
                      ? t.pending_commands + optimisticItems.length
                      : t.pending_commands,
                }
              : t,
          ),
        };
      });

      if (onlyUndeployed) {
        const removedFromVaultCount = currentVaultCards.filter((c) => idSet.has(c.id)).length;
        setVaultCards((prev) => prev.filter((c) => !idSet.has(c.id)));
        if (removedFromVaultCount > 0) {
          setVaultTotal((prev) => Math.max(0, prev - removedFromVaultCount));
        }
      } else {
        setVaultCards((prev) =>
          prev.map((c) => {
            if (!idSet.has(c.id)) return c;
            if (c.deployed_targets.includes(targetType)) return c;
            return { ...c, deployed_targets: [...c.deployed_targets, targetType] };
          }),
        );
      }
      setSelectedVault(new Set());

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
        await refreshOverview();
        if (res.failed_count > 0) {
          await loadVaultCards({ silent: true });
        }
      } catch (err) {
        await Promise.all([refreshOverview(), loadVaultCards({ silent: true })]);
        notify(err instanceof Error ? err.message : "推送失败", "error");
      } finally {
        inFlightMutationsRef.current = Math.max(0, inFlightMutationsRef.current - 1);
      }
    },
    [onlyUndeployed, notify, refreshOverview, loadVaultCards],
  );

  const handleDragStart = (event: DragStartEvent) => {
    const data = event.active.data.current as DragItemData | undefined;
    if (!data) return;
    let cardIds = [data.card.id];
    if (data.source === "vault" && selectedVault.has(data.card.id) && selectedVault.size > 0) {
      cardIds = Array.from(selectedVault);
    } else if (
      data.source === "sillytavern" &&
      selectedST.has(data.card.id) &&
      selectedST.size > 0
    ) {
      cardIds = Array.from(selectedST);
    } else if (
      data.source === "rphub" &&
      selectedRP.has(data.card.id) &&
      selectedRP.size > 0
    ) {
      cardIds = Array.from(selectedRP);
    }
    setActiveDrag({ ...data, cardIds });
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const currentDrag = activeDrag;
    setActiveDrag(null);
    if (!currentDrag) return;
    const overId = event.over?.id ? String(event.over.id) : null;
    if (!overId) return;

    const { source, cardIds } = currentDrag;

    if ((overId === "drop-sillytavern" || overId === "drop-tab-sillytavern") && source !== "sillytavern") {
      void handleDeploy("sillytavern", cardIds);
      switchTarget("sillytavern");
      return;
    }
    if ((overId === "drop-rphub" || overId === "drop-tab-rphub") && source !== "rphub") {
      void handleDeploy("rphub", cardIds);
      switchTarget("rphub");
      return;
    }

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
    const { target, cardIds } = removeModal;
    const trashFlag = alsoTrash;
    const idSet = new Set(cardIds);
    const listKey = target === "sillytavern" ? "sillytavern_cards" : "rphub_cards";
    const removedFromVaultCount = trashFlag
      ? vaultCardsRef.current.filter((c) => idSet.has(c.id)).length
      : 0;

    inFlightMutationsRef.current += 1;
    setRemoving(true);
    // Optimistically remove from overview & vault badges
    setOverview((prev) => {
      if (!prev) return prev;
      const nextList = prev[listKey].filter((item) => !idSet.has(item.card_id));
      return {
        ...prev,
        [listKey]: nextList,
        targets: prev.targets.map((t) =>
          t.type === target ? { ...t, deployed_count: nextList.length } : t,
        ),
      };
    });
    if (trashFlag) {
      setVaultCards((prev) => prev.filter((c) => !idSet.has(c.id)));
      if (removedFromVaultCount > 0) {
        setVaultTotal((prev) => Math.max(0, prev - removedFromVaultCount));
      }
    } else {
      setVaultCards((prev) =>
        prev.map((c) =>
          idSet.has(c.id)
            ? { ...c, deployed_targets: c.deployed_targets.filter((t) => t !== target) }
            : c,
        ),
      );
    }
    setRemoveModal(null);
    setAlsoTrash(false);
    setSelectedST(new Set());
    setSelectedRP(new Set());

    try {
      const res = await api.removeDeployedCards(target, cardIds, trashFlag);
      notify(
        `已从客户端移除 ${res.removed_count} 张卡片${
          res.trashed_count > 0 ? `，并移入仓库回收站 ${res.trashed_count} 张` : ""
        }`,
      );
      await refreshOverview();
      if (onlyUndeployed && !trashFlag) {
        await loadVaultCards({ silent: true });
      }
    } catch (err) {
      await Promise.all([refreshOverview(), loadVaultCards({ silent: true })]);
      notify(err instanceof Error ? err.message : "移除失败", "error");
    } finally {
      inFlightMutationsRef.current = Math.max(0, inFlightMutationsRef.current - 1);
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
    if (testingTarget === t) return;
    setTestingTarget(t);
    setActionResult({
      status: "pending",
      target: t,
      text: `正在测试 ${t === "sillytavern" ? "SillyTavern 插件" : "RP-Hub 服务端"} 连接...`,
    });
    try {
      const res = await api.testSyncTarget(t);
      notify(res.message, res.reachable ? "success" : "error");
      setActionResult({
        status: res.reachable ? "success" : "error",
        target: t,
        text: res.message,
      });
      await loadAll({ silent: true });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "测试连接失败";
      notify(msg, "error");
      setActionResult({ status: "error", target: t, text: `测试失败: ${msg}` });
    } finally {
      setTestingTarget(null);
    }
  };

  const handlePull = async (t: SyncTargetType) => {
    if (pullingTarget === t) return;
    setPullingTarget(t);
    setActionResult({
      status: "pending",
      target: t,
      text:
        t === "sillytavern"
          ? "正在向 SillyTavern 队列下发拉取指令..."
          : "正在连接 RP-Hub 拉取并执行 MD5/哈希去重比对...",
    });
    try {
      const res = await api.pullFromTarget(t);
      const isErr = res.mode === "direct" && res.message.startsWith("拉取失败");
      notify(res.message, isErr ? "error" : "success");
      setActionResult({
        status: isErr ? "error" : "success",
        target: t,
        text: res.message,
      });
      await loadAll({ silent: true });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "触发拉取失败";
      notify(msg, "error");
      setActionResult({ status: "error", target: t, text: `拉取失败: ${msg}` });
    } finally {
      setPullingTarget(null);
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

  const stAllCards = overview?.sillytavern_cards ?? [];
  const rpAllCards = overview?.rphub_cards ?? [];

  const deployedSignature = useMemo(() => {
    const stSig = stAllCards.map((c) => `${c.card_id}:${c.sync_state}`).join(",");
    const rpSig = rpAllCards.map((c) => `${c.card_id}:${c.sync_state}`).join(",");
    return `${stSig}|${rpSig}`;
  }, [stAllCards, rpAllCards]);

  useEffect(() => {
    if (!overview) return;
    if (prevDeployedSigRef.current === null) {
      prevDeployedSigRef.current = deployedSignature;
      return;
    }
    if (prevDeployedSigRef.current !== deployedSignature) {
      prevDeployedSigRef.current = deployedSignature;
      if (inFlightMutationsRef.current === 0) {
        void loadVaultCards({ silent: true });
      }
    }
  }, [overview, deployedSignature, loadVaultCards]);

  const hasPendingSync = useMemo(() => {
    const anyTargetPending = (overview?.targets ?? []).some((t) => t.pending_commands > 0);
    const anyCardPending =
      stAllCards.some((c) => c.sync_state === "pending") ||
      rpAllCards.some((c) => c.sync_state === "pending");
    return anyTargetPending || anyCardPending;
  }, [overview?.targets, stAllCards, rpAllCards]);

  // Adaptive live background polling for overview state
  useEffect(() => {
    let timerId: number | null = null;
    let disposed = false;

    const schedule = () => {
      if (disposed) return;
      if (timerId !== null) window.clearTimeout(timerId);
      if (document.visibilityState !== "visible" || activeDrag !== null) return;
      const delay = hasPendingSync ? 3000 : 15000;
      timerId = window.setTimeout(async () => {
        if (
          !disposed &&
          document.visibilityState === "visible" &&
          activeDrag === null &&
          inFlightMutationsRef.current === 0
        ) {
          await refreshOverview();
        }
        schedule();
      }, delay);
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        if (inFlightMutationsRef.current === 0) {
          void refreshOverview();
          void runAutoSync({ cooldownMs: 12000 });
        }
        schedule();
      } else if (timerId !== null) {
        window.clearTimeout(timerId);
        timerId = null;
      }
    };

    schedule();
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      disposed = true;
      if (timerId !== null) window.clearTimeout(timerId);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [hasPendingSync, activeDrag, refreshOverview, runAutoSync]);

  const filteredDeployed: SyncDeployedCard[] = useMemo(() => {
    const list = activeTarget === "sillytavern" ? stAllCards : rpAllCards;
    const needle = deployedFilter.trim().toLowerCase();
    if (!needle) return list;
    return list.filter((item) => item.card.name.toLowerCase().includes(needle));
  }, [activeTarget, stAllCards, rpAllCards, deployedFilter]);

  const visibleDeployed = useMemo(
    () => filteredDeployed.slice(0, deployedVisibleCount),
    [filteredDeployed, deployedVisibleCount],
  );

  // Infinite scroll for left Vault column
  useEffect(() => {
    const root = vaultScrollRef.current;
    const sentinel = vaultSentinelRef.current;
    if (!root || !sentinel || vaultCards.length >= vaultTotal) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          void loadMoreVault();
        }
      },
      { root, rootMargin: "220px" },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [vaultCards.length, vaultTotal, loadMoreVault]);

  // Incremental rendering for right Deployed column
  useEffect(() => {
    const root = deployedScrollRef.current;
    const sentinel = deployedSentinelRef.current;
    if (!root || !sentinel || visibleDeployed.length >= filteredDeployed.length) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setDeployedVisibleCount((prev) => Math.min(filteredDeployed.length, prev + 60));
        }
      },
      { root, rootMargin: "220px" },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [visibleDeployed.length, filteredDeployed.length]);

  const handleToggleVault = useCallback(
    (id: string) => toggleInSet(setSelectedVault, id),
    [toggleInSet],
  );
  const handleToggleDeployed = useCallback(
    (id: string) => {
      if (activeTarget === "sillytavern") {
        toggleInSet(setSelectedST, id);
      } else {
        toggleInSet(setSelectedRP, id);
      }
    },
    [activeTarget, toggleInSet],
  );
  const handleQuickDeploy = useCallback(
    (id: string) => {
      void handleDeploy(activeTarget, [id]);
    },
    [activeTarget, handleDeploy],
  );
  const handleQuickRemove = useCallback(
    (id: string) => {
      setAlsoTrash(false);
      setRemoveModal({ target: activeTarget, cardIds: [id] });
    },
    [activeTarget],
  );

  const activeSelectedSet = activeTarget === "sillytavern" ? selectedST : selectedRP;
  const setActiveSelectedSet = activeTarget === "sillytavern" ? setSelectedST : setSelectedRP;
  const activeSelectedArray = useMemo(
    () => Array.from(activeSelectedSet),
    [activeSelectedSet],
  );
  const selectedVaultArray = useMemo(() => Array.from(selectedVault), [selectedVault]);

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

  const draggingDeployed =
    activeDrag?.source === "sillytavern" || activeDrag?.source === "rphub";
  const draggingFromVault = activeDrag?.source === "vault";

  const stConfig = targetByType("sillytavern");
  const rpConfig = targetByType("rphub");
  const activeCfg = activeTarget === "sillytavern" ? stConfig : rpConfig;
  const activeTitle =
    activeTarget === "sillytavern" ? "SillyTavern 已部署区" : "RP-Hub 已部署区";
  const activeAccent: "amber" | "cyan" =
    activeTarget === "sillytavern" ? "amber" : "cyan";

  const allVaultIds = vaultCards.map((c) => c.id);
  const allVaultChecked =
    allVaultIds.length > 0 && allVaultIds.every((id) => selectedVault.has(id));

  const allDeployedIds = filteredDeployed.map((i) => i.card_id);
  const allDeployedChecked =
    allDeployedIds.length > 0 && allDeployedIds.every((id) => activeSelectedSet.has(id));

  const secondaryTarget: SyncTargetType =
    activeTarget === "sillytavern" ? "rphub" : "sillytavern";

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
            宽屏双栏大图展示 · 点击角色卡直接多选 · 双向拖拽完成移入部署与移出客户端
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="cv-glass-pill hidden items-center rounded-xl border border-line/80 p-1 text-xs sm:flex">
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

          <Button variant="secondary" onClick={() => handleOpenConfig(activeTarget)}>
            <KeyRound className="h-4 w-4" />
            接入与密钥
          </Button>

          <Button
            variant="secondary"
            onClick={() => {
              void loadAll();
              void runAutoSync({ force: true });
            }}
            disabled={loading}
          >
            <RefreshCw className={`h-4 w-4 ${loading || autoSyncing ? "animate-spin" : ""}`} />
            {autoSyncing ? "同步中..." : "刷新"}
          </Button>
        </div>
      </div>

      {/* 宽敞双栏拖拽调度面板 */}
      <DndContext
        sensors={sensors}
        onDragStart={handleDragStart}
        onDragEnd={handleDragEnd}
      >
        <div
          className={`grid grid-cols-1 gap-4 lg:grid-cols-2 ${
            isFullscreen ? "min-h-0 flex-1" : "h-[calc(100vh-10rem)] min-h-[620px]"
          }`}
        >
          {/* 左栏: 仓库卡池（也是拖回移出落区） */}
          <DroppableZone
            id="drop-vault-remove"
            accent="rose"
            activeHighlight={draggingDeployed}
            hintText={`松手将 ${activeDrag?.cardIds.length ?? 1} 张卡片从客户端移出（保留仓库本体）`}
          >
            <div className="space-y-3 border-b border-line/70 p-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <h2 className="text-base font-bold text-ink">仓库卡池</h2>
                  <Badge tone="indigo">
                    {vaultCards.length} / {vaultTotal}
                  </Badge>
                </div>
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
                      {allVaultChecked ? "取消全选" : "全选"}
                    </Button>
                  )}
                </div>
              </div>

              <div className="flex gap-2">
                <div className="relative flex-1">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-faint" />
                  <input
                    value={q}
                    onChange={(e) => setQ(e.target.value)}
                    placeholder="实时搜索卡池名称、标签..."
                    className="w-full rounded-xl border border-line bg-inset/85 py-2 pl-8 pr-7 text-xs text-ink placeholder:text-ink-faint focus:border-indigo-500 focus:outline-none"
                  />
                  {q && (
                    <button
                      type="button"
                      onClick={() => setQ("")}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-ink-muted hover:text-ink"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
                <select
                  value={platform}
                  onChange={(e) => setPlatform(e.target.value)}
                  className="rounded-xl border border-line bg-inset/85 px-3 py-2 text-xs text-ink-secondary"
                >
                  <option value="all">全部平台</option>
                  <option value="sillytavern">仅酒馆</option>
                  <option value="rphub">仅 RP-Hub</option>
                  <option value="both">双端通用</option>
                </select>
              </div>

              {selectedVault.size > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-indigo-400/40 bg-indigo-500/10 px-3 py-2 backdrop-blur-md">
                  <span className="text-xs font-semibold text-indigo-700 dark:text-indigo-200">
                    已选 {selectedVault.size} 张（可直接拖入右侧）
                  </span>
                  <div className="flex items-center gap-1.5">
                    <Button
                      size="sm"
                      variant="primary"
                      onClick={() => void handleDeploy(activeTarget, selectedVaultArray)}
                    >
                      <Send className="h-3 w-3" />
                      推入 {activeTarget === "sillytavern" ? "SillyTavern" : "RP-Hub"}
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => void handleDeploy(secondaryTarget, selectedVaultArray)}
                    >
                      <Send className="h-3 w-3" />
                      推入 {secondaryTarget === "sillytavern" ? "SillyTavern" : "RP-Hub"}
                    </Button>
                  </div>
                </div>
              )}
            </div>

            <div ref={vaultScrollRef} className="flex-1 overflow-y-auto p-3.5">
              {loading ? (
                <PosterGridSkeleton count={8} className={POSTER_GRID[tileSize]} />
              ) : vaultCards.length === 0 ? (
                <div className="flex h-full items-center justify-center rounded-xl border border-dashed border-line-strong text-xs text-ink-muted">
                  暂无符合条件的角色卡
                </div>
              ) : (
                <div className="space-y-3">
                  <div className={POSTER_GRID[tileSize]}>
                    {vaultCards.map((card) => (
                      <SyncPosterTile
                        key={card.id}
                        dragId={`vault:${card.id}`}
                        source="vault"
                        card={card}
                        checked={selectedVault.has(card.id)}
                        thumbWidth={tileSize === "standard" ? 240 : 480}
                        onToggleSelect={handleToggleVault}
                        onQuickDeploy={handleQuickDeploy}
                        onOpenEditor={openEditor}
                      />
                    ))}
                  </div>
                  {vaultCards.length < vaultTotal && (
                    <div ref={vaultSentinelRef} className="flex justify-center pt-1">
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

          {/* 右栏: SillyTavern / RP-Hub 动画切换部署区 */}
          <DroppableZone
            id={`drop-${activeTarget}`}
            accent={activeAccent}
            activeHighlight={draggingFromVault || (activeDrag !== null && activeDrag.source !== activeTarget)}
            hintText={`松手部署至 ${activeTitle}（${activeDrag?.cardIds.length ?? 1} 张）`}
          >
            <div className="space-y-3 border-b border-line/70 p-4">
              {/* 客户端动画切换按钮组（兼作拖拽落点） */}
              <div className="cv-glass-pill flex items-center gap-1.5 rounded-2xl border border-line/80 p-1">
                <DroppableTargetTab
                  targetType="sillytavern"
                  label="SillyTavern 已部署区"
                  count={stAllCards.length}
                  status={stConfig?.status}
                  isActive={activeTarget === "sillytavern"}
                  accent="amber"
                  onClick={() => switchTarget("sillytavern")}
                />
                <DroppableTargetTab
                  targetType="rphub"
                  label="RP-Hub 已部署区"
                  count={rpAllCards.length}
                  status={rpConfig?.status}
                  isActive={activeTarget === "rphub"}
                  accent="cyan"
                  onClick={() => switchTarget("rphub")}
                />
              </div>

              {/* 当前客户端操作与状态条 */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 text-xs text-ink-muted">
                  {statusBadge(activeCfg)}
                  <span>
                    最后同步: {formatDateTime(activeCfg?.last_sync_at ?? null)}
                  </span>
                  {activeCfg && activeCfg.pending_commands > 0 && (
                    <>
                      <Badge tone="amber">队列待处理 {activeCfg.pending_commands}</Badge>
                      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-600 dark:text-amber-300">
                        <Loader2 className="h-3 w-3 animate-spin" />
                        自动同步中
                      </span>
                    </>
                  )}
                </div>

                <div className="flex items-center gap-1">
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => void handleTestTarget(activeTarget)}
                    disabled={testingTarget === activeTarget}
                    title="测试连接"
                  >
                    {testingTarget === activeTarget ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <PlugZap className="h-3.5 w-3.5" />
                    )}
                    {testingTarget === activeTarget ? "测试中..." : "测试"}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => void handlePull(activeTarget)}
                    disabled={pullingTarget === activeTarget}
                    title="拉取远端卡片与标签"
                  >
                    {pullingTarget === activeTarget ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <DownloadCloud className="h-3.5 w-3.5" />
                    )}
                    {pullingTarget === activeTarget ? "拉取中..." : "拉取"}
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => handleOpenConfig(activeTarget)}
                  >
                    <Settings2 className="h-3.5 w-3.5" />
                    配置
                  </Button>
                </div>
              </div>

              {actionResult && actionResult.target === activeTarget && (
                <div
                  className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs ${
                    actionResult.status === "pending"
                      ? "border-indigo-300/70 bg-indigo-500/10 text-indigo-700 dark:border-indigo-500/40 dark:text-indigo-200"
                      : actionResult.status === "success"
                        ? "border-emerald-300/70 bg-emerald-500/10 text-emerald-700 dark:border-emerald-500/40 dark:text-emerald-200"
                        : "border-rose-300/70 bg-rose-500/10 text-rose-700 dark:border-rose-500/40 dark:text-rose-200"
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-2">
                    {actionResult.status === "pending" ? (
                      <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                    ) : actionResult.status === "success" ? (
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                    ) : (
                      <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                    )}
                    <span className="break-words">{actionResult.text}</span>
                  </div>
                  {actionResult.status !== "pending" && (
                    <button
                      type="button"
                      onClick={() => setActionResult(null)}
                      className="shrink-0 rounded p-0.5 opacity-70 hover:opacity-100"
                      title="关闭提示"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              )}

              <div className="flex items-center gap-2">
                <div className="relative flex-1">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-faint" />
                  <input
                    value={deployedFilter}
                    onChange={(e) => {
                      setDeployedFilter(e.target.value);
                      setDeployedVisibleCount(60);
                    }}
                    placeholder={`筛选 ${activeTarget === "sillytavern" ? "SillyTavern" : "RP-Hub"} 已部署卡片...`}
                    className="w-full rounded-xl border border-line bg-inset/85 py-2 pl-8 pr-7 text-xs text-ink placeholder:text-ink-faint focus:border-indigo-500 focus:outline-none"
                  />
                  {deployedFilter && (
                    <button
                      type="button"
                      onClick={() => {
                        setDeployedFilter("");
                        setDeployedVisibleCount(60);
                      }}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-ink-muted hover:text-ink"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
                {filteredDeployed.length > 0 && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() =>
                      toggleSelectAllIds(
                        allDeployedIds,
                        activeSelectedSet,
                        setActiveSelectedSet,
                      )
                    }
                  >
                    {allDeployedChecked ? (
                      <CheckSquare className="h-3.5 w-3.5 text-rose-500" />
                    ) : (
                      <Square className="h-3.5 w-3.5" />
                    )}
                    {allDeployedChecked ? "取消全选" : "全选"}
                  </Button>
                )}
              </div>

              {activeSelectedSet.size > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-400/40 bg-rose-500/10 px-3 py-2 backdrop-blur-md">
                  <span className="text-xs font-semibold text-rose-700 dark:text-rose-200">
                    已选 {activeSelectedSet.size} 张（拖回左栏即可移出）
                  </span>
                  <Button
                    size="sm"
                    variant="danger"
                    onClick={() => {
                      setAlsoTrash(false);
                      setRemoveModal({
                        target: activeTarget,
                        cardIds: activeSelectedArray,
                      });
                    }}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    批量移出
                  </Button>
                </div>
              )}
            </div>

            <div ref={deployedScrollRef} className="relative flex-1 overflow-y-auto overflow-x-hidden p-3.5">
              {loading ? (
                <PosterGridSkeleton count={8} className={POSTER_GRID[tileSize]} />
              ) : (
                <motion.div
                  key={activeTarget}
                  initial={{ opacity: 0.4, x: slideDir * 16 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ duration: 0.12, ease: "easeOut" }}
                  className="h-full"
                >
                  {filteredDeployed.length === 0 ? (
                    <div className="flex h-full flex-col items-center justify-center rounded-xl border border-dashed border-line-strong p-6 text-center text-xs text-ink-muted">
                      从左侧仓库拖入角色卡到此处，或点选后点击推送按钮
                    </div>
                  ) : (
                    <div className="space-y-3">
                      <div className={POSTER_GRID[tileSize]}>
                        {visibleDeployed.map((item) => (
                          <SyncPosterTile
                            key={item.mapping_id}
                            dragId={`${activeTarget}:${item.card_id}`}
                            source={activeTarget}
                            card={item.card}
                            checked={activeSelectedSet.has(item.card_id)}
                            thumbWidth={tileSize === "standard" ? 240 : 480}
                            syncState={item.sync_state}
                            onToggleSelect={handleToggleDeployed}
                            onQuickRemove={handleQuickRemove}
                            onOpenEditor={openEditor}
                          />
                        ))}
                      </div>
                      {visibleDeployed.length < filteredDeployed.length && (
                        <div ref={deployedSentinelRef} className="flex justify-center pt-1">
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() =>
                              setDeployedVisibleCount((prev) =>
                                Math.min(filteredDeployed.length, prev + 60),
                              )
                            }
                          >
                            显示更多 ({visibleDeployed.length} / {filteredDeployed.length})
                          </Button>
                        </div>
                      )}
                    </div>
                  )}
                </motion.div>
              )}
            </div>
          </DroppableZone>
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
            <div className="flex w-44 flex-col overflow-hidden rounded-2xl border-2 border-indigo-400 bg-slate-900 shadow-2xl ring-4 ring-indigo-500/25">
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
              <div className="flex items-center justify-center gap-1 bg-indigo-600 py-1.5 text-[11px] font-semibold text-white">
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
          <div className="flex items-start gap-3 rounded-xl border border-emerald-200 bg-emerald-50/90 p-3.5 text-xs text-emerald-900 dark:border-emerald-500/30 dark:bg-emerald-950/35 dark:text-emerald-100">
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
              在 SillyTavern 插件设置中填入当前密钥与 CardVault 地址。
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

          <div className="cv-glass-pill flex gap-1 rounded-xl border border-line p-1 text-xs">
            <button
              type="button"
              onClick={() => handleOpenConfig("sillytavern")}
              className={`flex-1 rounded-lg py-1.5 font-medium transition-colors ${
                configModalTarget === "sillytavern"
                  ? "bg-indigo-600 text-white"
                  : "text-ink-muted hover:text-ink"
              }`}
            >
              SillyTavern 插件接入
            </button>
            <button
              type="button"
              onClick={() => handleOpenConfig("rphub")}
              className={`flex-1 rounded-lg py-1.5 font-medium transition-colors ${
                configModalTarget === "rphub"
                  ? "bg-indigo-600 text-white"
                  : "text-ink-muted hover:text-ink"
              }`}
            >
              RP-Hub 服务端配置
            </button>
          </div>

          {configModalTarget === "rphub" ? (
            <div className="space-y-3">
              <div>
                <label className="mb-1 block text-xs text-ink-muted">
                  RP-Hub 服务端地址 (例如 http://192.168.3.20:18080)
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
                  RP-Hub 同步密钥 (`X-API-Key`，留空则保持原值)
                </label>
                <input
                  type="password"
                  value={editTargetApiKey}
                  onChange={(e) => setEditTargetApiKey(e.target.value)}
                  placeholder={targetByType("rphub")?.api_key_preview || "输入 RP-Hub .cardvault_sync_key"}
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
              <div>1. 已自动安装到酒馆扩展目录 `Extensions/cardvault-sync`（刷新酒馆页面即可见）。</div>
              <div>
                2. 在酒馆「扩展」面板展开 <strong>CardVault 中央仓库同步</strong>，填入 CardVault 访问地址与上方 <code>X-API-Key</code>。
              </div>
              <div>3. 开启自动轮询或点击「上报卡片与标签」，即可实现双向实时同步。</div>
            </div>
          )}
        </div>
      </Modal>
    </div>
  );
}
