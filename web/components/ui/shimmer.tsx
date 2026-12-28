// Shimmering text: what Dreamshift shows while it waits ("Checking the code…", "Transcribing…", a busy button's label):
// the words stay readable and a soft light runs across them. Replaces every spinner and dot animation.
import type { ComponentProps } from "react";
import { cn } from "../../lib/utils.ts";

export function Shimmer({ className, children, ...props }: ComponentProps<"span">) {
  return (
    <span data-slot="shimmer" role="status" className={cn("td-shimmer-text", className)} {...props}>
      {children}
    </span>
  );
}
