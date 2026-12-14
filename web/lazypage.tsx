// Pages that only show when the person opens them (Settings sections, the live browser, the welcome tour, Hire a Bot)
// load with their first opening instead of with the app: the start bundle was over 3 MB. Each keeps its own Suspense,
// so a call site stays a plain <Page .../>. An update that removed an older chunk reloads the page (main.tsx).
import { Suspense, lazy, type ComponentType, type JSX, type ReactNode } from "react";
import { Skeleton, SkeletonRows } from "./components/ui/skeleton.tsx";
import { t } from "./i18n.ts";

/** Shimmering page skeleton shown while a lazy-loaded page chunk downloads (docs/ui.md, "Loading and motion"). */
export function PageSkeleton({ label }: { label?: string } = {}) {
  const text = label ?? t("Loading…");
  return (
    <div className="lazy-page" role="status" aria-busy="true" aria-label={text}>
      <Skeleton className="lazy-page-title" />
      <div className="mgroup">
        <SkeletonRows rows={3} label={text} className="set-skel" />
      </div>
      <div className="mgroup">
        <SkeletonRows rows={2} label={text} className="set-skel" />
      </div>
    </div>
  );
}

export type LazyPage<P extends object> = ((props: P) => JSX.Element) & { preload: () => void };

export function lazyPage<P extends object>(load: () => Promise<ComponentType<P>>, fallback?: ReactNode): LazyPage<P> {
  let pending: Promise<{ default: ComponentType<P> }> | null = null;
  const loadOnce = () => (pending ??= load().then((c) => ({ default: c })));
  const Page = lazy(loadOnce);
  const Lazy = ((props: P) => (
    <Suspense fallback={fallback ?? <PageSkeleton />}>
      <Page {...(props as P & JSX.IntrinsicAttributes)} />
    </Suspense>
  )) as LazyPage<P>;
  Lazy.preload = () => {
    void loadOnce().catch(() => {
      pending = null;
    });
  };
  return Lazy;
}
