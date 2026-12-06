interface PosterGridSkeletonProps {
  count?: number;
  className?: string;
}

export function PosterGridSkeleton({
  count = 12,
  className = "grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6",
}: PosterGridSkeletonProps) {
  return (
    <div className={className}>
      {Array.from({ length: count }).map((_, idx) => (
        <div
          key={idx}
          className="relative aspect-[2/3] overflow-hidden rounded-2xl border border-line bg-panel-subtle animate-pulse"
        >
          <div className="absolute inset-x-3 bottom-3 space-y-2">
            <div className="h-4 w-2/3 rounded-md bg-line-strong/70" />
            <div className="h-3 w-1/2 rounded-md bg-line/70" />
          </div>
        </div>
      ))}
    </div>
  );
}
