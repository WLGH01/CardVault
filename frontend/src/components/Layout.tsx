import { useEffect, useState, type ReactNode } from "react";
import { NavLink } from "react-router-dom";
import {
  ArrowLeftRight,
  Database,
  LayoutDashboard,
  Library,
  Settings,
  Sliders,
  Sparkles,
  Trash2,
} from "lucide-react";
import { api } from "@/api/client";

interface LayoutProps {
  children: ReactNode;
  trashCountOverride?: number | null;
}

export function Layout({ children, trashCountOverride }: LayoutProps) {
  const [trashCount, setTrashCount] = useState<number>(0);

  useEffect(() => {
    if (trashCountOverride !== undefined && trashCountOverride !== null) {
      setTrashCount(trashCountOverride);
      return;
    }
    api
      .getDashboardStats()
      .then((s) => setTrashCount(s.trash_count))
      .catch(() => {});
  }, [trashCountOverride]);

  const navClass = ({ isActive }: { isActive: boolean }) =>
    `flex items-center justify-between rounded-xl px-3.5 py-2.5 text-sm font-medium transition-colors ${
      isActive
        ? "bg-indigo-600/20 text-indigo-300 border border-indigo-500/30"
        : "text-slate-400 hover:bg-surface-800 hover:text-slate-100 border border-transparent"
    }`;

  return (
    <div className="flex min-h-screen bg-surface-950 text-slate-100">
      <aside className="sticky top-0 flex h-screen w-64 shrink-0 flex-col border-r border-slate-800/80 bg-surface-900/90 px-4 py-5">
        <div className="mb-6 flex items-center gap-3 px-2">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 to-purple-600 shadow-lg shadow-indigo-950/60">
            <Database className="h-5 w-5 text-white" />
          </div>
          <div>
            <div className="text-base font-bold tracking-tight text-white">CardVault</div>
            <div className="text-xs text-slate-400">角色卡中央仓库</div>
          </div>
        </div>

        <nav className="flex-1 space-y-1">
          <NavLink to="/" end className={navClass}>
            <span className="flex items-center gap-2.5">
              <LayoutDashboard className="h-4 w-4" />
              数据看板
            </span>
          </NavLink>
          <NavLink to="/vault" className={navClass}>
            <span className="flex items-center gap-2.5">
              <Library className="h-4 w-4" />
              角色卡仓库
            </span>
          </NavLink>
          <NavLink to="/gacha" className={navClass}>
            <span className="flex items-center gap-2.5">
              <Sparkles className="h-4 w-4" />
              随机抽卡
            </span>
          </NavLink>
          <NavLink to="/sync" className={navClass}>
            <span className="flex items-center gap-2.5">
              <ArrowLeftRight className="h-4 w-4" />
              双端同步中心
            </span>
          </NavLink>
          <NavLink to="/presets" className={navClass}>
            <span className="flex items-center gap-2.5">
              <Sliders className="h-4 w-4" />
              预设仓储
            </span>
          </NavLink>
          <NavLink to="/trash" className={navClass}>
            <span className="flex items-center gap-2.5">
              <Trash2 className="h-4 w-4" />
              回收站
            </span>
            {trashCount > 0 && (
              <span className="rounded-full bg-rose-500/20 px-2 py-0.5 text-xs font-semibold text-rose-300">
                {trashCount}
              </span>
            )}
          </NavLink>
          <NavLink to="/settings" className={navClass}>
            <span className="flex items-center gap-2.5">
              <Settings className="h-4 w-4" />
              备份与 AI 设置
            </span>
          </NavLink>
        </nav>

        <div className="rounded-xl border border-slate-800 bg-surface-950/60 px-3 py-2.5 text-xs text-slate-400">
          <div className="font-medium text-slate-300">CardVault v1.0 · 全阶段完成</div>
          <div className="mt-0.5 text-[11px] text-slate-500">SQLite WAL · Unraid Ready</div>
        </div>
      </aside>

      <main className="min-w-0 flex-1 overflow-x-hidden px-6 py-6 lg:px-8">{children}</main>
    </div>
  );
}
