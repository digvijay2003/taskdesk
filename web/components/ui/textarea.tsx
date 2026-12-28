// shadcn's Textarea on Dreamshift's tokens. `bare` for the reply box and other fields that draw no box of their own.
import type { ComponentProps } from "react";
import { cn } from "../../lib/utils.ts";
import { bareInputClass } from "./input.tsx";

export function Textarea({ className, bare = false, ...props }: ComponentProps<"textarea"> & { bare?: boolean }) {
  return <textarea data-slot="textarea" className={cn(bare ? cn(bareInputClass, "resize-none") : "min-h-16 w-full min-w-0 rounded-sm border border-input bg-surface px-2.5 py-2 text-13 text-foreground shadow-xs outline-none transition-[border-color,box-shadow] placeholder:text-ink-faint focus-visible:border-ink-faint focus-visible:shadow-[0_0_0_3px_color-mix(in_srgb,var(--ink-faint)_22%,transparent)] disabled:cursor-default disabled:opacity-50 aria-invalid:border-destructive", className)} {...props} />;
}
