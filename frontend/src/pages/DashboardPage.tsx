import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Activity,
  Archive,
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
import { api, formatBytes, formatDateTime } from "@/api/client";
import type { DashboardStats } from "@/types";
import { Badge, platformLabel } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { StarRating } from "@/components/ui/StarRating";

export function DashboardPage() {
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [loading, setLoading] = useState(true);
  const navigate = useNavigate();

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
  }, []);

  if (loading && !stats) {
    return (
      <div className="flex h-64 items-center justify-center text-sm text-slate-400">
        正在加载数据看板...
      </div>
    );
  }

  if (!stats) return null;

  const statusTone = (status: string) => {
    if (status === "online") return "emerald" as const;
    if (status === "unconfigured") return "neutral" as const;
    return "rose" as const;
  };

  const statusText = (status: string) => {
    if (status === "online") return "在线";
    if (status === "unconfigured") return "待 Phase 3 配置";
    return "离线";
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white">数据看板</h1>
          <p className="mt-1 text-sm text-slate-400">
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
        <div className="rounded-2xl border border-slate-800 bg-surface-900 p-5">
          <div className="flex items-center justify-between text-slate-400">
            <span className="text-xs font-medium">角色卡总数</span>
            <Layers className="h-4 w-4 text-indigo-400" />
          </div>
          <div className="mt-2 text-3xl font-bold text-white">{stats.total_cards}</div>
          <div className="mt-2 flex flex-wrap gap-1.5 text-[11px] text-slate-400">
            <span>酒馆 {stats.platform_counts.sillytavern ?? 0}</span>
            <span>·</span>
            <span>RP-Hub {stats.platform_counts.rphub ?? 0}</span>
            <span>·</span>
            <span>双端 {stats.platform_counts.both ?? 0}</span>
          </div>
        </div>

        <div className="rounded-2xl border border-slate-800 bg-surface-900 p-5">
          <div className="flex items-center justify-between text-slate-400">
            <span className="text-xs font-medium">已部署至酒馆</span>
            <Activity className="h-4 w-4 text-amber-400" />
          </div>
          <div className="mt-2 text-3xl font-bold text-white">{stats.deployed_sillytavern}</div>
          <div className="mt-2 text-xs text-slate-500">已部署至 RP-Hub: {stats.deployed_rphub}</div>
        </div>

        <div className="rounded-2xl border border-slate-800 bg-surface-900 p-5">
          <div className="flex items-center justify-between text-slate-400">
            <span className="text-xs font-medium">预设总数</span>
            <Sliders className="h-4 w-4 text-emerald-400" />
          </div>
          <div className="mt-2 text-3xl font-bold text-white">{stats.total_presets}</div>
          <div className="mt-2 text-xs text-slate-500">酒馆 / RP-Hub 预设库</div>
        </div>

        <div className="rounded-2xl border border-slate-800 bg-surface-900 p-5">
          <div className="flex items-center justify-between text-slate-400">
            <span className="text-xs font-medium">回收站</span>
            <Trash2 className="h-4 w-4 text-rose-400" />
          </div>
          <div className="mt-2 text-3xl font-bold text-white">{stats.trash_count}</div>
          <div className="mt-2 text-xs text-slate-500">支持随时恢复或彻底清理</div>
        </div>

        <div className="rounded-2xl border border-slate-800 bg-surface-900 p-5">
          <div className="flex items-center justify-between text-slate-400">
            <span className="text-xs font-medium">存储占用</span>
            <HardDrive className="h-4 w-4 text-cyan-400" />
          </div>
          <div className="mt-2 text-3xl font-bold text-white">
            {formatBytes(stats.storage_bytes)}
          </div>
          <div className="mt-2 text-xs text-slate-500">持久化目录 `/app/data`</div>
        </div>
      </div>

      {/* 双端状态监控 */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {stats.sync_targets.map((target) => (
          <div
            key={target.type}
            className="flex items-center justify-between rounded-2xl border border-slate-800 bg-surface-900 p-5"
          >
            <div>
              <div className="flex items-center gap-2.5">
                <span className="text-base font-semibold text-white">{target.name}</span>
                <Badge tone={statusTone(target.status)}>{statusText(target.status)}</Badge>
              </div>
              <div className="mt-1.5 text-xs text-slate-400">
                最后同步时间：{formatDateTime(target.last_sync_at)}
              </div>
            </div>
            <div className="text-right">
              <div className="text-2xl font-bold text-slate-200">{target.deployed_count}</div>
              <div className="text-xs text-slate-500">已部署卡片</div>
            </div>
          </div>
        ))}
      </div>

      {/* 图表区 */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="rounded-2xl border border-slate-800 bg-surface-900 p-5">
          <h2 className="mb-4 text-base font-semibold text-white">评分分布统计</h2>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={stats.rating_distribution}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                <XAxis dataKey="bucket" stroke="#94a3b8" fontSize={12} />
                <YAxis stroke="#94a3b8" fontSize={12} allowDecimals={false} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: "#0f131c",
                    borderColor: "#334155",
                    borderRadius: "0.75rem",
                    color: "#f8fafc",
                  }}
                />
                <Bar dataKey="count" name="角色卡数量" fill="#6366f1" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="rounded-2xl border border-slate-800 bg-surface-900 p-5">
          <h2 className="mb-4 text-base font-semibold text-white">Top 10 高频标签</h2>
          {stats.top_tags.length === 0 ? (
            <div className="flex h-64 items-center justify-center text-sm text-slate-500">
              暂无标签数据，导入角色卡后将自动统计
            </div>
          ) : (
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={stats.top_tags} layout="vertical" margin={{ left: 16 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                  <XAxis type="number" stroke="#94a3b8" fontSize={12} allowDecimals={false} />
                  <YAxis
                    type="category"
                    dataKey="name"
                    stroke="#cbd5e1"
                    fontSize={12}
                    width={96}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: "#0f131c",
                      borderColor: "#334155",
                      borderRadius: "0.75rem",
                      color: "#f8fafc",
                    }}
                  />
                  <Bar dataKey="count" name="关联卡数" fill="#10b981" radius={[0, 6, 6, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </div>

      {/* 近期新增/修改记录 */}
      <div className="rounded-2xl border border-slate-800 bg-surface-900 p-5">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-base font-semibold text-white">近期新增 / 修改记录</h2>
          <Button variant="ghost" size="sm" onClick={() => navigate("/vault")}>
            前往角色卡仓库
          </Button>
        </div>

        {stats.recent_cards.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-10 text-center text-sm text-slate-500">
            <Archive className="mb-2 h-8 w-8 text-slate-600" />
            仓库中暂无角色卡，请前往“角色卡仓库”导入 PNG 或 JSON 卡。
          </div>
        ) : (
          <div className="divide-y divide-slate-800/80">
            {stats.recent_cards.map((card) => {
              const pInfo = platformLabel(card.platform_support);
              return (
                <div
                  key={card.id}
                  onClick={() => navigate("/vault")}
                  className="flex cursor-pointer items-center justify-between gap-4 py-3 transition-colors hover:bg-surface-800/40 px-2 rounded-lg"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    {card.avatar_url ? (
                      <img
                        src={card.avatar_url}
                        alt={card.name}
                        className="h-11 w-11 rounded-lg object-cover border border-slate-700"
                      />
                    ) : (
                      <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-surface-800 text-slate-500">
                        <UserSquare2 className="h-5 w-5" />
                      </div>
                    )}
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="truncate font-medium text-slate-100">{card.name}</span>
                        <Badge tone={pInfo.tone}>{pInfo.label}</Badge>
                      </div>
                      <div className="mt-0.5 truncate text-xs text-slate-400">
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
