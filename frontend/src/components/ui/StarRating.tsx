import { Star } from "lucide-react";

interface StarRatingProps {
  value: number;
  onChange?: (next: number) => void;
  size?: "sm" | "md";
  readonly?: boolean;
}

export function StarRating({
  value,
  onChange,
  size = "sm",
  readonly = false,
}: StarRatingProps) {
  const starSize = size === "sm" ? "h-4 w-4" : "h-5 w-5";

  const handleStarClick = (starIndex: number, isLeftHalf: boolean) => {
    if (readonly || !onChange) return;
    const target = starIndex + (isLeftHalf ? 0.5 : 1.0);
    // Clicking the same rating again clears to 0
    onChange(Math.abs(target - value) < 0.01 ? 0 : target);
  };

  return (
    <div className="inline-flex items-center gap-0.5" title={`评分: ${value.toFixed(1)} / 5.0`}>
      {[0, 1, 2, 3, 4].map((idx) => {
        const diff = value - idx;
        const fillPct = diff >= 1 ? 100 : diff >= 0.5 ? 50 : 0;

        return (
          <div
            key={idx}
            className={`relative ${readonly ? "" : "cursor-pointer"}`}
            onClick={(e) => {
              if (readonly || !onChange) return;
              const rect = e.currentTarget.getBoundingClientRect();
              const isLeft = e.clientX - rect.left < rect.width / 2;
              handleStarClick(idx, isLeft);
            }}
          >
            <Star className={`${starSize} text-slate-300 dark:text-slate-700`} />
            {fillPct > 0 && (
              <div
                className="pointer-events-none absolute inset-0 overflow-hidden"
                style={{ width: `${fillPct}%` }}
              >
                <Star className={`${starSize} fill-amber-400 text-amber-400`} />
              </div>
            )}
          </div>
        );
      })}
      <span className="ml-1 text-xs font-medium text-ink-muted">
        {value > 0 ? value.toFixed(1) : "-"}
      </span>
    </div>
  );
}
