import { useEffect, useState, type ReactNode } from "react";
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
import { CSS } from "@dnd-kit/utilities";
import {
  AlertTriangle,
  Copy,
  DownloadCloud,
  Eye,
  EyeOff,
  GripVertical,
  KeyRound,
  PlugZap,
  RefreshCw,
  Search,
  Send,
  Settings2,
  Trash2,
  UserSquare2,
} from "lucide-react";
import { api, formatDateTime } from "@/api/client";
import type {
  CardSummary,
  SyncDeployedCard,
  SyncOverviewResponse,
  SyncTargetConfig,
  SyncTargetType,
} from "@/types";
import { Badge, platformLabel } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { useToast } from "@/components/ui/Toast";

function DraggableVaultCard({
  card,
  checked,
  onToggle,
}: {
  card: CardSummary;
  checked: boolean;
  onToggle: () => void;
}) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: card.id,
    data: { card },
  });
  const style = transform ? { transform: CSS.Translate.toString(transform) } : undefined;
  const pInfo = platformLabel(card.platform_support);

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={`flex items-center gap-2.5 rounded-xl border p-2.5 transition-colors ${
        isDragging
          ? "opacity-40 border-indigo-500 bg-surface-800"
          : checked
            ? "border-indigo-500/70 bg-indigo-950/25"
            : "border-slate-800 bg-surface-950/80 hover:border-slate-700"
      }`}
    >
      <input
        type="checkbox"
        checked={checked}
        onChange={onToggle}
        className="h-4 w-4 shrink-0 accent-indigo-500"
      />
      <button
        type="button"
        {...attributes}
        {...listeners}
        className="cursor-grab rounded p-1 text-slate-500 hover:bg-surface-800 hover:text-slate-300 active:cursor-grabbing"
        title="拖拽至右侧酒馆或 RP-Hub 区域"
      >
        <GripVertical className="h-4 w-4" />
      </button>
      {card.avatar_url ? (
        <img
          src={card.avatar_url}
          alt={card.name}
          className="h-10 w-10 shrink-0 rounded-lg object-cover border border-slate-700"
        />
      ) : (
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-surface-800 text-slate-500">
          <UserSquare2 className="h-5 w-5" />
        </div>
      )}
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <span className="truncate text-sm font-medium text-white">{card.name}</span>
          <Badge tone={pInfo.tone}>{pInfo.label}</Badge>
        </div>
        <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-slate-400">
          <span>{card.source_format.toUpperCase()}</span>
          {card.deployed_targets.includes("sillytavern") && (
            <span className="rounded bg-amber-500/15 px-1.5 py-0.2 text-amber-300">ST</span>
          )}
          {card.deployed_targets.includes("rphub") && (
            <span className="rounded bg-cyan-500/15 px-1.5 py-0.2 text-cyan-300">RP-Hub</span>
          )}
        </div>
      </div>
    </div>
  );
}

function DroppableZone({
  id,
  accent,
  children,
}: {
  id: string;
  accent: "amber" | "cyan";
  children: ReactNode;
}) {
  const { isOver, setNodeRef } = useDroppable({ id });
  const ring =
    accent === "amber"
      ? "border-amber-500 bg-amber-950/20 ring-2 ring-amber-500/40"
      : "border-cyan-500 bg-cyan-950/20 ring-2 ring-cyan-500/40";

  return (
    <div
      ref={setNodeRef}
      className={`flex h-[640px] flex-col rounded-2xl border transition-all ${
        isOver ? ring : "border-slate-800 bg-surface-900"
      }`}
    >
      {children}
    </div>
  );
}

