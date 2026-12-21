import { useOverlayFocus } from "./useOverlayFocus";
import { useEffect, useMemo, useId, useState, type ReactNode } from "react";
import { CircleCheck, TriangleAlert } from "lucide-react";

export function InlineNotice({
  children,
  tone = "neutral",
}: {
  children: ReactNode;
  tone?: "neutral" | "good" | "warn" | "danger";
}) {
  return (
    <p
      className={`inline-notice ${tone}`}
      role={tone === "danger" ? "alert" : "status"}
    >
      {tone === "danger" ? <TriangleAlert /> : <CircleCheck />}
      <span>{children}</span>
    </p>
  );
}

export function PageHeader({
  title,
  children,
  action,
}: {
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <header className="page-header">
      <div>
        <h1>{title}</h1>
        {children && <p>{children}</p>}
      </div>
      {action}
    </header>
  );
}
export function Section({
  title,
  marked,
  flush,
  aside,
  children,
}: {
  title: string;
  marked?: boolean;
  flush?: boolean;
  aside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section
      className={["section", marked && "marked", flush && "section-flush"]
        .filter(Boolean)
        .join(" ")}
    >
      <header>
        <h2>{title}</h2>
        {aside}
      </header>
      {children}
    </section>
  );
}
export function EmptyState({
  title,
  detail,
}: {
  title: string;
  detail: string;
}) {
  return (
    <div className="empty-state">
      <CircleCheck />
      <div>
        <strong>{title}</strong>
        <small>{detail}</small>
      </div>
    </div>
  );
}
export function Status({
  tone = "neutral",
  children,
}: {
  tone?: "good" | "warn" | "danger" | "neutral";
  children: ReactNode;
}) {
  return (
    <span className={`status ${tone}`}>
      {tone === "warn" && <TriangleAlert />}
      {children}
    </span>
  );
}

export function Toggle({
  checked,
  label,
  detail,
  onChange,
  disabled = false,
}: {
  checked: boolean;
  label: string;
  detail?: string;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      className={`setting-toggle toggle-button ${checked ? "on" : ""}`}
      disabled={disabled}
      onClick={() => onChange(!checked)}
    >
      <span>
        <strong>{label}</strong>
        {detail && <small>{detail}</small>}
      </span>
      <i aria-hidden="true">
        <b />
      </i>
    </button>
  );
}

export function usePagedList<T>(items: T[], initialSize = 10) {
  const [pageSize, setPageSize] = useState(initialSize);
  const [page, setPage] = useState(1);
  const pageCount = Math.max(1, Math.ceil(items.length / pageSize));
  useEffect(() => setPage((value) => Math.min(value, pageCount)), [pageCount]);
  const visible = useMemo(
    () => items.slice((page - 1) * pageSize, page * pageSize),
    [items, page, pageSize],
  );
  return {
    visible,
    page,
    setPage,
    pageSize,
    setPageSize,
    pageCount,
    total: items.length,
  };
}

export function ListControls({
  page,
  pageCount,
  pageSize,
  total,
  onPage,
  onPageSize,
  label = "items",
}: {
  page: number;
  pageCount: number;
  pageSize: number;
  total: number;
  onPage: (page: number) => void;
  onPageSize: (size: number) => void;
  label?: string;
}) {
  if (total === 0 || total <= pageSize) return null;
  return (
    <div className="list-controls" aria-label={`${label} display controls`}>
      <label>
        Show{" "}
        <select
          value={pageSize}
          onChange={(event) => {
            onPageSize(Number(event.target.value));
            onPage(1);
          }}
        >
          <option value={10}>10</option>
          <option value={25}>25</option>
          <option value={50}>50</option>
          <option value={100}>100</option>
        </select>
      </label>
      <span>
        {total
          ? `${(page - 1) * pageSize + 1}–${Math.min(page * pageSize, total)} of ${total}`
          : `0 ${label}`}
      </span>
      <div>
        <button
          type="button"
          disabled={page <= 1}
          onClick={() => onPage(page - 1)}
        >
          Previous
        </button>
        <button
          type="button"
          disabled={page >= pageCount}
          onClick={() => onPage(page + 1)}
        >
          Next
        </button>
      </div>
    </div>
  );
}
type OverlayProps = {
  returnFocusId?: string;
  title: string;
  className?: string;
  description?: string;
  children: ReactNode;
  onClose: () => void;
};

export function Dialog({
  returnFocusId,
  title,
  className = "",
  description,
  children,
  onClose,
  closeDisabled = false,
  presentation = "dialog",
}: OverlayProps & {
  presentation?: "dialog" | "drawer";
  closeDisabled?: boolean;
}) {
  const dismiss = () => {
    if (!closeDisabled) onClose();
  };
  const ref = useOverlayFocus(dismiss, returnFocusId);
  const id = useId();
  return (
    <div
      className={`dialog-backdrop ${presentation === "drawer" ? "drawer-backdrop" : ""}`}
      onMouseDown={(event) => {
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        dismiss();
      }}
    >
      <section
        ref={ref}
        className={`workflow-dialog ${presentation === "drawer" ? "workflow-drawer" : ""} ${className}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        aria-describedby={description ? `${id}-description` : undefined}
        tabIndex={-1}
      >
        <header>
          <div>
            <h2 id={`${id}-title`}>{title}</h2>
            {description && <p id={`${id}-description`}>{description}</p>}
          </div>
          <button
            type="button"
            aria-label="Close"
            disabled={closeDisabled}
            onClick={dismiss}
          >
            ×
          </button>
        </header>
        {children}
      </section>
    </div>
  );
}

export function Drawer(props: OverlayProps) {
  return <Dialog {...props} presentation="drawer" />;
}

export function PageSkeleton({
  label = "Opening your workspace…",
}: {
  label?: string;
}) {
  return (
    <div className="page-skeleton" role="status" aria-label={label}>
      <span className="visually-hidden">{label}</span>
      <div className="skeleton-heading" aria-hidden="true" />
      <div className="skeleton-subheading" aria-hidden="true" />
      <div className="skeleton-panels" aria-hidden="true">
        <div />
        <div />
        <div />
      </div>
    </div>
  );
}
