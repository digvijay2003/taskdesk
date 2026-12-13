// shadcn's Collapsible: a part that opens and closes (instead of <details>): a button with aria-expanded and its panel.
import type { ComponentProps } from "react";
import { Collapsible as CollapsiblePrimitive } from "radix-ui";

export const Collapsible = (props: ComponentProps<typeof CollapsiblePrimitive.Root>) => <CollapsiblePrimitive.Root data-slot="collapsible" {...props} />;
export const CollapsibleTrigger = (props: ComponentProps<typeof CollapsiblePrimitive.Trigger>) => <CollapsiblePrimitive.Trigger data-slot="collapsible-trigger" {...props} />;
export const CollapsibleContent = (props: ComponentProps<typeof CollapsiblePrimitive.Content>) => <CollapsiblePrimitive.Content data-slot="collapsible-content" {...props} />;
