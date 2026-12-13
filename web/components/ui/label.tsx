// shadcn's Label: the name of a field, linked by htmlFor (a click on it focuses or toggles that one control only).
import type { ComponentProps } from "react";
import { Label as LabelPrimitive } from "radix-ui";
import { cn } from "../../lib/utils.ts";

export function Label({ className, ...props }: ComponentProps<typeof LabelPrimitive.Root>) {
  return <LabelPrimitive.Root data-slot="label" className={cn("flex items-center gap-2 text-13 font-medium select-none peer-disabled:opacity-50", className)} {...props} />;
}
