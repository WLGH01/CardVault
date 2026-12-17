import { useEffect, useState, type ReactNode } from "react";
import { NavLink, useLocation } from "react-router-dom";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowLeftRight,
  LayoutDashboard,
  Library,
  Menu,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  Sliders,
  Sparkles,
  Sun,
  Trash2,
  X,
} from "lucide-react";
import { api, SYNC_COMPLETED_EVENT } from "@/api/client";
import { useTheme } from "@/contexts/ThemeContext";

interface LayoutProps {
  children: ReactNode;
  trashCountOverride?: number | null;
}

const SIDEBAR_STORAGE_KEY = "cardvault-sidebar-collapsed";

const NAV_ITEMS = [
  { to: "/", label: "数据看板", icon: LayoutDashboard, end: true },
  { to: "/vault", label: "角色卡仓库", icon: Library },
  { to: "/gacha", label: "随机抽卡", icon: Sparkles },
  { to: "/sync", label: "双端同步中心", icon: ArrowLeftRight },
  { to: "/presets", label: "预设仓储", icon: Sliders },
  { to: "/trash", label: "回收站", icon: Trash2, showTrashBadge: true },
  { to: "/settings", label: "备份与 AI 设置", icon: Settings },
];

export function Layout({ children, trashCountOverride }: LayoutProps) {
  const [trashCount, setTrashCount] = useState<number>(0);
  const [collapsed, setCollapsed] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(SIDEBAR_STORAGE_KEY) === "1";
    } catch {
      return false;
    }
  });
  const [mobileOpen, setMobileOpen] = useState(false);

  const { theme, setTheme, toggleTheme } = useTheme();
  const location = useLocation();
  const isSyncRoute = location.pathname.startsWith("/sync");

  useEffect(() => {
    if (trashCountOverride !== undefined && trashCountOverride !== null) {
      setTrashCount(trashCountOverride);
      return;
    }
    api
      .getTrashCount()
      .then((s) => setTrashCount(s.trash_count))
      .catch(() => {});
  }, [trashCountOverride]);

  useEffect(() => {
    let revision: string | undefined;
    let disposed = false;
    let running = false;
    const check = async () => {
      if (document.hidden || running) return;
      running = true;
      try {
        const result = await api.cardRevision();
        if (!disposed && revision !== undefined && revision !== result.revision) {
          window.dispatchEvent(new Event(SYNC_COMPLETED_EVENT));
        }
        revision = result.revision;
      } catch {
        // Retry on the next interval.
      } finally {
        running = false;
      }
    };
    void check();
    const events = new EventSource("/api/cards/events");
    events.onmessage = () => {
      if (!document.hidden) window.dispatchEvent(new Event(SYNC_COMPLETED_EVENT));
    };
    events.onopen = () => void check();
    const timer = window.setInterval(check, 300000);
    document.addEventListener("visibilitychange", check);
    return () => {
      disposed = true;
      events.close();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, []);

  useEffect(() => {
    setMobileOpen(false);
  }, [location.pathname]);

  const toggleCollapse = () => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(SIDEBAR_STORAGE_KEY, next ? "1" : "0");
      } catch {
        // ignore
      }
      return next;
    });
  };

  const renderSidebarBody = (isCompact: boolean) => (
    <div className="flex h-full flex-col">
      {/* Brand header */}
      <div
        className={`mb-5 flex items-center ${
          isCompact ? "justify-center" : "justify-between px-1.5"
        }`}
      >
        <div className="flex items-center gap-3">
          <img
            src="/icon.png"
            alt="CardVault"
            className="h-9 w-9 shrink-0 rounded-xl shadow-md shadow-indigo-500/20"
          />
          {!isCompact && (
            <div className="min-w-0">
              <div className="truncate text-base font-bold tracking-tight text-ink">CardVault</div>
              <div className="truncate text-[11px] text-ink-muted">角色卡中央仓库</div>
            </div>
          )}
        </div>
        {!isCompact && (
          <button
            type="button"
            onClick={toggleCollapse}
            className="hidden rounded-lg p-1.5 text-ink-muted transition-colors hover:bg-panel-subtle hover:text-ink lg:inline-flex"
            title="收起侧边栏"
          >
            <PanelLeftClose className="h-4 w-4" />
          </button>
        )}
      </div>

      {isCompact && (
        <button
          type="button"
          onClick={toggleCollapse}
          className="mb-3 hidden self-center rounded-lg p-2 text-ink-muted transition-colors hover:bg-panel-subtle hover:text-ink lg:inline-flex"
          title="展开侧边栏"
        >
          <PanelLeftOpen className="h-4 w-4" />
        </button>
      )}

      {/* Navigation */}
      <nav className="flex-1 space-y-1">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          return (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              title={isCompact ? item.label : undefined}
              className="group relative block"
            >
              {({ isActive }) => (
                <div
                  className={`relative flex items-center ${
                    isCompact ? "justify-center px-2 py-2.5" : "justify-between px-3.5 py-2.5"
                  } rounded-xl text-sm font-medium transition-colors ${
                    isActive
                      ? "text-indigo-700 dark:text-indigo-200"
                      : "text-ink-muted hover:bg-panel-subtle/70 hover:text-ink"
                  }`}
                >
                  {isActive && (
                    <motion.div
                      layoutId="sidebar-active-indicator"
                      transition={{ type: "spring", stiffness: 380, damping: 32 }}
                      className="absolute inset-0 rounded-xl border border-indigo-200/90 bg-indigo-50/90 shadow-xs dark:border-indigo-500/30 dark:bg-indigo-500/15"
                    />
                  )}
                  <span className="relative z-10 flex items-center gap-2.5">
                    <Icon className="h-4 w-4 shrink-0" />
                    {!isCompact && <span>{item.label}</span>}
                  </span>
                  {item.showTrashBadge && trashCount > 0 && (
                    <span
                      className={`relative z-10 rounded-full bg-rose-500/15 px-2 py-0.5 text-[11px] font-semibold text-rose-600 dark:text-rose-300 ${
                        isCompact ? "absolute -right-0.5 -top-0.5 px-1.5 text-[10px]" : ""
                      }`}
                    >
                      {trashCount}
                    </span>
                  )}
                </div>
              )}
            </NavLink>
          );
        })}
      </nav>

      {/* Theme switcher & status */}
      <div className="mt-4 space-y-2.5 border-t border-line pt-3">
        {isCompact ? (
          <button
            type="button"
            onClick={toggleTheme}
            className="mx-auto flex h-9 w-9 items-center justify-center rounded-xl border border-line bg-inset text-ink-secondary transition-colors hover:border-indigo-400 hover:text-indigo-500"
            title={theme === "dark" ? "切换为白昼模式" : "切换为暗夜模式"}
          >
            {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>
        ) : (
          <div className="grid grid-cols-2 gap-1 rounded-xl border border-line bg-inset p-1">
            <button
              type="button"
              onClick={() => setTheme("light")}
              className={`flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-medium transition-all ${
                theme === "light"
                  ? "bg-panel text-amber-600 shadow-sm ring-1 ring-line"
                  : "text-ink-muted hover:text-ink"
              }`}
            >
              <Sun className="h-3.5 w-3.5" />
              白昼
            </button>
            <button
              type="button"
              onClick={() => setTheme("dark")}
              className={`flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-medium transition-all ${
                theme === "dark"
                  ? "bg-panel text-indigo-300 shadow-sm ring-1 ring-line"
                  : "text-ink-muted hover:text-ink"
              }`}
            >
              <Moon className="h-3.5 w-3.5" />
              暗夜
            </button>
          </div>
        )}

        {!isCompact && (
          <div className="rounded-xl border border-line bg-inset/80 px-3 py-2 text-[11px] text-ink-muted">
            <div className="font-medium text-ink-secondary">CardVault Gallery Edition</div>
            <div className="mt-0.5 text-[10px] text-ink-faint">SQLite WAL · WebP Thumb Cache</div>
          </div>
        )}
      </div>
    </div>
  );

  return (
    <div className="relative flex min-h-screen bg-canvas text-ink">
      {/* Ambient gradient orbs so frosted glass panels have depth */}
      <div className="pointer-events-none fixed inset-0 overflow-hidden" aria-hidden="true">
        <div className="absolute -left-24 -top-24 h-96 w-96 rounded-full bg-indigo-400/20 blur-3xl dark:bg-indigo-600/20" />
        <div className="absolute right-0 top-1/4 h-80 w-80 rounded-full bg-cyan-400/15 blur-3xl dark:bg-cyan-500/15" />
        <div className="absolute bottom-0 left-1/3 h-80 w-80 rounded-full bg-purple-400/15 blur-3xl dark:bg-purple-600/15" />
      </div>

      {/* Desktop Sidebar */}
      <aside
        className={`cv-glass-strong sticky top-0 z-20 hidden h-screen shrink-0 border-r border-line/80 transition-all duration-200 lg:block ${
          collapsed ? "w-[74px] px-2.5 py-5" : "w-64 px-4 py-5"
        }`}
      >
        {renderSidebarBody(collapsed)}
      </aside>

      {/* Mobile Drawer */}
      <AnimatePresence>
        {mobileOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex bg-black/50 backdrop-blur-sm lg:hidden"
            onClick={() => setMobileOpen(false)}
          >
            <motion.aside
              initial={{ x: -272 }}
              animate={{ x: 0 }}
              exit={{ x: -272 }}
              transition={{ type: "spring", stiffness: 360, damping: 32 }}
              className="cv-glass-strong relative h-full w-68 border-r border-line/80 px-4 py-5 shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                onClick={() => setMobileOpen(false)}
                className="absolute right-3 top-4 rounded-lg p-1.5 text-ink-muted hover:bg-panel-subtle hover:text-ink"
              >
                <X className="h-4 w-4" />
              </button>
              {renderSidebarBody(false)}
            </motion.aside>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Main Content */}
      <div className="relative z-10 flex min-w-0 flex-1 flex-col">
        {/* Mobile top bar */}
        <header className="cv-glass-strong sticky top-0 z-30 flex items-center justify-between border-b border-line/80 px-4 py-2.5 lg:hidden">
          <button
            type="button"
            onClick={() => setMobileOpen(true)}
            className="inline-flex items-center gap-2 rounded-xl border border-line bg-inset px-2.5 py-1.5 text-xs font-medium text-ink"
          >
            <Menu className="h-4 w-4" />
            导航
          </button>
          <div className="flex items-center gap-2">
            <img src="/icon.png" alt="CardVault" className="h-6 w-6 rounded-lg" />
            <span className="text-sm font-bold text-ink">CardVault</span>
          </div>
          <button
            type="button"
            onClick={toggleTheme}
            className="rounded-xl border border-line bg-inset p-1.5 text-ink-secondary"
            aria-label="切换黑白主题"
          >
            {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>
        </header>

        <main
          className={`min-w-0 flex-1 overflow-x-hidden ${
            isSyncRoute ? "px-4 py-4 lg:px-6" : "px-4 py-5 sm:px-6 lg:px-8 lg:py-6"
          }`}
        >
          <motion.div
            key={location.pathname}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.16, ease: "easeOut" }}
          >
            {children}
          </motion.div>
        </main>
      </div>
    </div>
  );
}
