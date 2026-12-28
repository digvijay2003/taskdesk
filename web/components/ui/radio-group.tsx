// shadcn's RadioGroup on Dreamshift's tokens: one pick of a list (arrow keys move and pick), 16 px circles.
import type { ComponentProps } from "react";
import { RadioGroup as RadioPrimitive } from "radix-ui";
import { cn } from "../../lib/utils.ts";

export function RadioGroup({ className, ...props }: ComponentProps<typeof RadioPrimitive.Root>) {
  return <RadioPrimitive.Root data-slot="radio-group" className={cn("grid gap-2", className)} {...props} />;
}

export function RadioGroupItem({ className, ...props }: ComponentProps<typeof RadioPrimitive.Item>) {
  return (
    <RadioPrimitive.Item data-slot="radio-group-item" className={cn("peer grid size-4 shrink-0 place-items-center rounded-full border border-line-soft bg-surface p-0 shadow-xs outline-none focus-visible:focus-ring disabled:cursor-default disabled:opacity-50 data-[state=checked]:border-primary", className)} {...props}>
      <RadioPrimitive.Indicator data-slot="radio-group-indicator" className="size-2 rounded-full bg-primary" />
    </RadioPrimitive.Item>
  );
}
