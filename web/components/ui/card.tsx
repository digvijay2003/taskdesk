// shadcn's Card on Dreamshift's tokens: a surface with a 1 px line and a soft shadow; header, title, description,
// content and footer as in shadcn. The app's <Card> (web/ui/parts.tsx) adds the clickable and selected states.
import type { ComponentProps } from "react";
import { cn } from "../../lib/utils.ts";

export const cardClass = "flex flex-col gap-3 rounded-md bg-card p-4 text-card-foreground shadow-card";
export const Card = ({ className, ...props }: ComponentProps<"div">) => <div data-slot="card" className={cn(cardClass, className)} {...props} />;
export const CardHeader = ({ className, ...props }: ComponentProps<"div">) => <div data-slot="card-header" className={cn("flex flex-col gap-1", className)} {...props} />;
export const CardTitle = ({ className, ...props }: ComponentProps<"div">) => <div data-slot="card-title" className={cn("text-sm font-semibold", className)} {...props} />;
export const CardDescription = ({ className, ...props }: ComponentProps<"div">) => <div data-slot="card-description" className={cn("text-13 text-ink-muted", className)} {...props} />;
export const CardContent = ({ className, ...props }: ComponentProps<"div">) => <div data-slot="card-content" className={cn("", className)} {...props} />;
export const CardFooter = ({ className, ...props }: ComponentProps<"div">) => <div data-slot="card-footer" className={cn("flex items-center gap-2", className)} {...props} />;
