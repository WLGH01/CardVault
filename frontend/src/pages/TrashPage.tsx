import { useCallback, useEffect, useState } from "react";
import { RotateCcw, Search, Trash2, UserSquare2, X } from "lucide-react";
import { api, formatBytes, formatDateTime } from "@/api/client";
import type { CardSummary } from "@/types";
import { Badge, platformLabel } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { PosterGridSkeleton } from "@/components/ui/Skeleton";
import { useToast } from "@/components/ui/Toast";
import { useDebounce } from "@/hooks/useDebounce";

interface TrashPageProps {
  onTrashChange?: (count: number) => void;
}

export function TrashPage({ onTrashChange }: TrashPageProps) {
  const [items, setItems] = useState<CardSummary[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [q, setQ] = useState("");
  const debouncedQ = useDebounce(q, 250);
  const [loading, setLoading] = useState(true);
  const [confirmMode, setConfirmMode] = useState<"selected" | "empty" | null>(null);
  const [busy, setBusy] = useState(false);
  const { notify } = useToast();

  const load = useCallback(
    async (search: string) => {
      setLoading(true);
      try {
        const res = await api.listTrash(search);
        setItems(res.items);
        setSelected(new Set());
        if (!search.trim()) {
          onTrashChange?.(res.total);
        }
      } catch (err) {
        notify(err instanceof Error ? err.message : "加载回收站失败", "error");
      } finally {
        setLoading(false);
      }
    },
    [notify, onTrashChange],
  );

  useEffect(() => {
    void load(debouncedQ);
  }, [debouncedQ, load]);

  const toggleSelect = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleAll = () => {
    if (selected.size === items.length) {
      setSelected(new Set());
    } else {
      setSelected(new Set(items.map((x) => x.id)));
    }
  };

  const handleRestore = async (ids: string[]) => {
    if (ids.length === 0) return;
    setBusy(true);
    try {
      const res = await api.restoreTrash(ids);
      notify(`已恢复 ${res.affected_count} 张角色卡至仓库`);
      await load(debouncedQ);
    } catch (err) {
      notify(err instanceof Error ? err.message : "恢复失败", "error");
    } finally {
      setBusy(false);
    }
  };

  const handlePermanentDelete = async () => {
    setBusy(true);
    try {
      if (confirmMode === "empty") {
        const res = await api.emptyTrash();
        notify(`已清空回收站，彻底删除 ${res.affected_count} 张角色卡`);
      } else {
        const ids = Array.from(selected);
        const res = await api.permanentDeleteTrash(ids);
        notify(`已彻底删除 ${res.affected_count} 张角色卡及关联文件`);
      }
      setConfirmMode(null);
      await load(debouncedQ);
    } catch (err) {
      notify(err instanceof Error ? err.message : "彻底删除失败", "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-ink">回收站</h1>
          <p className="mt-1 text-sm text-ink-muted">
            软删除的角色卡暂存于此，支持恢复至仓库或永久清理磁盘文件
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {selected.size > 0 && (
            <>
              <Button
                variant="primary"
                onClick={() => void handleRestore(Array.from(selected))}
                disabled={busy}
              >
                <RotateCcw className="h-4 w-4" />
                恢复选中 ({selected.size})
              </Button>
              <Button
                variant="danger"
                onClick={() => setConfirmMode("selected")}
                disabled={busy}
              >
                <Trash2 className="h-4 w-4" />
                彻底删除 ({selected.size})
              </Button>
            </>
          )}
          <Button
            variant="danger"
            onClick={() => setConfirmMode("empty")}
            disabled={busy || items.length === 0}
          >
            清空回收站
          </Button>
        </div>
      </div>

      <div className="cv-card-elevated flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-panel p-4">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-faint" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="实时搜索回收站内的角色卡名称、描述..."
            className="w-full rounded-xl border border-line bg-inset py-2 pl-9 pr-8 text-sm text-ink placeholder:text-ink-faint focus:border-indigo-500 focus:outline-none"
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
        {items.length > 0 && (
          <Button variant="ghost" onClick={toggleAll}>
            {selected.size === items.length ? "取消全选" : "全选"}
          </Button>
        )}
      </div>

      {loading ? (
        <PosterGridSkeleton
          count={6}
          className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3"
        />
      ) : items.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-line-strong bg-panel/60 py-16 text-center text-sm text-ink-muted">
          回收站为空
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {items.map((card) => {
            const checked = selected.has(card.id);
            const pInfo = platformLabel(card.platform_support);
            const imgSrc = card.thumb_url || card.avatar_url;
            return (
              <div
                key={card.id}
                onClick={() => toggleSelect(card.id)}
                className={`cv-card-elevated flex cursor-pointer gap-4 rounded-2xl border p-4 transition-all ${
                  checked
                    ? "border-indigo-500 bg-indigo-50/70 ring-1 ring-indigo-500/40 dark:bg-indigo-950/20"
                    : "border-line bg-panel hover:border-line-strong"
                }`}
              >
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => {}}
                  className="mt-1 h-4 w-4 shrink-0 rounded border-line-strong bg-inset accent-indigo-500"
                />
                {imgSrc ? (
                  <img
                    src={imgSrc}
                    alt={card.name}
                    loading="lazy"
                    decoding="async"
                    className="h-28 w-20 shrink-0 rounded-xl border border-line object-cover"
                  />
                ) : (
                  <div className="flex h-28 w-20 shrink-0 items-center justify-center rounded-xl bg-panel-subtle text-ink-muted">
                    <UserSquare2 className="h-7 w-7" />
                  </div>
                )}

                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <h3 className="truncate font-semibold text-ink">{card.name}</h3>
                    <Badge tone={pInfo.tone}>{pInfo.label}</Badge>
                  </div>
                  <p className="mt-1 line-clamp-2 text-xs text-ink-muted">
                    {card.description || "暂无描述"}
                  </p>
                  <div className="mt-2 text-[11px] text-ink-faint">
                    删除于 {formatDateTime(card.deleted_at)} · {formatBytes(card.file_size)}
                  </div>
                  <div className="mt-3 flex gap-2" onClick={(e) => e.stopPropagation()}>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => void handleRestore([card.id])}
                      disabled={busy}
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      恢复
                    </Button>
                    <Button
                      size="sm"
                      variant="danger"
                      onClick={() => {
                        setSelected(new Set([card.id]));
                        setConfirmMode("selected");
                      }}
                      disabled={busy}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      彻底删除
                    </Button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <ConfirmDialog
        open={confirmMode !== null}
        title={confirmMode === "empty" ? "确认清空回收站？" : "确认永久删除选中角色卡？"}
        description={
          confirmMode === "empty"
            ? `此操作将永久删除回收站中的全部 ${items.length} 张角色卡及其磁盘头像/快照文件，无法恢复！`
            : `此操作将永久删除选中的 ${selected.size} 张角色卡及其磁盘头像/快照文件，无法恢复！`
        }
        confirmText="确认永久删除"
        loading={busy}
        onConfirm={() => void handlePermanentDelete()}
        onCancel={() => setConfirmMode(null)}
      />
    </div>
  );
}
