import type { ReactNode } from "react";
import { clsx } from "clsx";

interface BadgeProps {
  children: ReactNode;
  tone?: "neutral" | "indigo" | "emerald" | "amber" | "rose" | "cyan";
  className?: string;
}

const tones = {
  neutral:
    "bg-panel-subtle text-ink-secondary border-line-strong/70",
  indigo:
    "bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-500/15 dark:text-indigo-300 dark:border-indigo-500/30",
  emerald:
    "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30",
  amber:
    "bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30",
  rose:
    "bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-500/15 dark:text-rose-300 dark:border-rose-500/30",
  cyan:
    "bg-cyan-50 text-cyan-700 border-cyan-200 dark:bg-cyan-500/15 dark:text-cyan-300 dark:border-cyan-500/30",
};

export function Badge({ children, tone = "neutral", className }: BadgeProps) {
  return (
    <span
      className={clsx(
        "inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-medium",
        tones[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}

export function platformLabel(platform: string): { label: string; tone: BadgeProps["tone"] } {
  switch (platform) {
    case "sillytavern":
      return { label: "仅酒馆", tone: "amber" };
    case "rphub":
      return { label: "仅 RP-Hub", tone: "cyan" };
    default:
      return { label: "双端通用", tone: "indigo" };
  }
}
