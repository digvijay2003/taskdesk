// shadcn's Button (ui.shadcn.com/docs/components/button) on Taskdesk's tokens. Variants: default (the primary action),
// outline, secondary, ghost, destructive (solid red), destructive-ghost (red text, the app's "danger"), link; sizes
// sm 32 px, default 36 px, lg 40 px and the icon squares. Pages use it through <Button>/<IconButton> of web/ui.tsx.
import type { ComponentProps } from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { Slot } from "radix-ui";
import { cn } from "../../lib/utils.ts";

export const buttonVariants = cva(
  "inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-sm text-sm font-medium transition-[color,background-color,box-shadow] outline-none focus-visible:focus-ring disabled:pointer-events-none disabled:opacity-40 aria-invalid:border-destructive [&_svg]:pointer-events-none [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground shadow-xs hover:bg-primary/90 [&_kbd]:border-primary-foreground/30 [&_kbd]:bg-transparent [&_kbd]:text-inherit [&_kbd]:opacity-85",
        outline: "border border-input bg-background text-foreground shadow-xs hover:bg-accent hover:text-accent-foreground",
        secondary: "bg-secondary text-secondary-foreground hover:bg-surface-strong",
        ghost: "text-foreground hover:bg-accent hover:text-accent-foreground",
        destructive: "bg-destructive text-primary-foreground shadow-xs hover:bg-destructive/90",
        "destructive-ghost": "border border-input bg-transparent text-destructive hover:bg-destructive-soft",
        link: "text-foreground underline-offset-4 hover:underline",
      },
      size: {
        default: "h-control px-3",
        sm: "h-control-sm px-3 text-13",
        lg: "h-10 px-4",
        icon: "size-[30px] rounded-sm text-ink-muted",
        "icon-sm": "size-[22px] rounded-sm text-ink-muted [&_svg]:size-[15px]",
        "icon-xs": "size-5 rounded-sm text-ink-muted",
      },
    },
    compoundVariants: [
      // Icon buttons are quiet until hovered or pressed (aria-pressed), like the app's toolbars.
      { variant: "ghost", size: ["icon", "icon-sm", "icon-xs"], className: "hover:text-foreground aria-pressed:bg-accent aria-pressed:text-foreground disabled:text-ink-disabled" },
    ],
    defaultVariants: { variant: "default", size: "default" },
  },
);

export function Button({ className, variant, size, asChild = false, ...props }: ComponentProps<"button"> & VariantProps<typeof buttonVariants> & { asChild?: boolean }) {
  const Comp = asChild ? Slot.Root : "button";
  return <Comp data-slot="button" className={cn(buttonVariants({ variant, size, className }))} {...props} />;
}
