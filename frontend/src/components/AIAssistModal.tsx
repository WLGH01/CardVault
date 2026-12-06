import { useEffect, useState } from "react";
import { CheckCircle2, RotateCcw, ShieldCheck, Sparkles } from "lucide-react";
import { api } from "@/api/client";
import type {
  AIApplyResponse,
  AIAssistResponse,
  AIConfigItem,
  AIScope,
} from "@/types";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { useToast } from "@/components/ui/Toast";

interface AIAssistModalProps {
  open: boolean;
  onClose: () => void;
  cardId: string;
  defaultScope: AIScope;
  currentDraft: Record<string, unknown>;
  onApplied: (res: AIApplyResponse) => void;
}

const QUICK_CHIPS: Record<AIScope, string[]> = {
  overview: [
    "润色角色描述与性格，增强画面感和互动张力",
    "重写主开场白，营造更具沉浸感的初次相遇场景",
    "新增 2 条风格各异的备用开场白",
  ],
  lorebook: [
    "根据角色设定扩写 3 条关键世界观/势力世界书条目",
    "优化现有世界书条目的触发关键词与内容精炼度",
  ],
  regex: [
    "生成一条隐藏 <thought>...</thought> 思考标签的正则规则",
    "生成一条美化对话引号与动作描写的 Markdown 正则脚本",
  ],
  all: [
    "全面精修角色设定、开场白并补充配套世界书条目",
  ],
};

function renderUnifiedDiff(diffText: string) {
  if (!diffText.trim()) {
    return <div className="text-xs text-slate-500">（结构化内容变更）</div>;
  }
  const lines = diffText.split("\n");
  return (
    <pre className="max-h-56 overflow-auto rounded-lg border border-slate-800 bg-surface-950 p-3 font-mono text-[11px] leading-relaxed">
      {lines.map((line, i) => {
        let cls = "text-slate-400";
        if (line.startsWith("+++") || line.startsWith("---")) {
          cls = "text-slate-500";
        } else if (line.startsWith("@@")) {
          cls = "text-indigo-300";
        } else if (line.startsWith("+")) {
          cls = "bg-emerald-500/10 text-emerald-300";
        } else if (line.startsWith("-")) {
          cls = "bg-rose-500/10 text-rose-300";
        }
        return (
          <div key={i} className={cls}>
            {line || " "}
          </div>
        );
      })}
    </pre>
  );
}

