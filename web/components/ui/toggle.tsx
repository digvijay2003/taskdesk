// shadcn's Toggle on Dreamshift's tokens: a two-state button (aria-pressed). The app's round Chip (web/ui/parts.tsx)
// is this part in the "chip" variant. The picked look comes only from data-state=on / aria-pressed, and hover never
// paints an "on" face, so an off toggle can never look on.
import type { ComponentProps } from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { Toggle as TogglePrimitive } from "radix-ui";
import { cn } from "../../lib/utils.ts";

export const toggleVariants = cva(
  "inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap font-medium outline-none transition-[color,background-color,box-shadow] focus-visible:focus-ring disabled:pointer-events-none disabled:opacity-45 [&_svg]:pointer-events-none [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default: "rounded-sm text-ink-muted hover:bg-accent hover:text-foreground data-[state=on]:bg-accent data-[state=on]:text-foreground",
        outline: "rounded-sm border border-input bg-transparent shadow-xs hover:bg-accent data-[state=on]:bg-accent",
        // Chip: a round toggle in a row of choices (filters, groups, owners). Off: outline; on: ink.
        chip: "max-w-60 rounded-full border border-line bg-surface text-xs text-ink-muted [&>span]:truncate [&>svg]:size-3 [&:not([data-state=on]):not([aria-pressed=true]):not([aria-selected=true]):not([aria-checked=true])]:hover:bg-sidebar-hover [&:not([data-state=on]):not([aria-pressed=true]):not([aria-selected=true]):not([aria-checked=true])]:hover:text-foreground data-[state=on]:border-ink data-[state=on]:bg-ink data-[state=on]:text-surface aria-pressed:border-ink aria-pressed:bg-ink aria-pressed:text-surface aria-selected:border-ink aria-selected:bg-ink aria-selected:text-surface aria-checked:border-ink aria-checked:bg-ink aria-checked:text-surface",
      },
      size: {
        default: "h-9 min-w-9 px-2",
        sm: "h-8 min-w-8 px-1.5",
        "chip-md": "h-[26px] px-2.5",
        "chip-sm": "h-[22px] px-2 gap-[5px]",
        "chip-square": "size-[26px] p-0",
        "chip-square-sm": "size-[22px] p-0",
      },
    },
    defaultVariants: { variant: "default", size: "default" },
  },
);

export function Toggle({ className, variant, size, ...props }: ComponentProps<typeof TogglePrimitive.Root> & VariantProps<typeof toggleVariants>) {
  return <TogglePrimitive.Root data-slot="toggle" className={cn(toggleVariants({ variant, size, className }))} {...props} />;
}
