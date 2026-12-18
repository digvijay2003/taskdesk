// shadcn's ToggleGroup on Dreamshift's tokens: one pick out of a few (role radio per item, arrow keys move between
// them). The app's Segmented (web/ui/parts.tsx) is this part in the "segmented" look.
import type { ComponentProps } from "react";
import { ToggleGroup as ToggleGroupPrimitive } from "radix-ui";
import { cn } from "../../lib/utils.ts";

export const segmentedList = "flex gap-0.5 rounded-sm bg-surface-hover p-[3px]";
export const segmentedItem =
  "inline-flex h-[26px] min-w-0 flex-auto items-center justify-center gap-[5px] overflow-hidden whitespace-nowrap rounded-xs px-1.5 text-xs font-medium text-ink-muted outline-none transition-[color,background-color,box-shadow] hover:text-foreground focus-visible:focus-ring disabled:pointer-events-none disabled:opacity-45 [&>svg]:size-3.5 [&>svg]:shrink-0 data-[state=on]:bg-surface data-[state=on]:text-foreground data-[state=on]:shadow-[0_0_0_1px_var(--line),0_1px_2px_rgb(0_0_0/0.05)] data-[state=active]:bg-surface data-[state=active]:text-foreground data-[state=active]:shadow-[0_0_0_1px_var(--line),0_1px_2px_rgb(0_0_0/0.05)]";

export function ToggleGroup({ className, ...props }: ComponentProps<typeof ToggleGroupPrimitive.Root>) {
  return <ToggleGroupPrimitive.Root data-slot="toggle-group" className={cn(segmentedList, className)} {...props} />;
}

export function ToggleGroupItem({ className, ...props }: ComponentProps<typeof ToggleGroupPrimitive.Item>) {
  return <ToggleGroupPrimitive.Item data-slot="toggle-group-item" className={cn(segmentedItem, className)} {...props} />;
}
