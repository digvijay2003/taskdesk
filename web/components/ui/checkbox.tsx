// shadcn's Checkbox on Dreamshift's tokens: 16 px, the primary color when checked, a dash when indeterminate.
import type { ComponentProps } from "react";
import { Checkbox as CheckboxPrimitive } from "radix-ui";
import { cn } from "../../lib/utils.ts";
import { I } from "../../icons.tsx";

export function Checkbox({ className, ...props }: ComponentProps<typeof CheckboxPrimitive.Root>) {
  return (
    <CheckboxPrimitive.Root data-slot="checkbox" className={cn("peer grid size-4 shrink-0 place-items-center rounded-2xs border border-line-soft bg-surface p-0 shadow-xs outline-none transition-shadow focus-visible:focus-ring disabled:cursor-default disabled:opacity-50 aria-invalid:border-destructive data-[state=checked]:border-primary data-[state=checked]:bg-primary data-[state=checked]:text-primary-foreground data-[state=indeterminate]:border-primary data-[state=indeterminate]:bg-primary data-[state=indeterminate]:text-primary-foreground", className)} {...props}>
      <CheckboxPrimitive.Indicator data-slot="checkbox-indicator" className="grid place-items-center text-current [&_svg]:size-3 [&_svg]:stroke-[3]">
        {props.checked === "indeterminate" ? (
          <span className="h-0.5 w-2 rounded-full bg-current" />
        ) : (
          <I.check />
        )}
      </CheckboxPrimitive.Indicator>
    </CheckboxPrimitive.Root>
  );
}