export function SyncCenterPage() {
  const [overview, setOverview] = useState<SyncOverviewResponse | null>(null);
  const [vaultCards, setVaultCards] = useState<CardSummary[]>([]);
  const [loading, setLoading] = useState(true);

  // Filters on left vault column
  const [q, setQ] = useState("");
  const [platform, setPlatform] = useState("all");
  const [onlyUndeployed, setOnlyUndeployed] = useState(false);

  // Selections per column
  const [selectedVault, setSelectedVault] = useState<Set<string>>(new Set());
  const [selectedST, setSelectedST] = useState<Set<string>>(new Set());
  const [selectedRP, setSelectedRP] = useState<Set<string>>(new Set());

  // Drag overlay
  const [draggingCard, setDraggingCard] = useState<CardSummary | null>(null);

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

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
  );

  const loadAll = async () => {
    setLoading(true);
    try {
      const [ov, vc] = await Promise.all([
        api.getSyncOverview(),
        api.listCards({
          q,
          platform_support: platform,
          deployed_to: onlyUndeployed ? "none" : "all",
          page: 1,
          page_size: 200,
        }),
      ]);
      setOverview(ov);
      setVaultCards(vc.items);
      setSelectedVault(new Set());
      setSelectedST(new Set());
      setSelectedRP(new Set());
    } catch (err) {
      notify(err instanceof Error ? err.message : "加载同步中心失败", "error");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadAll();
  }, [platform, onlyUndeployed]);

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
    const card = (event.active.data.current as { card?: CardSummary } | undefined)?.card;
    if (card) setDraggingCard(card);
  };

  const handleDragEnd = (event: DragEndEvent) => {
    setDraggingCard(null);
    const overId = event.over?.id;
    const cardId = String(event.active.id);
    if (overId === "drop-sillytavern") {
      void handleDeploy("sillytavern", [cardId]);
    } else if (overId === "drop-rphub") {
      void handleDeploy("rphub", [cardId]);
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

  const toggleInSet = (
    setter: React.Dispatch<React.SetStateAction<Set<string>>>,
    id: string,
  ) => {
    setter((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const statusBadge = (cfg: SyncTargetConfig | undefined) => {
    if (!cfg) return <Badge tone="neutral">未知</Badge>;
    if (cfg.status === "online") return <Badge tone="emerald">在线</Badge>;
    if (cfg.status === "error") return <Badge tone="rose">连接异常</Badge>;
    return <Badge tone="neutral">离线</Badge>;
  };

  const renderDeployedColumn = (
    targetType: SyncTargetType,
    title: string,
    accent: "amber" | "cyan",
    items: SyncDeployedCard[],
    selectedSet: Set<string>,
    setSelectedSet: React.Dispatch<React.SetStateAction<Set<string>>>,
  ) => {
    const cfg = targetByType(targetType);
    return (
      <DroppableZone id={`drop-${targetType}`} accent={accent}>
        <div className="border-b border-slate-800 p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <h2 className="text-base font-semibold text-white">{title}</h2>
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

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
            <span>
              已部署 {items.length} 张 · 最后同步: {formatDateTime(cfg?.last_sync_at ?? null)}
            </span>
            {cfg && cfg.pending_commands > 0 && (
              <Badge tone="amber">队列待处理 {cfg.pending_commands}</Badge>
            )}
          </div>

          {selectedSet.size > 0 && (
            <div className="flex items-center justify-between rounded-xl border border-rose-500/30 bg-rose-950/25 px-3 py-2">
              <span className="text-xs text-rose-200">已选 {selectedSet.size} 张</span>
              <Button
                size="sm"
                variant="danger"
                onClick={() => {
                  setAlsoTrash(false);
                  setRemoveModal({
                    target: targetType,
                    cardIds: Array.from(selectedSet),
                  });
                }}
              >
                <Trash2 className="h-3.5 w-3.5" />
                批量移除
              </Button>
            </div>
          )}
        </div>

        <div className="flex-1 overflow-y-auto p-3 space-y-2">
          {items.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center rounded-xl border border-dashed border-slate-800 p-6 text-center text-xs text-slate-500">
              从左侧仓库拖拽角色卡到此处，或勾选后点击推送按钮
            </div>
          ) : (
            items.map((item) => {
              const checked = selectedSet.has(item.card_id);
              return (
                <div
                  key={item.mapping_id}
                  className={`flex items-center gap-2.5 rounded-xl border p-2.5 ${
                    checked
                      ? "border-rose-500/60 bg-rose-950/20"
                      : "border-slate-800 bg-surface-950/70"
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleInSet(setSelectedSet, item.card_id)}
                    className="h-4 w-4 shrink-0 accent-rose-500"
                  />
                  {item.card.avatar_url ? (
                    <img
                      src={item.card.avatar_url}
                      alt={item.card.name}
                      className="h-10 w-10 shrink-0 rounded-lg object-cover border border-slate-700"
                    />
                  ) : (
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-surface-800 text-slate-500">
                      <UserSquare2 className="h-5 w-5" />
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-sm font-medium text-white">
                        {item.card.name}
                      </span>
                      <Badge tone={item.sync_state === "synced" ? "emerald" : "amber"}>
                        {item.sync_state === "synced" ? "已同步" : "待插件同步"}
                      </Badge>
                    </div>
                    <div className="mt-0.5 truncate text-[11px] text-slate-500">
                      {formatDateTime(item.synced_at)}
                    </div>
                  </div>
                  <button
                    onClick={() => {
                      setAlsoTrash(false);
                      setRemoveModal({
                        target: targetType,
                        cardIds: [item.card_id],
                      });
                    }}
                    className="rounded-lg p-1.5 text-slate-400 hover:bg-surface-800 hover:text-rose-400"
                    title="从客户端移除（默认保留仓库本体）"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              );
            })
          )}
        </div>
      </DroppableZone>
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white">双端同步与调度中心</h1>
          <p className="mt-1 text-sm text-slate-400">
            拖拽仓库角色卡至 SillyTavern 或 RP-Hub 已部署区触发同步，支持批量推送与安全移除
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" onClick={() => handleOpenConfig("sillytavern")}>
            <KeyRound className="h-4 w-4" />
            接口密钥与接入配置
          </Button>
          <Button variant="secondary" onClick={() => void loadAll()} disabled={loading}>
            <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
            刷新状态
          </Button>
        </div>
      </div>

      {/* 三栏拖拽调度面板 */}
      <DndContext
        sensors={sensors}
        onDragStart={handleDragStart}
        onDragEnd={handleDragEnd}
      >
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
          {/* 左栏: 仓库卡池 */}
          <div className="flex h-[640px] flex-col rounded-2xl border border-slate-800 bg-surface-900">
            <div className="space-y-3 border-b border-slate-800 p-4">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-semibold text-white">
                  仓库卡池 ({vaultCards.length})
                </h2>
                <label className="flex cursor-pointer items-center gap-1.5 text-xs text-slate-400">
                  <input
                    type="checkbox"
                    checked={onlyUndeployed}
                    onChange={(e) => setOnlyUndeployed(e.target.checked)}
                    className="accent-indigo-500"
                  />
                  仅看未部署
                </label>
              </div>

              <div className="flex gap-2">
                <div className="relative flex-1">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
                  <input
                    value={q}
                    onChange={(e) => setQ(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void loadAll();
                    }}
                    placeholder="搜索卡池..."
                    className="w-full rounded-xl border border-slate-700/80 bg-surface-950 py-1.5 pl-8 pr-2 text-xs text-slate-100"
                  />
                </div>
                <select
                  value={platform}
                  onChange={(e) => setPlatform(e.target.value)}
                  className="rounded-xl border border-slate-700/80 bg-surface-950 px-2.5 py-1.5 text-xs text-slate-200"
                >
                  <option value="all">全部平台</option>
                  <option value="sillytavern">仅酒馆</option>
                  <option value="rphub">仅 RP-Hub</option>
                  <option value="both">双端通用</option>
                </select>
              </div>

              {selectedVault.size > 0 && (
                <div className="flex flex-wrap items-center gap-2 rounded-xl border border-indigo-500/30 bg-indigo-950/25 p-2">
                  <span className="text-xs text-indigo-200">已选 {selectedVault.size}:</span>
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={() =>
                      void handleDeploy("sillytavern", Array.from(selectedVault))
                    }
                  >
                    <Send className="h-3 w-3" />
                    加入酒馆
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => void handleDeploy("rphub", Array.from(selectedVault))}
                  >
                    <Send className="h-3 w-3" />
                    加入 RP-Hub
                  </Button>
                </div>
              )}
            </div>

            <div className="flex-1 overflow-y-auto p-3 space-y-2">
              {vaultCards.length === 0 ? (
                <div className="py-16 text-center text-xs text-slate-500">
                  暂无符合条件的角色卡
                </div>
              ) : (
                vaultCards.map((card) => (
                  <DraggableVaultCard
                    key={card.id}
                    card={card}
                    checked={selectedVault.has(card.id)}
                    onToggle={() => toggleInSet(setSelectedVault, card.id)}
                  />
                ))
              )}
            </div>
          </div>

          {/* 中栏: SillyTavern 已部署区 */}
          {renderDeployedColumn(
            "sillytavern",
            "SillyTavern 已部署区",
            "amber",
            overview?.sillytavern_cards ?? [],
            selectedST,
            setSelectedST,
          )}

          {/* 右栏: RP-Hub 已部署区 */}
          {renderDeployedColumn(
            "rphub",
            "RP-Hub 已部署区",
            "cyan",
            overview?.rphub_cards ?? [],
            selectedRP,
            setSelectedRP,
          )}
        </div>

        <DragOverlay>
          {draggingCard ? (
            <div className="flex items-center gap-2.5 rounded-xl border border-indigo-400 bg-surface-900 px-3 py-2 shadow-2xl">
              <GripVertical className="h-4 w-4 text-indigo-300" />
              <span className="text-sm font-semibold text-white">{draggingCard.name}</span>
              <Badge tone="indigo">拖拽部署中</Badge>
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
          <div className="flex items-start gap-3 rounded-xl border border-emerald-500/30 bg-emerald-950/25 p-3.5 text-xs text-emerald-100">
            <AlertTriangle className="h-4 w-4 shrink-0 text-emerald-400 mt-0.5" />
            <div>
              <strong>安全保证：</strong>
              从客户端移除选中的 {removeModal?.cardIds.length ?? 0} 张角色卡，
              <strong>默认不会删除或影响 CardVault 仓库中的角色卡本体</strong>。
            </div>
          </div>

          <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-slate-800 bg-surface-950 p-3 text-xs text-slate-300">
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
          {/* CardVault Server X-API-Key */}
          <div className="space-y-2 rounded-xl border border-slate-800 bg-surface-950 p-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-200">
                CardVault 入站鉴权密钥 (X-API-Key)
              </span>
              <Button size="sm" variant="ghost" onClick={() => void handleRotateApiKey()}>
                <RefreshCw className="h-3.5 w-3.5" />
                重新生成密钥
              </Button>
            </div>
            <p className="text-[11px] text-slate-400">
              在 SillyTavern 插件设置或 RP-Hub 环境变量中填入当前密钥与 CardVault 地址。
            </p>
            <div className="flex items-center gap-2">
              <input
                readOnly
                type={showKey ? "text" : "password"}
                value={overview?.api_key ?? ""}
                className="flex-1 rounded-lg border border-slate-700 bg-surface-900 px-3 py-1.5 font-mono text-xs text-indigo-200"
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
                <label className="mb-1 block text-xs text-slate-400">
                  RP-Hub 服务端地址 (例如 http://192.168.1.10:3000)
                </label>
                <input
                  value={editEndpoint}
                  onChange={(e) => setEditEndpoint(e.target.value)}
                  placeholder="http://your-rphub-host:port"
                  className="w-full rounded-xl border border-slate-700 bg-surface-950 px-3 py-2 text-sm text-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-slate-400">
                  RP-Hub 适配器密钥 (`X-API-Key`，留空则保持原值)
                </label>
                <input
                  type="password"
                  value={editTargetApiKey}
                  onChange={(e) => setEditTargetApiKey(e.target.value)}
                  placeholder={targetByType("rphub")?.api_key_preview || "输入 RP-Hub X-API-Key"}
                  className="w-full rounded-xl border border-slate-700 bg-surface-950 px-3 py-2 text-sm text-slate-100"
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
            <div className="space-y-2 rounded-xl border border-slate-800 bg-surface-950/60 p-4 text-xs text-slate-300 leading-relaxed">
              <div className="font-semibold text-amber-300">SillyTavern 插件接入步骤：</div>
              <div>1. 在酒馆「扩展」页面安装本仓库 `st-extension` 目录。</div>
              <div>2. 在酒馆扩展设置中展开 **CardVault Sync**，填入当前 CardVault 访问地址与上方 `X-API-Key`。</div>
              <div>3. 开启自动轮询或点击「上报本地卡片与标签」，即可实现与本页面双向实时同步。</div>
            </div>
          )}
        </div>
      </Modal>
    </div>
  );
}
