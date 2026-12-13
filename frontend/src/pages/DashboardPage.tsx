import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Activity,
  Archive,
  ArrowRight,
  HardDrive,
  Layers,
  RefreshCw,
  Sliders,
  Trash2,
  UserSquare2,
} from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { SYNC_COMPLETED_EVENT, api, formatBytes, formatDateTime, getThumbUrl } from "@/api/client";
import type { DashboardStats, SyncAutoResponse } from "@/types";
import { Badge, platformLabel } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { StarRating } from "@/components/ui/StarRating";
import { useTheme } from "@/contexts/ThemeContext";

export function DashboardPage() {
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [loading, setLoading] = useState(true);
  const navigate = useNavigate();
  const { theme } = useTheme();

  const load = async () => {
    setLoading(true);
    try {
      const data = await api.getDashboardStats();
      setStats(data);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
    const onSynced = (evt: Event) => {
      const detail = (evt as CustomEvent<SyncAutoResponse>).detail;
      if (
        detail &&
        (detail.rphub.imported_count > 0 ||
          detail.rphub.removed_count > 0 ||
          detail.sillytavern.queued_command_id)
      ) {
        api.getDashboardStats().then(setStats).catch(() => {});
      }
    };
    window.addEventListener(SYNC_COMPLETED_EVENT, onSynced);
    return () => window.removeEventListener(SYNC_COMPLETED_EVENT, onSynced);
  }, []);

  if (loading && !stats) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-5">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="h-28 rounded-2xl border border-line bg-panel animate-pulse" />
          ))}
        </div>
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <div className="h-72 rounded-2xl border border-line bg-panel animate-pulse" />
          <div className="h-72 rounded-2xl border border-line bg-panel animate-pulse" />
        </div>
      </div>
    );
  }

  if (!stats) return null;

  const isDark = theme === "dark";
  const gridStroke = isDark ? "#1e293b" : "#e2e8f0";
  const axisStroke = isDark ? "#94a3b8" : "#64748b";
  const tooltipStyle = {
    backgroundColor: isDark ? "#0f131c" : "#ffffff",
    borderColor: isDark ? "#334155" : "#cbd5e1",
    borderRadius: "0.75rem",
    color: isDark ? "#f8fafc" : "#0f172a",
    boxShadow: "0 10px 25px -5px rgba(0, 0, 0, 0.15)",
  };

  const statusTone = (status: string) => {
    if (status === "online") return "emerald" as const;
    if (status === "unconfigured") return "neutral" as const;
    return "rose" as const;
  };

  const statusText = (status: string) => {
    if (status === "online") return "在线";
    if (status === "unconfigured") return "未配置";
    return "离线";
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-ink">数据看板</h1>
          <p className="mt-1 text-sm text-ink-muted">
            总览角色卡仓储规模、双端同步状态、评分与高频标签分布
          </p>
        </div>
        <Button variant="secondary" onClick={() => void load()} disabled={loading}>
          <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
          刷新统计
        </Button>
      </div>

      {/* 核心指标卡片 */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-5">
        <div
          onClick={() => navigate("/vault")}
          className="cv-glass cursor-pointer rounded-2xl border border-line/80 p-5 transition-all hover:-translate-y-0.5 hover:border-indigo-400/70"
        >
          <div className="flex items-center justify-between text-ink-muted">
            <span className="text-xs font-medium">角色卡总数</span>
            <Layers className="h-4 w-4 text-indigo-500 dark:text-indigo-400" />
          </div>
          <div className="mt-2 text-3xl font-bold text-ink">{stats.total_cards}</div>
          <div className="mt-2 flex flex-wrap gap-1.5 text-[11px] text-ink-muted">
            <span>酒馆 {stats.platform_counts.sillytavern ?? 0}</span>
            <span>·</span>
            <span>RP-Hub {stats.platform_counts.rphub ?? 0}</span>
            <span>·</span>
            <span>通用 {stats.platform_counts.both ?? 0}</span>
          </div>
        </div>

        <div
          onClick={() => navigate("/sync")}
          className="cv-glass cursor-pointer rounded-2xl border border-line/80 p-5 transition-all hover:-translate-y-0.5 hover:border-amber-400/70"
        >
          <div className="flex items-center justify-between text-ink-muted">
            <span className="text-xs font-medium">已部署至酒馆</span>
            <Activity className="h-4 w-4 text-amber-500 dark:text-amber-400" />
          </div>
          <div className="mt-2 text-3xl font-bold text-ink">{stats.deployed_sillytavern}</div>
          <div className="mt-2 text-xs text-ink-muted">已部署至 RP-Hub: {stats.deployed_rphub}</div>
        </div>

        <div
          onClick={() => navigate("/presets")}
          className="cv-glass cursor-pointer rounded-2xl border border-line/80 p-5 transition-all hover:-translate-y-0.5 hover:border-emerald-400/70"
        >
          <div className="flex items-center justify-between text-ink-muted">
            <span className="text-xs font-medium">通用预设总数</span>
            <Sliders className="h-4 w-4 text-emerald-500 dark:text-emerald-400" />
          </div>
          <div className="mt-2 text-3xl font-bold text-ink">{stats.total_presets}</div>
          <div className="mt-2 text-xs text-ink-muted">对话参数与模板预设库</div>
        </div>

        <div
          onClick={() => navigate("/trash")}
          className="cv-glass cursor-pointer rounded-2xl border border-line/80 p-5 transition-all hover:-translate-y-0.5 hover:border-rose-400/70"
        >
          <div className="flex items-center justify-between text-ink-muted">
            <span className="text-xs font-medium">回收站</span>
            <Trash2 className="h-4 w-4 text-rose-500 dark:text-rose-400" />
          </div>
          <div className="mt-2 text-3xl font-bold text-ink">{stats.trash_count}</div>
          <div className="mt-2 text-xs text-ink-muted">支持随时恢复或彻底清理</div>
        </div>

        <div
          onClick={() => navigate("/settings")}
          className="cv-glass cursor-pointer rounded-2xl border border-line/80 p-5 transition-all hover:-translate-y-0.5 hover:border-cyan-400/70"
        >
          <div className="flex items-center justify-between text-ink-muted">
            <span className="text-xs font-medium">存储占用</span>
            <HardDrive className="h-4 w-4 text-cyan-500 dark:text-cyan-400" />
          </div>
          <div className="mt-2 text-3xl font-bold text-ink">
            {formatBytes(stats.storage_bytes)}
          </div>
          <div className="mt-2 text-xs text-ink-muted">持久化目录 `/app/data`</div>
        </div>
      </div>

      {/* 双端状态监控 */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {stats.sync_targets.map((target) => (
          <div
            key={target.type}
            onClick={() => navigate("/sync")}
            className="cv-glass flex cursor-pointer items-center justify-between rounded-2xl border border-line/80 p-5 transition-all hover:border-indigo-400/70"
          >
            <div>
              <div className="flex items-center gap-2.5">
                <span className="text-base font-semibold text-ink">{target.name}</span>
                <Badge tone={statusTone(target.status)}>{statusText(target.status)}</Badge>
              </div>
              <div className="mt-1.5 text-xs text-ink-muted">
                最后同步时间：{formatDateTime(target.last_sync_at)}
              </div>
            </div>
            <div className="text-right">
              <div className="text-2xl font-bold text-ink-secondary">{target.deployed_count}</div>
              <div className="text-xs text-ink-muted">已部署卡片</div>
            </div>
          </div>
        ))}
      </div>

      {/* 图表区 */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="cv-glass rounded-2xl border border-line/80 p-5">
          <h2 className="mb-4 text-base font-semibold text-ink">评分分布统计</h2>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={stats.rating_distribution}>
                <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} />
                <XAxis dataKey="bucket" stroke={axisStroke} fontSize={12} />
                <YAxis stroke={axisStroke} fontSize={12} allowDecimals={false} />
                <Tooltip contentStyle={tooltipStyle} />
                <Bar dataKey="count" name="角色卡数量" fill="#6366f1" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="cv-glass rounded-2xl border border-line/80 p-5">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-base font-semibold text-ink">Top 10 高频标签</h2>
            <span className="text-xs text-ink-muted">点击下方标签快捷筛选</span>
          </div>
          {stats.top_tags.length === 0 ? (
            <div className="flex h-64 items-center justify-center text-sm text-ink-muted">
              暂无标签数据，导入角色卡后将自动统计
            </div>
          ) : (
            <div className="space-y-3">
              <div className="h-52">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={stats.top_tags} layout="vertical" margin={{ left: 16 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} />
                    <XAxis type="number" stroke={axisStroke} fontSize={12} allowDecimals={false} />
                    <YAxis
                      type="category"
                      dataKey="name"
                      stroke={axisStroke}
                      fontSize={12}
                      width={96}
                    />
                    <Tooltip contentStyle={tooltipStyle} />
                    <Bar dataKey="count" name="关联卡数" fill="#10b981" radius={[0, 6, 6, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <div className="flex flex-wrap gap-1.5 border-t border-line pt-2.5">
                {stats.top_tags.map((t) => (
                  <button
                    key={t.name}
                    type="button"
                    onClick={() => navigate(`/vault?tag=${encodeURIComponent(t.name)}`)}
                    className="rounded-lg border border-line bg-inset px-2 py-0.5 text-[11px] text-ink-secondary transition-colors hover:border-indigo-400 hover:text-indigo-600 dark:hover:text-indigo-300"
                  >
                    #{t.name} ({t.count})
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* 近期新增/修改记录 */}
      <div className="cv-glass rounded-2xl border border-line/80 p-5">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-base font-semibold text-ink">近期新增 / 修改记录</h2>
          <Button variant="ghost" size="sm" onClick={() => navigate("/vault")}>
            前往角色卡仓库
            <ArrowRight className="h-3.5 w-3.5" />
          </Button>
        </div>

        {stats.recent_cards.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-10 text-center text-sm text-ink-muted">
            <Archive className="mb-2 h-8 w-8 text-ink-faint" />
            仓库中暂无角色卡，请前往「角色卡仓库」导入 PNG 或 JSON 卡。
          </div>
        ) : (
          <div className="divide-y divide-line">
            {stats.recent_cards.map((card) => {
              const pInfo = platformLabel(card.platform_support);
              const imgSrc = getThumbUrl(card, 240);
              return (
                <div
                  key={card.id}
                  onClick={() => navigate(`/editor/${card.id}`)}
                  className="flex cursor-pointer items-center justify-between gap-4 rounded-xl px-2.5 py-2.5 transition-colors hover:bg-panel-subtle/70"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    {imgSrc ? (
                      <img
                        src={imgSrc}
                        alt={card.name}
                        loading="lazy"
                        decoding="async"
                        className="h-14 w-10 shrink-0 rounded-lg border border-line object-cover"
                      />
                    ) : (
                      <div className="flex h-14 w-10 shrink-0 items-center justify-center rounded-lg bg-panel-subtle text-ink-muted">
                        <UserSquare2 className="h-5 w-5" />
                      </div>
                    )}
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="truncate font-semibold text-ink">{card.name}</span>
                        <Badge tone={pInfo.tone}>{pInfo.label}</Badge>
                      </div>
                      <div className="mt-0.5 truncate text-xs text-ink-muted">
                        更新于 {formatDateTime(card.updated_at)} · 格式 {card.source_format.toUpperCase()}
                      </div>
                    </div>
                  </div>
                  <StarRating value={card.rating} readonly />
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
