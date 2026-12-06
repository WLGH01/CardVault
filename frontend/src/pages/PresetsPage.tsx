import { useCallback, useEffect, useState, type DragEvent } from "react";
import {
  CheckSquare,
  Download,
  Eye,
  Plus,
  Search,
  Sliders,
  Square,
  Trash2,
  Upload,
  Wand2,
  X,
} from "lucide-react";
import { api, formatBytes, formatDateTime } from "@/api/client";
import type { PresetDetail, PresetSummary } from "@/types";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Modal } from "@/components/ui/Modal";
import { useToast } from "@/components/ui/Toast";
import { useDebounce } from "@/hooks/useDebounce";

const CATEGORY_TABS = [
  { value: "all", label: "全部分类" },
  { value: "chat", label: "对话参数 (Chat)" },
  { value: "instruct", label: "Instruct 模板" },
  { value: "context", label: "Context 模板" },
  { value: "sysprompt", label: "系统提示词" },
  { value: "other", label: "其他" },
];

const CATEGORY_LABELS: Record<string, string> = {
  chat: "对话参数",
  instruct: "Instruct",
  context: "Context",
  sysprompt: "系统提示词",
  other: "其他",
};

export function PresetsPage() {
  const [presets, setPresets] = useState<PresetSummary[]>([]);
  const [category, setCategory] = useState("all");
  const [q, setQ] = useState("");
  const debouncedQ = useDebounce(q, 250);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<Set<string>>(new Set());

  // Import modal (universal presets)
  const [importOpen, setImportOpen] = useState(false);
  const [importFiles, setImportFiles] = useState<File[]>([]);
  const [importCategory, setImportCategory] = useState("auto");
  const [importTags, setImportTags] = useState("");
  const [importing, setImporting] = useState(false);

  // Detail / edit modal
  const [detail, setDetail] = useState<PresetDetail | null>(null);
  const [editName, setEditName] = useState("");
  const [editCategory, setEditCategory] = useState("chat");
  const [editDesc, setEditDesc] = useState("");
  const [editTags, setEditTags] = useState("");
  const [editJson, setEditJson] = useState("");
  const [jsonError, setJsonError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Confirm delete
  const [deleteTarget, setDeleteTarget] = useState<string[] | null>(null);
  const [deleting, setDeleting] = useState(false);

  const { notify } = useToast();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.listPresets({ category, q: debouncedQ });
      setPresets(res.items);
      setSelected(new Set());
    } catch (err) {
      notify(err instanceof Error ? err.message : "加载预设失败", "error");
    } finally {
      setLoading(false);
    }
  }, [category, debouncedQ, notify]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleOpenDetail = async (id: string) => {
    try {
      const full = await api.getPreset(id);
      setDetail(full);
      setEditName(full.name);
      setEditCategory(full.category);
      setEditDesc(full.description);
      setEditTags(full.tags.join(", "));
      setEditJson(JSON.stringify(full.content, null, 2));
      setJsonError(null);
    } catch (err) {
      notify(err instanceof Error ? err.message : "获取预设详情失败", "error");
    }
  };

  const handleImportSubmit = async () => {
    if (importFiles.length === 0) return;
    setImporting(true);
    try {
      const res = await api.importPresets(
        importFiles,
        "both",
        importCategory,
        importTags,
      );
      if (res.imported_count > 0) {
        notify(
          `成功导入 ${res.imported_count} 个通用预设${res.failed_count > 0 ? `，失败 ${res.failed_count} 个` : ""}`,
        );
      } else {
        notify("所有预设导入失败，请检查 JSON 格式", "error");
      }
      setImportOpen(false);
      setImportFiles([]);
      setImportTags("");
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : "导入失败", "error");
    } finally {
      setImporting(false);
    }
  };

  const handleFormatJson = () => {
    try {
      const parsed = JSON.parse(editJson);
      setEditJson(JSON.stringify(parsed, null, 2));
      setJsonError(null);
    } catch (err) {
      setJsonError(err instanceof Error ? err.message : "JSON 语法错误");
    }
  };

  const handleSaveDetail = async () => {
    if (!detail) return;
    let parsedContent: Record<string, unknown>;
    try {
      const parsed = JSON.parse(editJson);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        setJsonError("预设 JSON 根节点必须是对象 ({...})");
        return;
      }
      parsedContent = parsed as Record<string, unknown>;
      setJsonError(null);
    } catch (err) {
      setJsonError(err instanceof Error ? err.message : "JSON 语法错误");
      return;
    }

    setSaving(true);
    try {
      const updated = await api.updatePreset(detail.id, {
        name: editName.trim() || detail.name,
        category: editCategory,
        description: editDesc,
        tags: editTags
          .split(",")
          .map((t) => t.trim())
          .filter(Boolean),
        content: parsedContent,
      });
      setDetail(updated);
      notify("预设已保存");
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : "保存失败", "error");
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget || deleteTarget.length === 0) return;
    setDeleting(true);
    try {
      const res = await api.batchDeletePresets(deleteTarget);
      notify(`已删除 ${res.affected_count} 个预设`);
      setDeleteTarget(null);
      if (detail && deleteTarget.includes(detail.id)) {
        setDetail(null);
      }
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : "删除失败", "error");
    } finally {
      setDeleting(false);
    }
  };

  const handleDropFiles = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    const dropped = Array.from(e.dataTransfer.files).filter((f) =>
      f.name.toLowerCase().endsWith(".json"),
    );
    if (dropped.length > 0) {
      setImportFiles((prev) => [...prev, ...dropped]);
    }
  };

  const toggleSelect = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAll = () => {
    if (selected.size === presets.length) {
      setSelected(new Set());
    } else {
      setSelected(new Set(presets.map((p) => p.id)));
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-ink">通用预设仓储</h1>
          <p className="mt-1 text-sm text-ink-muted">
            统一管理通用对话预设、Instruct 模板、Context 配置与系统提示词 JSON
          </p>
        </div>
        <div className="flex items-center gap-2">
          {selected.size > 0 && (
            <Button
              variant="danger"
              onClick={() => setDeleteTarget(Array.from(selected))}
            >
              <Trash2 className="h-4 w-4" />
              批量删除 ({selected.size})
            </Button>
          )}
          <Button variant="primary" onClick={() => setImportOpen(true)}>
            <Plus className="h-4 w-4" />
            导入预设
          </Button>
        </div>
      </div>

      {/* 分类与实时检索栏 */}
      <div className="cv-card-elevated flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-panel p-4">
        <div className="flex flex-wrap gap-1 rounded-xl border border-line bg-inset p-1 text-xs">
          {CATEGORY_TABS.map((tab) => (
            <button
              key={tab.value}
              type="button"
              onClick={() => setCategory(tab.value)}
              className={`rounded-lg px-3 py-1.5 font-medium transition-all ${
                category === tab.value
                  ? "bg-indigo-600 text-white shadow-xs"
                  : "text-ink-muted hover:text-ink"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex min-w-[240px] flex-1 items-center gap-2">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-faint" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="实时搜索预设名称、描述或关键词..."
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
          {presets.length > 0 && (
            <Button variant="ghost" size="sm" onClick={toggleSelectAll}>
              {selected.size === presets.length ? (
                <CheckSquare className="h-4 w-4 text-indigo-500" />
              ) : (
                <Square className="h-4 w-4" />
              )}
              {selected.size === presets.length ? "取消全选" : "全选"}
            </Button>
          )}
        </div>
      </div>

      {/* 列表 */}
      {loading ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <div
              key={i}
              className="h-44 rounded-2xl border border-line bg-panel p-5 animate-pulse"
            >
              <div className="h-5 w-1/2 rounded bg-panel-subtle" />
              <div className="mt-3 h-3 w-3/4 rounded bg-panel-subtle" />
              <div className="mt-2 h-3 w-2/3 rounded bg-panel-subtle" />
            </div>
          ))}
        </div>
      ) : presets.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-line-strong bg-panel/60 py-16 text-center text-sm text-ink-muted">
          暂无匹配的预设文件，点击右上角「导入预设」上传 `.json` 文件。
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {presets.map((preset) => {
            const checked = selected.has(preset.id);
            return (
              <div
                key={preset.id}
                onClick={() => void handleOpenDetail(preset.id)}
                className={`cv-card-elevated group flex cursor-pointer flex-col justify-between rounded-2xl border p-5 transition-all hover:-translate-y-0.5 ${
                  checked
                    ? "border-indigo-500 bg-indigo-50/70 ring-1 ring-indigo-500/40 dark:bg-indigo-950/20"
                    : "border-line bg-panel hover:border-indigo-400/60"
                }`}
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex min-w-0 items-start gap-2.5">
                      <input
                        type="checkbox"
                        checked={checked}
                        onClick={(e) => e.stopPropagation()}
                        onChange={() => toggleSelect(preset.id)}
                        className="mt-1 h-4 w-4 shrink-0 cursor-pointer rounded border-line-strong bg-inset accent-indigo-500"
                      />
                      <div className="min-w-0">
                        <h3 className="truncate font-semibold text-ink group-hover:text-indigo-600 dark:group-hover:text-indigo-300">
                          {preset.name}
                        </h3>
                        <div className="mt-1.5 flex flex-wrap gap-1.5">
                          <Badge tone="indigo">
                            <Sliders className="h-3 w-3" />
                            {CATEGORY_LABELS[preset.category] || preset.category}
                          </Badge>
                        </div>
                      </div>
                    </div>
                  </div>

                  <p className="mt-3 line-clamp-2 text-xs leading-relaxed text-ink-muted">
                    {preset.description || "暂无备注描述"}
                  </p>

                  {preset.tags.length > 0 && (
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {preset.tags.map((t) => (
                        <span
                          key={t}
                          className="rounded-md border border-line bg-inset px-2 py-0.5 text-[11px] text-ink-secondary"
                        >
                          #{t}
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                <div
                  className="mt-4 flex items-center justify-between border-t border-line pt-3"
                  onClick={(e) => e.stopPropagation()}
                >
                  <span className="text-[11px] text-ink-muted">
                    {formatBytes(preset.file_size)} · {formatDateTime(preset.updated_at)}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => void handleOpenDetail(preset.id)}
                    >
                      <Eye className="h-3.5 w-3.5" />
                      编辑
                    </Button>
                    <a
                      href={`/api/presets/${preset.id}/export`}
                      className="inline-flex items-center justify-center rounded-xl border border-line-strong bg-panel px-2.5 py-1.5 text-xs text-ink-secondary hover:bg-panel-subtle hover:text-ink"
                      title="导出 JSON"
                    >
                      <Download className="h-3.5 w-3.5" />
                    </a>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setDeleteTarget([preset.id])}
                      title="删除预设"
                    >
                      <Trash2 className="h-3.5 w-3.5 text-rose-500 dark:text-rose-400" />
                    </Button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* 批量导入弹窗 */}
      <Modal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        title="批量导入通用预设 (JSON)"
        subtitle="支持一次性拖入多个对话参数、Instruct 或提示词预设文件"
      >
        <div className="space-y-4">
          <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={handleDropFiles}
            className="flex flex-col items-center justify-center rounded-2xl border-2 border-dashed border-line-strong bg-inset p-8 text-center"
          >
            <Upload className="mb-2 h-8 w-8 text-indigo-500 dark:text-indigo-400" />
            <p className="text-sm text-ink-secondary">将 `.json` 预设文件拖放到此处，或点击选择</p>
            <label className="mt-3 cursor-pointer rounded-xl bg-indigo-600 px-4 py-2 text-xs font-medium text-white hover:bg-indigo-500">
              选择文件
              <input
                type="file"
                multiple
                accept=".json,application/json"
                className="hidden"
                onChange={(e) => {
                  const files = Array.from(e.target.files ?? []);
                  setImportFiles((prev) => [...prev, ...files]);
                }}
              />
            </label>
          </div>

          {importFiles.length > 0 && (
            <div className="max-h-36 overflow-y-auto rounded-xl border border-line bg-inset p-3 text-xs text-ink-secondary">
              <div className="mb-1.5 flex items-center justify-between text-ink-muted">
                <span>已选 {importFiles.length} 个文件</span>
                <button
                  type="button"
                  onClick={() => setImportFiles([])}
                  className="text-rose-500 hover:underline"
                >
                  清空
                </button>
              </div>
              {importFiles.map((f, idx) => (
                <div key={`${f.name}-${idx}`} className="truncate py-0.5">
                  • {f.name} ({formatBytes(f.size)})
                </div>
              ))}
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs text-ink-muted">预设分类</label>
              <select
                value={importCategory}
                onChange={(e) => setImportCategory(e.target.value)}
                className="w-full rounded-xl border border-line-strong bg-inset px-3 py-2 text-sm text-ink"
              >
                <option value="auto">自动识别</option>
                <option value="chat">对话参数 (Chat)</option>
                <option value="instruct">Instruct 模板</option>
                <option value="context">Context 模板</option>
                <option value="sysprompt">系统提示词</option>
                <option value="other">其他</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs text-ink-muted">
                附加标签（逗号分隔，可选）
              </label>
              <input
                value={importTags}
                onChange={(e) => setImportTags(e.target.value)}
                placeholder="例如: Claude, 破限, 通用"
                className="w-full rounded-xl border border-line-strong bg-inset px-3 py-2 text-sm text-ink"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setImportOpen(false)}>
              取消
            </Button>
            <Button
              variant="primary"
              disabled={importFiles.length === 0 || importing}
              onClick={() => void handleImportSubmit()}
            >
              {importing ? "导入中..." : `开始导入 (${importFiles.length})`}
            </Button>
          </div>
        </div>
      </Modal>

      {/* 预览/编辑弹窗 */}
      <Modal
        open={detail !== null}
        onClose={() => setDetail(null)}
        title={detail ? `编辑预设 · ${detail.name}` : ""}
        maxWidth="max-w-3xl"
      >
        {detail && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs text-ink-muted">预设名称</label>
                <input
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="w-full rounded-xl border border-line-strong bg-inset px-3 py-2 text-sm text-ink"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-ink-muted">分类</label>
                <select
                  value={editCategory}
                  onChange={(e) => setEditCategory(e.target.value)}
                  className="w-full rounded-xl border border-line-strong bg-inset px-3 py-2 text-sm text-ink"
                >
                  <option value="chat">对话参数 (Chat)</option>
                  <option value="instruct">Instruct 模板</option>
                  <option value="context">Context 模板</option>
                  <option value="sysprompt">系统提示词</option>
                  <option value="other">其他</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs text-ink-muted">标签（逗号分隔）</label>
                <input
                  value={editTags}
                  onChange={(e) => setEditTags(e.target.value)}
                  className="w-full rounded-xl border border-line-strong bg-inset px-3 py-2 text-sm text-ink"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-ink-muted">备注描述</label>
                <input
                  value={editDesc}
                  onChange={(e) => setEditDesc(e.target.value)}
                  className="w-full rounded-xl border border-line-strong bg-inset px-3 py-2 text-sm text-ink"
                />
              </div>
            </div>

            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <label className="text-xs text-ink-muted">预设 JSON 内容</label>
                <div className="flex items-center gap-2">
                  {jsonError && (
                    <span className="text-xs text-rose-500 dark:text-rose-400">{jsonError}</span>
                  )}
                  <Button size="sm" variant="ghost" onClick={handleFormatJson}>
                    <Wand2 className="h-3.5 w-3.5" />
                    格式化 JSON
                  </Button>
                </div>
              </div>
              <textarea
                rows={14}
                value={editJson}
                onChange={(e) => setEditJson(e.target.value)}
                spellCheck={false}
                className="w-full rounded-xl border border-line-strong bg-inset p-3 font-mono text-xs text-ink focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div className="flex items-center justify-between pt-2">
              <a
                href={`/api/presets/${detail.id}/export`}
                className="inline-flex items-center gap-1.5 rounded-xl border border-line-strong bg-panel-subtle px-3 py-2 text-xs font-medium text-ink-secondary hover:bg-panel hover:text-ink"
              >
                <Download className="h-3.5 w-3.5" />
                导出 JSON
              </a>
              <div className="flex gap-2">
                <Button variant="secondary" onClick={() => setDetail(null)}>
                  关闭
                </Button>
                <Button variant="primary" disabled={saving} onClick={() => void handleSaveDetail()}>
                  {saving ? "保存中..." : "保存修改"}
                </Button>
              </div>
            </div>
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={deleteTarget !== null}
        title="确认删除预设？"
        description={`将永久删除选中的 ${deleteTarget?.length ?? 0} 个预设文件，无法撤销。`}
        confirmText="确认删除"
        loading={deleting}
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
