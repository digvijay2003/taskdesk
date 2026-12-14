// shadcn's Select on Taskdesk's tokens: Radix's listbox (keys, typeahead, focus, collision handling, portal) with the
// app's look (its keys never bubble to the page or a dialog around it: React passes events up through portals): a 32 px trigger with the value and a chevron, a card below it with a check on the picked row.
import type { ComponentProps } from "react";
import { Select as SelectPrimitive } from "radix-ui";
import { cn } from "../../lib/utils.ts";
import { I } from "../../icons.tsx";

const Chevron = ({ up = false }: { up?: boolean }) => <span className={cn("grid place-items-center", up && "rotate-180")}><I.chevronDown /></span>;

export function Select(props: ComponentProps<typeof SelectPrimitive.Root>) {
  return <SelectPrimitive.Root data-slot="select" {...props} />;
}

export function SelectValue(props: ComponentProps<typeof SelectPrimitive.Value>) {
  return <SelectPrimitive.Value data-slot="select-value" {...props} />;
}

export function SelectTrigger({ className, children, ...props }: ComponentProps<typeof SelectPrimitive.Trigger>) {
  return (
    <SelectPrimitive.Trigger data-slot="select-trigger" className={cn("inline-flex h-control-sm min-w-0 max-w-full items-center gap-2 rounded-sm border border-input bg-surface pr-2.5 pl-3 text-13 text-foreground shadow-xs outline-none transition-[background-color,box-shadow] hover:enabled:bg-surface-hover focus-visible:border-ink-faint focus-visible:shadow-[0_0_0_3px_color-mix(in_srgb,var(--ink-faint)_22%,transparent)] data-[state=open]:border-ink-faint data-[state=open]:shadow-[0_0_0_3px_color-mix(in_srgb,var(--ink-faint)_22%,transparent)] disabled:cursor-default disabled:opacity-50 aria-invalid:border-destructive data-placeholder:text-ink-faint [&>svg]:shrink-0 [&>svg]:text-ink-faint", className)} {...props}>
      {children}
      <SelectPrimitive.Icon className="grid shrink-0 place-items-center text-ink-faint">
        <I.chevronDown />
      </SelectPrimitive.Icon>
    </SelectPrimitive.Trigger>
  );
}

export function SelectContent({ className, children, position = "popper", collisionPadding = 8, onKeyDown, ...props }: ComponentProps<typeof SelectPrimitive.Content>) {
  return (
    <SelectPrimitive.Portal>
      <SelectPrimitive.Content data-slot="select-content" position={position} sideOffset={4} collisionPadding={collisionPadding} onKeyDown={(e) => { onKeyDown?.(e); e.stopPropagation(); }} className={cn("relative z-menu max-h-(--radix-select-content-available-height) min-w-[max(var(--radix-select-trigger-width),180px)] max-w-[min(360px,calc(100vw-16px))] overflow-hidden rounded-sm border border-line-soft bg-popover text-popover-foreground shadow-md data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95 data-[state=closed]:animate-out data-[state=closed]:fade-out-0", className)} {...props}>
        <SelectPrimitive.ScrollUpButton className="flex h-6 items-center justify-center text-ink-faint">
          <Chevron up />
        </SelectPrimitive.ScrollUpButton>
        <SelectPrimitive.Viewport className="max-h-[300px] p-1">{children}</SelectPrimitive.Viewport>
        <SelectPrimitive.ScrollDownButton className="flex h-6 items-center justify-center text-ink-faint">
          <Chevron />
        </SelectPrimitive.ScrollDownButton>
      </SelectPrimitive.Content>
    </SelectPrimitive.Portal>
  );
}

export function SelectItem({ className, children, icon, ...props }: ComponentProps<typeof SelectPrimitive.Item> & { icon?: React.ReactNode | false }) {
  return (
    <SelectPrimitive.Item data-slot="select-item" className={cn("relative flex cursor-pointer items-center gap-1.5 rounded-sm py-1.5 pr-2.5 pl-1.5 text-13 whitespace-nowrap text-foreground outline-none select-none data-highlighted:bg-accent data-disabled:cursor-default data-disabled:text-ink-faint", className)} {...props}>
      <span className="grid w-4 shrink-0 place-items-center">
        <SelectPrimitive.ItemIndicator>
          <I.check />
        </SelectPrimitive.ItemIndicator>
      </span>
      {icon !== false && icon !== undefined && <span className="select-ico grid w-[18px] shrink-0 place-items-center text-ink-muted">{icon}</span>}
      <SelectPrimitive.ItemText>{children}</SelectPrimitive.ItemText>
    </SelectPrimitive.Item>
  );
}

export function SelectGroup(props: ComponentProps<typeof SelectPrimitive.Group>) {
  return <SelectPrimitive.Group data-slot="select-group" {...props} />;
}

export function SelectLabel({ className, ...props }: ComponentProps<typeof SelectPrimitive.Label>) {
  return <SelectPrimitive.Label data-slot="select-label" className={cn("px-2.5 pt-2 pb-1 text-xs text-ink-muted", className)} {...props} />;
}

export function SelectSeparator({ className, ...props }: ComponentProps<typeof SelectPrimitive.Separator>) {
  return <SelectPrimitive.Separator data-slot="select-separator" className={cn("-mx-1 my-1 h-px bg-border", className)} {...props} />;
}
