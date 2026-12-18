// shadcn's Input on Dreamshift's tokens: a 32 px field with a soft ring on focus. `bare` for the borderless fields
// (search boxes, the palette, inline titles) that keep only the text.
import type { ComponentProps } from "react";
import { cn } from "../../lib/utils.ts";

export const inputClass = "h-control-sm w-full min-w-0 rounded-sm border border-input bg-surface px-2.5 text-13 text-foreground shadow-xs outline-none transition-[border-color,box-shadow] placeholder:text-ink-faint focus-visible:border-ink-faint focus-visible:shadow-[0_0_0_3px_color-mix(in_srgb,var(--ink-faint)_22%,transparent)] disabled:cursor-default disabled:opacity-50 aria-invalid:border-destructive file:border-0 file:bg-transparent file:text-13 file:font-medium";
export const bareInputClass = "w-full min-w-0 border-0 bg-transparent p-0 text-inherit outline-none placeholder:text-ink-faint focus-visible:outline-none";

export function Input({ className, type = "text", bare = false, ...props }: ComponentProps<"input"> & { bare?: boolean }) {
  return <input type={type} data-slot="input" className={cn(bare ? bareInputClass : inputClass, className)} {...props} />;
}
