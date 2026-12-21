import { X } from "lucide-react";
import { useEffect, useState } from "react";
import type { StudioSettings } from "../domain/model";
import "./DailyPopup.css";

import { useOverlayFocus } from "./useOverlayFocus";

const shownWithoutStorage = new Set<string>();
type Popup = StudioSettings["dailyPopup"];

function popupDayKey(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function popupStorageKey(
  studioId: string,
  viewerId: string,
  date = new Date(),
) {
  return `studio-daily-popup:${studioId}:${viewerId}:${popupDayKey(date)}`;
}

function safeBackgroundImage(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.href : undefined;
  } catch {
    return undefined;
  }
}

export function DailyPopupCard({
  popup,
  preview = false,
}: {
  popup: Popup;
  preview?: boolean;
}) {
  const image = safeBackgroundImage(popup.backgroundImageUrl);
  const overlay =
    popup.textTone === "dark" ? "rgba(255,255,255,.62)" : "rgba(0,0,0,.38)";
  return (
    <div
      className={`daily-popup-card daily-popup-${popup.style} daily-popup-${popup.alignment} daily-popup-${popup.textTone}`}
      style={{
        backgroundColor: /^#[0-9a-f]{6}$/i.test(popup.backgroundColor)
          ? popup.backgroundColor
          : "#173F35",
        backgroundImage: image
          ? `linear-gradient(${overlay}, ${overlay}), url("${image}")`
          : undefined,
      }}
    >
      {preview && <small className="daily-popup-kicker">Preview</small>}
      <h2>{popup.heading.trim() || "Your heading"}</h2>
      <p>{popup.body.trim() || "Your message will appear here."}</p>
    </div>
  );
}

export function DailyPopup({
  popup,
  studioId,
  viewerId,
}: {
  popup: Popup;
  studioId: string;
  viewerId: string;
}) {
  const key = popupStorageKey(studioId, viewerId);
  const [visibleKey, setVisibleKey] = useState<string>();
  const enabled = Boolean(
    popup.enabled && popup.heading.trim() && popup.body.trim(),
  );
  useEffect(() => {
    if (!enabled) {
      setVisibleKey(undefined);
      return;
    }
    if (shownWithoutStorage.has(key)) return;
    try {
      if (localStorage.getItem(key)) return;
      localStorage.setItem(key, "shown");
    } catch {
      // Keep the same per-viewer limit for this tab when storage is blocked.
      shownWithoutStorage.add(key);
    }
    setVisibleKey(key);
  }, [enabled, key]);
  return enabled && visibleKey === key ? (
    <Announcement popup={popup} dismiss={() => setVisibleKey(undefined)} />
  ) : null;
}

function Announcement({
  popup,
  dismiss,
}: {
  popup: Popup;
  dismiss: () => void;
}) {
  const ref = useOverlayFocus(dismiss, "portal-main-content");
  return (
    <div
      className="daily-popup-backdrop"
      onMouseDown={(event) => event.target === event.currentTarget && dismiss()}
    >
      <section
        ref={ref}
        tabIndex={-1}
        className="daily-popup-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={popup.heading}
      >
        <div className="daily-popup-actions">
          <button
            type="button"
            className="daily-popup-close"
            aria-label="Close announcement"
            onClick={dismiss}
          >
            <X />
          </button>
        </div>
        <DailyPopupCard popup={popup} />
      </section>
    </div>
  );
}
