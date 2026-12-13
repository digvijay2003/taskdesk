// shadcn's Skeleton with a shimmer (a soft light sweeping across) instead of a pulse: the one way Taskdesk shows that
// content is on its way. No spinners (docs/ui.md, "Loading and motion"). `line` for a line of text, `block` for a box,
// `circle` for an avatar or icon. SkeletonRows draws a list that is loading.
import type { ComponentProps } from "react";
import { cn } from "../../lib/utils.ts";

export function Skeleton({ className, shape = "line", ...props }: ComponentProps<"span"> & { shape?: "line" | "block" | "circle" }) {
  return <span data-slot="skeleton" aria-hidden="true" className={cn("td-shimmer block", shape === "line" && "h-3 w-full rounded-2xs", shape === "block" && "h-10 w-full rounded-sm", shape === "circle" && "size-6 rounded-full", className)} {...props} />;
}

/** A loading list: `rows` rows of a name line and a shorter meta line. `label` names it for screen readers. */
export function SkeletonRows({ rows = 3, label = "Loading", meta = true, className }: { rows?: number; label?: string; meta?: boolean; className?: string }) {
  return (
    <div data-slot="skeleton-rows" role="status" aria-label={label} aria-busy="true" className={cn("flex flex-col gap-3 py-2", className)}>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex flex-col gap-1.5">
          <Skeleton className={i % 2 ? "w-2/5" : "w-3/5"} />
          {meta && <Skeleton className={cn("h-2.5", i % 2 ? "w-3/5" : "w-4/5")} />}
        </div>
      ))}
    </div>
  );
}
