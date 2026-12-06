import { Sparkles } from "lucide-react";
import { Badge } from "@/components/ui/Badge";

interface ComingSoonPageProps {
  title: string;
  phase: string;
  description: string;
  features: string[];
}

export function ComingSoonPage({ title, phase, description, features }: ComingSoonPageProps) {
  return (
    <div className="mx-auto max-w-2xl py-12">
      <div className="rounded-2xl border border-slate-800 bg-surface-900 p-8 text-center">
        <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-indigo-500/15 text-indigo-400">
          <Sparkles className="h-6 w-6" />
        </div>
        <Badge tone="indigo">{phase}</Badge>
        <h1 className="mt-3 text-2xl font-bold text-white">{title}</h1>
        <p className="mt-2 text-sm text-slate-400">{description}</p>
        <div className="mt-6 rounded-xl border border-slate-800 bg-surface-950/60 p-4 text-left">
          <div className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-500">
            计划交付能力
          </div>
          <ul className="space-y-1.5 text-sm text-slate-300">
            {features.map((f) => (
              <li key={f}>• {f}</li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}
