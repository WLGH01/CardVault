import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { AnimatePresence, motion } from "framer-motion";
import {
  Download,
  Edit3,
  Eye,
  RotateCw,
  Send,
  Shuffle,
  Sparkles,
  UserSquare2,
} from "lucide-react";
import { api } from "@/api/client";
import type { CardDetail, CardSummary, TagItem } from "@/types";
import { Badge, platformLabel } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { StarRating } from "@/components/ui/StarRating";
import { useToast } from "@/components/ui/Toast";

export function GachaPage() {
  const [pool, setPool] = useState<"all" | "sillytavern" | "rphub">("all");
  const [strictOnly, setStrictOnly] = useState(false);
  const [minRating, setMinRating] = useState<number>(0);
  const [allTags, setAllTags] = useState<TagItem[]>([]);
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [tagMode, setTagMode] = useState<"and" | "or">("and");

  const [poolTotal, setPoolTotal] = useState<number | null>(null);
  const [drawn, setDrawn] = useState<CardSummary[]>([]);
  const [flippedIds, setFlippedIds] = useState<Set<string>>(new Set());
  const [roundKey, setRoundKey] = useState(0);
  const [shuffling, setShuffling] = useState(false);

  const [previewDetail, setPreviewDetail] = useState<CardDetail | null>(null);

  const { notify } = useToast();
  const navigate = useNavigate();

  useEffect(() => {
    api
      .listTags()
      .then(setAllTags)
      .catch(() => {});
  }, []);

  const toggleTag = (name: string) => {
    setSelectedTags((prev) =>
      prev.includes(name) ? prev.filter((t) => t !== name) : [...prev, name],
    );
  };

  const handleDraw = async () => {
    setShuffling(true);
    try {
      const res = await api.drawGacha({
        pool,
        strict_platform_only: strictOnly,
        tags: selectedTags,
        tag_mode: tagMode,
        min_rating: minRating > 0 ? minRating : null,
        count: 3,
        exclude_ids: drawn.map((c) => c.id),
      });
      setFlippedIds(new Set());
      setDrawn(res.drawn);
      setPoolTotal(res.pool_total);
      setRoundKey((k) => k + 1);
      if (res.pool_total === 0) {
        notify("当前筛选卡池为空，请放宽筛选条件或先导入角色卡", "error");
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : "抽卡请求失败", "error");
    } finally {
      window.setTimeout(() => setShuffling(false), 380);
    }
  };

  const flipCard = (id: string) => {
    setFlippedIds((prev) => {
      if (prev.has(id)) return prev;
      const next = new Set(prev);
      next.add(id);
      return next;
    });
  };

  const revealAll = () => {
    setFlippedIds(new Set(drawn.map((c) => c.id)));
  };

  const handleOpenPreview = async (id: string) => {
    try {
      const full = await api.getCard(id);
      setPreviewDetail(full);
    } catch (err) {
      notify(err instanceof Error ? err.message : "加载角色详情失败", "error");
    }
  };

  const previewInner = (() => {
    if (!previewDetail) return {} as Record<string, unknown>;
    const d = previewDetail.card_data?.data;
    if (d && typeof d === "object" && !Array.isArray(d)) {
      return d as Record<string, unknown>;
    }
    return previewDetail.card_data ?? {};
  })();

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white">随机抽卡 (三选一翻牌)</h1>
          <p className="mt-1 text-sm text-slate-400">
            按卡池、评分与标签筛选候选集，随机洗牌抽取 3 张角色卡并触发 3D 翻牌揭示
          </p>
        </div>
        <div className="flex items-center gap-2">
          {drawn.length > 0 && flippedIds.size < drawn.length && (
            <Button variant="secondary" onClick={revealAll}>
              全部翻开预览
            </Button>
          )}
          <Button variant="primary" onClick={() => void handleDraw()} disabled={shuffling}>
            <Shuffle className={`h-4 w-4 ${shuffling ? "animate-spin" : ""}`} />
            {drawn.length > 0 ? "再抽一轮" : "开始洗牌抽卡"}
          </Button>
        </div>
      </div>

      {/* 卡池筛选区 */}
      <div className="space-y-4 rounded-2xl border border-slate-800 bg-surface-900 p-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex rounded-xl border border-slate-800 bg-surface-950 p-1 text-xs">
            {[
              { value: "all", label: "全部卡池" },
              { value: "sillytavern", label: "酒馆卡池" },
              { value: "rphub", label: "RP-Hub 卡池" },
            ].map((tab) => (
              <button
                key={tab.value}
                onClick={() => setPool(tab.value as "all" | "sillytavern" | "rphub")}
                className={`rounded-lg px-3 py-1.5 font-medium transition-colors ${
                  pool === tab.value
                    ? "bg-indigo-600 text-white"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {pool !== "all" && (
            <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-slate-800 bg-surface-950 px-3 py-2 text-xs text-slate-300">
              <input
                type="checkbox"
                checked={strictOnly}
                onChange={(e) => setStrictOnly(e.target.checked)}
                className="accent-indigo-500"
              />
              仅限该平台专属卡（排除双端通用）
            </label>
          )}

          <select
            value={minRating}
            onChange={(e) => setMinRating(Number(e.target.value))}
            className="rounded-xl border border-slate-700/80 bg-surface-950 px-3 py-2 text-xs text-slate-200"
          >
            <option value={0}>不限最低评分</option>
            <option value={3}>3.0★ 及以上</option>
            <option value={4}>4.0★ 及以上</option>
            <option value={4.5}>4.5★ 及以上</option>
          </select>

          {poolTotal !== null && (
            <span className="ml-auto text-xs text-slate-400">
              当前命中卡池: <strong className="text-indigo-300">{poolTotal}</strong> 张
            </span>
          )}
        </div>

        {allTags.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 border-t border-slate-800/80 pt-3">
            <span className="text-xs text-slate-400">标签过滤:</span>
            <button
              onClick={() => setTagMode((m) => (m === "and" ? "or" : "and"))}
              className="rounded-md border border-slate-700 bg-surface-950 px-2 py-0.5 text-[11px] font-semibold text-indigo-300"
            >
              {tagMode === "and" ? "交集 (AND)" : "并集 (OR)"}
            </button>
            {allTags.slice(0, 20).map((t) => {
              const active = selectedTags.includes(t.name);
              return (
                <button
                  key={t.id}
                  onClick={() => toggleTag(t.name)}
                  className={`rounded-lg border px-2.5 py-1 text-xs transition-colors ${
                    active
                      ? "border-indigo-500 bg-indigo-500/20 text-indigo-200"
                      : "border-slate-800 bg-surface-950 text-slate-400 hover:border-slate-700"
                  }`}
                >
                  #{t.name}
                </button>
              );
            })}
            {selectedTags.length > 0 && (
              <button
                onClick={() => setSelectedTags([])}
                className="text-xs text-rose-400 hover:underline"
              >
                清除
              </button>
            )}
          </div>
        )}
      </div>

      {/* 抽卡提示 */}
      {poolTotal !== null && poolTotal > 0 && poolTotal < 3 && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200">
          当前符合条件的卡池仅剩 {poolTotal} 张（不足 3 张），已按实际数量展示全部候选卡背。
        </div>
      )}

      {/* 3D 翻牌舞台 */}
      {drawn.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-3xl border border-dashed border-slate-800 bg-surface-900/40 py-24 text-center">
          <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-gradient-to-br from-indigo-500/20 to-purple-500/20 text-indigo-300 ring-1 ring-indigo-500/30">
            <Sparkles className="h-8 w-8" />
          </div>
          <h2 className="text-lg font-semibold text-white">命运卡池已就绪</h2>
          <p className="mt-1.5 max-w-md text-sm text-slate-400">
            配置上方卡池与标签过滤条件，点击“开始洗牌抽卡”随机抽取 3 张角色卡。
          </p>
          <Button
            variant="primary"
            className="mt-6"
            onClick={() => void handleDraw()}
            disabled={shuffling}
          >
            <Shuffle className="h-4 w-4" />
            立即抽卡
          </Button>
        </div>
      ) : (
        <AnimatePresence mode="wait">
          <motion.div
            key={roundKey}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="mx-auto grid max-w-5xl grid-cols-1 gap-6 md:grid-cols-3"
          >
            {drawn.map((card, index) => {
              const isFlipped = flippedIds.has(card.id);
              const pInfo = platformLabel(card.platform_support);

              return (
                <motion.div
                  key={card.id}
                  initial={{ opacity: 0, y: 40, scale: 0.9, rotateZ: (index - 1) * 6 }}
                  animate={{ opacity: 1, y: 0, scale: 1, rotateZ: 0 }}
                  transition={{
                    type: "spring",
                    stiffness: 240,
                    damping: 22,
                    delay: index * 0.12,
                  }}
                  style={{ perspective: 1200 }}
                  className="h-[460px] w-full"
                >
                  <motion.div
                    animate={{ rotateY: isFlipped ? 180 : 0 }}
                    transition={{ type: "spring", stiffness: 200, damping: 24 }}
                    style={{ transformStyle: "preserve-3d" }}
                    className="relative h-full w-full"
                  >
                    {/* 卡背 */}
                    <div
                      onClick={() => flipCard(card.id)}
                      style={{ backfaceVisibility: "hidden" }}
                      className="absolute inset-0 flex cursor-pointer flex-col items-center justify-between rounded-3xl border border-indigo-500/40 bg-gradient-to-br from-slate-900 via-indigo-950/70 to-slate-950 p-6 shadow-2xl shadow-indigo-950/60 transition-transform hover:-translate-y-1"
                    >
                      <div className="flex w-full items-center justify-between text-[11px] uppercase tracking-widest text-indigo-300/70">
                        <span>CARDVAULT</span>
                        <span>0{index + 1}</span>
                      </div>

                      <div className="flex flex-col items-center text-center">
                        <div className="flex h-24 w-24 items-center justify-center rounded-full border border-indigo-400/30 bg-indigo-500/10 shadow-inner shadow-indigo-500/20">
                          <Sparkles className="h-10 w-10 text-indigo-300" />
                        </div>
                        <div className="mt-5 text-base font-semibold tracking-wide text-indigo-100">
                          点击翻开角色卡
                        </div>
                        <div className="mt-1 text-xs text-indigo-300/60">
                          3D 揭示隐藏命运角色
                        </div>
                      </div>

                      <div className="w-full rounded-xl border border-indigo-500/20 bg-black/25 py-2 text-center text-[11px] text-indigo-200/70">
                        Click to Flip
                      </div>
                    </div>

                    {/* 卡面 */}
                    <div
                      style={{
                        backfaceVisibility: "hidden",
                        transform: "rotateY(180deg)",
                      }}
                      className="absolute inset-0 flex flex-col overflow-hidden rounded-3xl border border-slate-700 bg-surface-900 shadow-2xl"
                    >
                      <div className="relative h-56 shrink-0 overflow-hidden bg-surface-800">
                        {card.avatar_url ? (
                          <img
                            src={card.avatar_url}
                            alt={card.name}
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <div className="flex h-full w-full items-center justify-center text-slate-500">
                            <UserSquare2 className="h-12 w-12" />
                          </div>
                        )}
                        <div className="absolute right-3 top-3">
                          <Badge tone={pInfo.tone}>{pInfo.label}</Badge>
                        </div>
                        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-surface-900 via-surface-900/60 to-transparent px-4 pb-2 pt-8">
                          <h3 className="truncate text-lg font-bold text-white">{card.name}</h3>
                        </div>
                      </div>

                      <div className="flex flex-1 flex-col justify-between p-4">
                        <div>
                          <div className="flex items-center justify-between">
                            <StarRating value={card.rating} readonly />
                            <span className="text-[11px] text-slate-500">
                              {card.source_format.toUpperCase()}
                            </span>
                          </div>
                          <p className="mt-2 line-clamp-3 text-xs leading-relaxed text-slate-400">
                            {card.description || "暂无角色描述"}
                          </p>
                          <div className="mt-2.5 flex flex-wrap gap-1">
                            {card.tags.slice(0, 3).map((t) => (
                              <span
                                key={t.id}
                                className="rounded bg-surface-800 px-1.5 py-0.5 text-[10px] text-slate-300"
                              >
                                #{t.name}
                              </span>
                            ))}
                          </div>
                        </div>

                        <div className="grid grid-cols-2 gap-2 pt-3">
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => void handleOpenPreview(card.id)}
                          >
                            <Eye className="h-3.5 w-3.5" />
                            查看详情
                          </Button>
                          <Button
                            size="sm"
                            variant="primary"
                            onClick={() => navigate(`/editor/${card.id}`)}
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                            进入编辑
                          </Button>
                          <a
                            href={`/api/cards/${card.id}/export?format=png`}
                            className="inline-flex items-center justify-center gap-1 rounded-lg border border-slate-700 bg-surface-800 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-surface-700"
                          >
                            <Download className="h-3.5 w-3.5" />
                            导出 PNG
                          </a>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={async () => {
                              try {
                                const target =
                                  card.platform_support === "rphub" ? "rphub" : "sillytavern";
                                const res = await api.deployCards(target, [card.id]);
                                if (res.deployed_count > 0) {
                                  notify(
                                    target === "sillytavern"
                                      ? "已加入 SillyTavern 同步队列"
                                      : "已推送至 RP-Hub",
                                  );
                                } else {
                                  notify(res.results[0]?.error || "推送失败", "error");
                                }
                              } catch (err) {
                                notify(err instanceof Error ? err.message : "推送失败", "error");
                              }
                            }}
                            title="一键推送至酒馆 / RP-Hub"
                          >
                            <Send className="h-3.5 w-3.5" />
                            推送双端
                          </Button>
                        </div>
                      </div>
                    </div>
                  </motion.div>
                </motion.div>
              );
            })}
          </motion.div>
        </AnimatePresence>
      )}

      {drawn.length > 0 && (
        <div className="flex justify-center pt-2">
          <Button variant="secondary" onClick={() => void handleDraw()} disabled={shuffling}>
            <RotateCw className="h-4 w-4" />
            换一批（再抽 3 张）
          </Button>
        </div>
      )}

      {/* 详情预览弹窗 */}
      <Modal
        open={previewDetail !== null}
        onClose={() => setPreviewDetail(null)}
        title={previewDetail?.name ?? ""}
        subtitle="抽卡角色详情预览"
        maxWidth="max-w-2xl"
      >
        {previewDetail && (
          <div className="space-y-4">
            <div className="flex flex-wrap gap-2 text-xs">
              <Badge tone="indigo">世界书 {previewDetail.lorebook_count}</Badge>
              <Badge tone="emerald">正则 {previewDetail.regex_count}</Badge>
              <Badge tone="amber">备用开场白 {previewDetail.alt_greetings_count}</Badge>
            </div>
            <div className="rounded-xl border border-slate-800 bg-surface-950 p-4 text-xs leading-relaxed text-slate-300 space-y-3">
              <div>
                <div className="font-semibold text-slate-200">角色描述</div>
                <p className="mt-1 whitespace-pre-wrap text-slate-400 max-h-40 overflow-y-auto">
                  {String(previewInner.description || previewDetail.description || "无")}
                </p>
              </div>
              <div>
                <div className="font-semibold text-slate-200">开场白</div>
                <p className="mt-1 whitespace-pre-wrap text-slate-400 max-h-40 overflow-y-auto">
                  {String(previewInner.first_mes || "无")}
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setPreviewDetail(null)}>
                关闭
              </Button>
              <Button
                variant="primary"
                onClick={() => navigate(`/editor/${previewDetail.id}`)}
              >
                <Edit3 className="h-4 w-4" />
                前往深度编辑
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
