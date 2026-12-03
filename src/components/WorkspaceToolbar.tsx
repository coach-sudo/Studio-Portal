import { Search } from "lucide-react";
import type { ReactNode } from "react";
import "./WorkspaceToolbar.css";

export function WorkspaceToolbar({
  studioName,
  context,
  searchLabel,
  onSearch,
  children,
}: {
  studioName: string;
  context?: ReactNode;
  searchLabel: string;
  onSearch: () => void;
  children?: ReactNode;
}) {
  return (
    <div
      className="workspace-toolbar"
      role="group"
      aria-label="Workspace tools"
    >
      <span className="workspace-toolbar-brand">{studioName}</span>
      <button
        className="workspace-toolbar-search"
        type="button"
        aria-label={searchLabel}
        onClick={(event) => {
          event.currentTarget.focus();
          onSearch();
        }}
      >
        <Search size={18} aria-hidden="true" />
        <span>Search</span>
        <kbd aria-hidden="true">Ctrl K</kbd>
      </button>
      {context && <div className="workspace-toolbar-context">{context}</div>}
      <div className="workspace-toolbar-actions">{children}</div>
    </div>
  );
}
