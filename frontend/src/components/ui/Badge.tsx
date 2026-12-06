import type { ReactNode } from "react";
import { clsx } from "clsx";

interface BadgeProps {
  children: ReactNode;
  tone?: "neutral" | "indigo" | "emerald" | "amber" | "rose" | "cyan";
  className?: string;
}

const tones = {
  neutral: "bg-slate-800/90 text-slate-300 border-slate-700/80",
  indigo: "bg-indigo-500/15 text-indigo-300 border-indigo-500/30",
  emerald: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
  amber: "bg-amber-500/15 text-amber-300 border-amber-500/30",
  rose: "bg-rose-500/15 text-rose-300 border-rose-500/30",
  cyan: "bg-cyan-500/15 text-cyan-300 border-cyan-500/30",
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
