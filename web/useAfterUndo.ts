// A page that holds its own copy of some data reloads it after an undo step of that data ran (undo.ts onUndone), so
// Z from anywhere never leaves it showing the state before. One hook for every such page.

import { useEffect, useRef } from "react";
import { onUndone, type UndoArea } from "./undo.ts";

export function useAfterUndo(area: UndoArea, load: () => unknown): void {
  const latest = useRef(load);
  latest.current = load;
  useEffect(() => onUndone(area, () => void latest.current()), [area]);
}
