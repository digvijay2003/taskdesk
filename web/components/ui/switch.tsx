// shadcn's Switch on Dreamshift's tokens: 36 × 20 px, the primary color when on. A <label> around it with its text
// toggles it too (it is a <button role="switch">).
import type { ComponentProps } from "react";
import { Switch as SwitchPrimitive } from "radix-ui";
import { cn } from "../../lib/utils.ts";

export function Switch({ className, ...props }: ComponentProps<typeof SwitchPrimitive.Root>) {
  return (
    <SwitchPrimitive.Root data-slot="switch" className={cn("peer inline-flex h-5 w-9 shrink-0 items-center rounded-full border-2 border-transparent p-0 outline-none transition-[background-color,box-shadow] focus-visible:focus-ring disabled:cursor-default disabled:opacity-50 data-[state=checked]:bg-primary data-[state=unchecked]:bg-line-soft", className)} {...props}>
      <SwitchPrimitive.Thumb data-slot="switch-thumb" className="pointer-events-none block size-4 rounded-full bg-white shadow-[0_1px_2px_rgb(0_0_0/0.25)] ring-0 transition-transform data-[state=checked]:translate-x-4 data-[state=checked]:bg-primary-foreground data-[state=unchecked]:translate-x-0" />
    </SwitchPrimitive.Root>
  );
}
