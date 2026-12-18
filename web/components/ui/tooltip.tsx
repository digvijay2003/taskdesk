// shadcn's Tooltip on Dreamshift's tokens: dark pill, small text, after a short delay, on hover and keyboard focus.
// Most of the app names its tooltip with `data-tip` (web/tooltip.ts draws those with the same look); a part that
// needs rich content uses this one.
import type { ComponentProps } from "react";
import { Tooltip as TooltipPrimitive } from "radix-ui";
import { cn } from "../../lib/utils.ts";

export const tooltipClass = "z-tooltip w-fit max-w-[320px] rounded-xs bg-primary px-2 py-1 text-xs text-primary-foreground text-balance shadow-md data-[state=delayed-open]:animate-in data-[state=delayed-open]:fade-in-0 data-[state=closed]:animate-out data-[state=closed]:fade-out-0";

export const TooltipProvider = ({ delayDuration = 400, ...props }: ComponentProps<typeof TooltipPrimitive.Provider>) => <TooltipPrimitive.Provider data-slot="tooltip-provider" delayDuration={delayDuration} {...props} />;
export const Tooltip = (props: ComponentProps<typeof TooltipPrimitive.Root>) => <TooltipPrimitive.Root data-slot="tooltip" {...props} />;
export const TooltipTrigger = (props: ComponentProps<typeof TooltipPrimitive.Trigger>) => <TooltipPrimitive.Trigger data-slot="tooltip-trigger" {...props} />;
export function TooltipContent({ className, sideOffset = 6, ...props }: ComponentProps<typeof TooltipPrimitive.Content>) {
  return (
    <TooltipPrimitive.Portal>
      <TooltipPrimitive.Content data-slot="tooltip-content" sideOffset={sideOffset} className={cn(tooltipClass, className)} {...props} />
    </TooltipPrimitive.Portal>
  );
}
