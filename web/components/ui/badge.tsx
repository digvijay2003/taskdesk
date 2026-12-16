// shadcn's Badge on Taskdesk's tokens, with the app's tones: neutral, outline, ok, bad, warn, now; sm is 18 px high.
import type { ComponentProps } from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../../lib/utils.ts";

export const badgeVariants = cva(
  "inline-flex w-fit shrink-0 items-center justify-center gap-1.5 overflow-hidden whitespace-nowrap rounded-xs border border-transparent h-[22px] px-2 text-xs font-medium [&>svg]:pointer-events-none",
  {
    variants: {
      variant: {
        neutral: "bg-surface-strong text-ink-muted",
        outline: "border-line-soft bg-transparent text-ink-muted",
        ok: "bg-live/8 text-(--add)",
        bad: "bg-destructive-soft text-destructive",
        warn: "bg-warn/14 text-warn",
        now: "bg-primary text-primary-foreground",
      },
      size: { md: "", sm: "h-[18px] px-1.5 text-2xs" },
    },
    defaultVariants: { variant: "neutral", size: "md" },
  },
);

export function Badge({ className, variant, size, ...props }: ComponentProps<"span"> & VariantProps<typeof badgeVariants>) {
  return <span data-slot="badge" className={cn(badgeVariants({ variant, size }), className)} {...props} />;
}
