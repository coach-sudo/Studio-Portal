import { ArrowLeft } from "lucide-react";
import { useLocation } from "react-router-dom";
import { safeReturnPath } from "../app/recordLinks";
import { useWorkspaceNavigation } from "../hooks/useWorkspaceLocation";

export function WorkspaceReturn({
  from,
  label,
}: {
  from: RegExp;
  label: string;
}) {
  const location = useLocation();
  const workspace = useWorkspaceNavigation(location.pathname);
  const path = safeReturnPath(location.state?.returnTo, "");
  if (!from.test(path)) return null;

  return (
    <button
      type="button"
      className="button-link workspace-return"
      onClick={workspace.back}
    >
      <ArrowLeft size={16} aria-hidden="true" />
      {label}
    </button>
  );
}
