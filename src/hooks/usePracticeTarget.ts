import { useEffect } from "react";
import { useLocation } from "react-router-dom";

export function usePracticeTargetId() {
  const { hash, search } = useLocation();
  return (
    new URLSearchParams(search).get("practice") ??
    (hash.startsWith("#practice-") ? hash.slice("#practice-".length) : "")
  );
}

export function usePracticeFocus(target: string, ready: boolean) {
  useEffect(() => {
    if (!ready || !target) return;
    document.getElementById(`practice-${target}`)?.focus();
  }, [ready, target]);
}
