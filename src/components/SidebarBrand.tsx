import { PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { useState } from "react";

function StudioMark({ logo }: { logo?: string }) {
  const [failed, setFailed] = useState(false);
  return logo && !failed ? (
    <img src={logo} alt="" onError={() => setFailed(true)} />
  ) : (
    <span className="shell-mark" aria-hidden="true">
      C’D
    </span>
  );
}

export function SidebarBrand({
  name,
  logo,
  collapsed,
  onCollapse,
}: {
  name: string;
  logo?: string;
  collapsed: boolean;
  onCollapse: (collapsed: boolean) => void;
}) {
  return (
    <div className="shell-brand">
      <StudioMark key={logo} logo={logo} />
      <div className="wordmark">{name}</div>
      <button
        type="button"
        className="sidebar-collapse"
        aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
        onClick={() => onCollapse(!collapsed)}
      >
        {collapsed ? <PanelLeftOpen /> : <PanelLeftClose />}
      </button>
    </div>
  );
}