export function AIAssistModal({
  open,
  onClose,
  cardId,
  defaultScope,
  currentDraft,
  onApplied,
}: AIAssistModalProps) {
  const [configs, setConfigs] = useState<AIConfigItem[]>([]);
  const [configId, setConfigId] = useState<string>("");
  const [scope, setScope] = useState<AIScope>(defaultScope);
  const [selectedPromptIds, setSelectedPromptIds] = useState<string[]>([]);
  const [instruction, setInstruction] = useState("");
  const [generating, setGenerating] = useState(false);

  const [assistResult, setAssistResult] = useState<AIAssistResponse | null>(null);
  const [checkedFields, setCheckedFields] = useState<Set<string>>(new Set());
  const [applying, setApplying] = useState(false);

  const { notify } = useToast();

  useEffect(() => {
    if (!open) return;
    setScope(defaultScope);
    setAssistResult(null);
    api
      .listAIConfigs()
      .then((list) => {
        setConfigs(list);
        const def = list.find((c) => c.is_default) || list[0];
        if (def) {
          setConfigId(def.id);
        }
      })
      .catch(() => {});
  }, [open, defaultScope]);

  const activeConfig = configs.find((c) => c.id === configId) ?? null;

  useEffect(() => {
    if (!activeConfig) return;
    const autoIds = activeConfig.global_prompts
      .filter((p) => p.enabled && (p.scope === scope || p.scope === "all"))
      .map((p) => p.id);
    setSelectedPromptIds(autoIds);
  }, [configId, scope, activeConfig?.id]);

  const togglePromptId = (id: string) => {
    setSelectedPromptIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const handleGenerate = async () => {
    if (!instruction.trim()) return;
    setGenerating(true);
    try {
      const res = await api.runAIAssist({
        card_id: cardId,
        config_id: configId || undefined,
        scope,
        instruction: instruction.trim(),
        global_prompt_ids: selectedPromptIds,
        current_draft: currentDraft,
      });
      setAssistResult(res);
      setCheckedFields(new Set(res.diffs.map((d) => d.field)));
      if (res.diffs.length === 0) {
        notify("AI 未提出实质字段变更，请调整指令重试", "error");
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : "AI 生成修改方案失败", "error");
    } finally {
      setGenerating(false);
    }
  };

  const toggleField = (field: string) => {
    setCheckedFields((prev) => {
      const next = new Set(prev);
      if (next.has(field)) next.delete(field);
      else next.add(field);
      return next;
    });
  };

  const handleApply = async () => {
    if (!assistResult || checkedFields.size === 0) return;
    setApplying(true);
    try {
      const selectedChanges: Record<string, unknown> = {};
      for (const field of checkedFields) {
        if (field in assistResult.proposed_changes) {
          selectedChanges[field] = assistResult.proposed_changes[field];
        }
      }
      const res = await api.applyAIChanges({
        card_id: cardId,
        proposed_changes: selectedChanges,
        instruction: instruction.trim(),
        summary: assistResult.summary,
      });
      notify(
        `已应用 AI 修改，并自动备份修改前快照 v${res.auto_backup_version.version_number}`,
      );
      onApplied(res);
      onClose();
    } catch (err) {
      notify(err instanceof Error ? err.message : "应用修改失败", "error");
    } finally {
      setApplying(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="AI 辅助改卡引擎"
      subtitle="自动注入全局提示词 · 生成结构化 Diff 对比 · 确认应用前自动创建版本快照"
      maxWidth="max-w-4xl"
    >
      {!assistResult ? (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs text-slate-400">AI 服务通道</label>
              <select
                value={configId}
                onChange={(e) => setConfigId(e.target.value)}
                className="w-full rounded-xl border border-slate-700 bg-surface-950 px-3 py-2 text-sm text-slate-100"
              >
                {configs.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.model || c.provider})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-400">修改范围</label>
              <select
                value={scope}
                onChange={(e) => setScope(e.target.value as AIScope)}
                className="w-full rounded-xl border border-slate-700 bg-surface-950 px-3 py-2 text-sm text-slate-100"
              >
                <option value="overview">角色设定 / 概览与开场白</option>
                <option value="lorebook">内嵌世界书 (Lorebook)</option>
                <option value="regex">正则脚本 (Regex)</option>
                <option value="all">全量综合改卡</option>
              </select>
            </div>
          </div>

          {activeConfig && activeConfig.global_prompts.length > 0 && (
            <div className="rounded-xl border border-slate-800 bg-surface-950/70 p-3.5 space-y-2">
              <div className="text-xs font-semibold text-slate-300">
                注入全局提示词（来自当前 AI 配置）
              </div>
              <div className="flex flex-wrap gap-2">
                {activeConfig.global_prompts.map((p) => {
                  const checked = selectedPromptIds.includes(p.id);
                  return (
                    <label
                      key={p.id}
                      className={`flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs ${
                        checked
                          ? "border-indigo-500 bg-indigo-500/20 text-indigo-200"
                          : "border-slate-800 bg-surface-900 text-slate-400"
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => togglePromptId(p.id)}
                        className="accent-indigo-500"
                      />
                      {p.name}
                    </label>
                  );
                })}
              </div>
            </div>
          )}

          <div>
            <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
              <span className="text-xs text-slate-400">快捷指令:</span>
              {QUICK_CHIPS[scope].map((chip) => (
                <button
                  key={chip}
                  type="button"
                  onClick={() => setInstruction(chip)}
                  className="rounded-lg border border-slate-700 bg-surface-800 px-2.5 py-1 text-[11px] text-slate-300 hover:border-indigo-500 hover:text-white"
                >
                  {chip}
                </button>
              ))}
            </div>
            <label className="mb-1 block text-xs text-slate-400">输入改卡指令</label>
            <textarea
              rows={5}
              value={instruction}
              onChange={(e) => setInstruction(e.target.value)}
              placeholder="描述你希望 AI 如何优化设定、扩写世界书条目或生成正则脚本..."
              className="w-full rounded-xl border border-slate-700 bg-surface-950 p-3 text-sm text-slate-100 focus:border-indigo-500 focus:outline-none"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={onClose}>
              取消
            </Button>
            <Button
              variant="primary"
              disabled={!instruction.trim() || generating}
              onClick={() => void handleGenerate()}
            >
              <Sparkles className={`h-4 w-4 ${generating ? "animate-spin" : ""}`} />
              {generating ? "AI 正在生成修改方案..." : "生成修改方案 (Diff 预览)"}
            </Button>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="rounded-xl border border-indigo-500/30 bg-indigo-950/25 p-4 space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm font-semibold text-indigo-200">
                AI 修改摘要：{assistResult.summary}
              </span>
              <Badge tone="indigo">
                {assistResult.provider} · {assistResult.model}
              </Badge>
            </div>
            {assistResult.applied_prompts.length > 0 && (
              <div className="text-[11px] text-slate-400">
                已注入全局提示词：{assistResult.applied_prompts.join("、")}
              </div>
            )}
          </div>

          <div className="max-h-[45vh] space-y-4 overflow-y-auto pr-1">
            {assistResult.diffs.length === 0 ? (
              <div className="py-8 text-center text-sm text-slate-400">
                没有可应用的字段差异。
              </div>
            ) : (
              assistResult.diffs.map((d) => {
                const checked = checkedFields.has(d.field);
                return (
                  <div
                    key={d.field}
                    className={`rounded-xl border p-3.5 space-y-2 ${
                      checked
                        ? "border-emerald-500/40 bg-surface-950/80"
                        : "border-slate-800 bg-surface-950/40 opacity-60"
                    }`}
                  >
                    <label className="flex cursor-pointer items-center justify-between">
                      <span className="flex items-center gap-2 text-xs font-semibold text-white">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleField(d.field)}
                          className="h-4 w-4 accent-emerald-500"
                        />
                        {d.label}
                      </span>
                      <span className="font-mono text-[11px] text-slate-500">{d.field}</span>
                    </label>
                    {renderUnifiedDiff(d.unified_diff)}
                  </div>
                );
              })
            )}
          </div>

          <div className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-950/20 px-3.5 py-2.5 text-xs text-emerald-200">
            <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-400" />
            确认应用时，系统将先自动创建一条「AI 修改前自动快照」，再把勾选的修改写入角色卡。
          </div>

          <div className="flex items-center justify-between pt-1">
            <Button variant="secondary" onClick={() => setAssistResult(null)}>
              <RotateCcw className="h-4 w-4" />
              返回修改指令
            </Button>
            <div className="flex gap-2">
              <Button variant="secondary" onClick={onClose}>
                取消
              </Button>
              <Button
                variant="primary"
                disabled={checkedFields.size === 0 || applying}
                onClick={() => void handleApply()}
              >
                <CheckCircle2 className="h-4 w-4" />
                {applying ? "正在快照并写入..." : `确认应用所选修改 (${checkedFields.size})`}
              </Button>
            </div>
          </div>
        </div>
      )}
    </Modal>
  );
}
