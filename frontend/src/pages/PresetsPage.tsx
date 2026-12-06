import { useEffect, useState, type DragEvent } from "react";
import { Download, Eye, Plus, Search, Sliders, Trash2, Upload } from "lucide-react";
import { api, formatBytes, formatDateTime } from "@/api/client";
import type { PlatformSupport, PresetDetail, PresetSummary } from "@/types";
import { Badge, platformLabel } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Modal } from "@/components/ui/Modal";
import { useToast } from "@/components/ui/Toast";

export function PresetsPage() {
  const [presets, setPresets] = useState<PresetSummary[]>([]);
  const [platform, setPlatform] = useState("all");
  const [category, setCategory] = useState("all");
  const [q, setQ] = useState("");
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<Set<string>>(new Set());

  // Import modal
  const [importOpen, setImportOpen] = useState(false);
  const [importFiles, setImportFiles] = useState<File[]>([]);
  const [importPlatform, setImportPlatform] = useState<PlatformSupport>("sillytavern");
  const [importCategory, setImportCategory] = useState("auto");
  const [importTags, setImportTags] = useState("");
  const [importing, setImporting] = useState(false);

  // Detail / edit modal
  const [detail, setDetail] = useState<PresetDetail | null>(null);
  const [editName, setEditName] = useState("");
  const [editPlatform, setEditPlatform] = useState<PlatformSupport>("sillytavern");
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

  const load = async () => {
    setLoading(true);
    try {
      const res = await api.listPresets({ platform, category, q });
      setPresets(res.items);
      setSelected(new Set());
    } catch (err) {
      notify(err instanceof Error ? err.message : "加载预设失败", "error");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [platform, category]);

  const handleOpenDetail = async (id: string) => {
    try {
      const full = await api.getPreset(id);
      setDetail(full);
      setEditName(full.name);
      setEditPlatform(full.platform);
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
        importPlatform,
        importCategory,
        importTags,
      );
      if (res.imported_count > 0) {
        notify(`成功导入 ${res.imported_count} 个预设${res.failed_count > 0 ? `，失败 ${res.failed_count} 个` : ""}`);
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
        platform: editPlatform,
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

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white">预设仓储</h1>
          <p className="mt-1 text-sm text-slate-400">
            集中管理 SillyTavern 与 RP-Hub 对话预设、Instruct 模板与系统提示词 JSON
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
            批量导入预设
          </Button>
        </div>
      </div>

      {/* 筛选栏 */}
      <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-slate-800 bg-surface-900 p-4">
        <div className="flex rounded-xl border border-slate-800 bg-surface-950 p-1 text-xs">
          {[
            { value: "all", label: "全部平台" },
            { value: "sillytavern", label: "酒馆预设" },
            { value: "rphub", label: "RP-Hub 预设" },
            { value: "both", label: "双端通用" },
          ].map((tab) => (
            <button
              key={tab.value}
              onClick={() => setPlatform(tab.value)}
              className={`rounded-lg px-3 py-1.5 font-medium transition-colors ${
                platform === tab.value
                  ? "bg-indigo-600 text-white"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <select
          value={category}
          onChange={(e) => setCategory(e.target.value)}
          className="rounded-xl border border-slate-700/80 bg-surface-950 px-3 py-2 text-xs text-slate-200 focus:border-indigo-500 focus:outline-none"
        >
          <option value="all">全部分类</option>
          <option value="chat">对话参数 (Chat)</option>
          <option value="instruct">Instruct 模板</option>
          <option value="context">Context 模板</option>
          <option value="sysprompt">系统提示词</option>
          <option value="other">其他</option>
        </select>

        <div className="relative flex-1 min-w-[200px]">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void load();
            }}
            placeholder="搜索预设名称或描述..."
            className="w-full rounded-xl border border-slate-700/80 bg-surface-950 py-2 pl-9 pr-3 text-sm text-slate-100 placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
          />
        </div>
        <Button variant="secondary" onClick={() => void load()}>
          搜索
        </Button>
      </div>

      {/* 列表 */}
      {loading ? (
        <div className="py-16 text-center text-sm text-slate-400">正在加载预设...</div>
      ) : presets.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-800 bg-surface-900/50 py-16 text-center text-sm text-slate-500">
          暂无匹配的预设文件，点击右上角“批量导入预设”上传 `.json` 文件。
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {presets.map((preset) => {
            const checked = selected.has(preset.id);
            const pInfo = platformLabel(preset.platform);
            return (
              <div
                key={preset.id}
                className={`flex flex-col justify-between rounded-2xl border p-5 transition-colors ${
                  checked
                    ? "border-indigo-500 bg-indigo-950/20"
                    : "border-slate-800 bg-surface-900"
                }`}
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-start gap-2.5 min-w-0">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleSelect(preset.id)}
                        className="mt-1 h-4 w-4 rounded border-slate-600 bg-surface-950 accent-indigo-500"
                      />
                      <div className="min-w-0">
                        <h3 className="truncate font-semibold text-white">{preset.name}</h3>
                        <div className="mt-1.5 flex flex-wrap gap-1.5">
                          <Badge tone={pInfo.tone}>{pInfo.label}</Badge>
                          <Badge tone="neutral">
                            <Sliders className="h-3 w-3" />
                            {preset.category}
                          </Badge>
                        </div>
                      </div>
                    </div>
                  </div>

                  <p className="mt-3 line-clamp-2 text-xs text-slate-400">
                    {preset.description || "暂无备注描述"}
                  </p>

                  {preset.tags.length > 0 && (
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {preset.tags.map((t) => (
                        <span
                          key={t}
                          className="rounded-md bg-surface-800 px-2 py-0.5 text-[11px] text-slate-300"
                        >
                          #{t}
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                <div className="mt-4 flex items-center justify-between border-t border-slate-800/80 pt-3">
                  <span className="text-[11px] text-slate-500">
                    {formatBytes(preset.file_size)} · {formatDateTime(preset.updated_at)}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => void handleOpenDetail(preset.id)}
                    >
                      <Eye className="h-3.5 w-3.5" />
                      预览/编辑
                    </Button>
                    <a
                      href={`/api/presets/${preset.id}/export`}
                      className="inline-flex items-center justify-center rounded-lg border border-slate-700/80 bg-surface-800 px-2.5 py-1.5 text-xs text-slate-200 hover:bg-surface-700"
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
                      <Trash2 className="h-3.5 w-3.5 text-rose-400" />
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
        title="批量导入预设 (JSON)"
        subtitle="支持一次性拖入多个 SillyTavern 或 RP-Hub 预设 JSON 文件"
      >
        <div className="space-y-4">
          <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={handleDropFiles}
            className="flex flex-col items-center justify-center rounded-2xl border-2 border-dashed border-slate-700 bg-surface-950/60 p-8 text-center"
          >
            <Upload className="mb-2 h-8 w-8 text-indigo-400" />
            <p className="text-sm text-slate-300">将 `.json` 预设文件拖放到此处，或点击选择</p>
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
            <div className="max-h-36 overflow-y-auto rounded-xl border border-slate-800 bg-surface-950 p-3 text-xs text-slate-300">
              <div className="mb-1.5 flex items-center justify-between text-slate-400">
                <span>已选 {importFiles.length} 个文件</span>
                <button
                  onClick={() => setImportFiles([])}
                  className="text-rose-400 hover:underline"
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
              <label className="mb-1 block text-xs text-slate-400">目标平台</label>
              <select
                value={importPlatform}
                onChange={(e) => setImportPlatform(e.target.value as PlatformSupport)}
                className="w-full rounded-xl border border-slate-700 bg-surface-950 px-3 py-2 text-sm text-slate-200"
              >
                <option value="sillytavern">仅酒馆 (SillyTavern)</option>
                <option value="rphub">仅 RP-Hub</option>
                <option value="both">双端通用</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-400">预设分类</label>
              <select
                value={importCategory}
                onChange={(e) => setImportCategory(e.target.value)}
                className="w-full rounded-xl border border-slate-700 bg-surface-950 px-3 py-2 text-sm text-slate-200"
              >
                <option value="auto">自动识别</option>
                <option value="chat">对话参数 (Chat)</option>
                <option value="instruct">Instruct 模板</option>
                <option value="context">Context 模板</option>
                <option value="sysprompt">系统提示词</option>
                <option value="other">其他</option>
              </select>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs text-slate-400">
              附加标签（逗号分隔，可选）
            </label>
            <input
              value={importTags}
              onChange={(e) => setImportTags(e.target.value)}
              placeholder="例如: Claude, 破限, 通用"
              className="w-full rounded-xl border border-slate-700 bg-surface-950 px-3 py-2 text-sm text-slate-100"
            />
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
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-xs text-slate-400">预设名称</label>
                <input
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="w-full rounded-xl border border-slate-700 bg-surface-950 px-3 py-2 text-sm text-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-slate-400">适用平台</label>
                <select
                  value={editPlatform}
                  onChange={(e) => setEditPlatform(e.target.value as PlatformSupport)}
                  className="w-full rounded-xl border border-slate-700 bg-surface-950 px-3 py-2 text-sm text-slate-100"
                >
                  <option value="sillytavern">酒馆预设</option>
                  <option value="rphub">RP-Hub 预设</option>
                  <option value="both">双端通用</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs text-slate-400">分类</label>
                <select
                  value={editCategory}
                  onChange={(e) => setEditCategory(e.target.value)}
                  className="w-full rounded-xl border border-slate-700 bg-surface-950 px-3 py-2 text-sm text-slate-100"
                >
                  <option value="chat">chat</option>
                  <option value="instruct">instruct</option>
                  <option value="context">context</option>
                  <option value="sysprompt">sysprompt</option>
                  <option value="other">other</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs text-slate-400">标签（逗号分隔）</label>
                <input
                  value={editTags}
                  onChange={(e) => setEditTags(e.target.value)}
                  className="w-full rounded-xl border border-slate-700 bg-surface-950 px-3 py-2 text-sm text-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-slate-400">备注描述</label>
                <input
                  value={editDesc}
                  onChange={(e) => setEditDesc(e.target.value)}
                  className="w-full rounded-xl border border-slate-700 bg-surface-950 px-3 py-2 text-sm text-slate-100"
                />
              </div>
            </div>

            <div>
              <div className="mb-1 flex items-center justify-between">
                <label className="text-xs text-slate-400">预设 JSON 内容</label>
                {jsonError && <span className="text-xs text-rose-400">{jsonError}</span>}
              </div>
              <textarea
                rows={14}
                value={editJson}
                onChange={(e) => setEditJson(e.target.value)}
                spellCheck={false}
                className="w-full rounded-xl border border-slate-700 bg-surface-950 p-3 font-mono text-xs text-slate-200 focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div className="flex items-center justify-between pt-2">
              <a
                href={`/api/presets/${detail.id}/export`}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-surface-800 px-3 py-2 text-xs text-slate-200 hover:bg-surface-700"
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
