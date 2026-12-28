import { useEffect, useState } from "react";
import { api, type AwakeStatus } from "./api.ts";
import { Skeleton } from "./components/ui/skeleton.tsx";
import { serverText, useT } from "./i18n.ts";
import { Md } from "./md.tsx";

/** Settings › Your computer › Keep awake while this computer does not allow it yet: the one-time step of this
 *  computer's system from `GET /api/awake` (the polkit rule on Linux, the pmset sudoers rule on macOS) with a Copy button,
 *  never a pointer to SETUP.md, which a desktop app install does not have (#5764). Pure text, shown under the box. */
export function awakeStepText(a: Pick<AwakeStatus, "ready" | "command">, tr: (s: string) => string): string {
  if (a.ready) return "";
  if (!a.command) return tr("This computer has no way for Dreamshift to stop sleep.");
  // A code block, not a copy line: the polkit command is longer than a copy line may be (copyline.ts).
  return `${tr("Run this once in a terminal on this computer (it asks for your password), then open this page again:")}\n\n\`\`\`sh\n${a.command}\n\`\`\``;
}

export function AwakeStep() {
  const tr = useT();
  const [state, setState] = useState<AwakeStatus | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    api.awake().then(setState, (e) => setError(serverText((e as Error).message)));
  }, []);
  if (error) return <>{error}</>;
  if (!state) return <Skeleton className="sk-val" />;
  const text = awakeStepText(state, tr);
  return text ? <Md text={text} /> : null;
}
