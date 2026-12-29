import { useEffect, useRef } from "react";
import { recordView } from "../data/visitors";

// Only pass canonical public paths, never search parameters or management tokens.
export function usePublicView(path?: string) {
  const last = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (last.current === path) return;
    last.current = path;
    if (path)
      void recordView(path).catch(() => {
        // Blocked storage or analytics must never interfere with the public page.
      });
  }, [path]);
}
