import { useLayoutEffect, useRef } from "react";

const overlayStack: Array<{ token: symbol; element: HTMLElement | null }> = [];
let originalOverflow = "";

/** Shared keyboard behavior for dialogs and side sheets, including nested overlays. */
export function useOverlayFocus(onClose: () => void, fallbackId?: string) {
  const ref = useRef<HTMLElement>(null);
  // Capture before React commits child autofocus; the passive effect is too late
  // to identify the opener once a field inside the overlay already has focus.
  const returnFocus = useRef<HTMLElement | null>(
    typeof document === "undefined"
      ? null
      : (document.activeElement as HTMLElement | null),
  );
  const initialFocus = useRef<HTMLElement | null>(null);
  const closeRef = useRef(onClose);
  useLayoutEffect(() => {
    closeRef.current = onClose;
  }, [onClose]);
  // Install the trap with the DOM commit: a visible overlay must already own
  // keyboard input. Cleanup also runs before the route restores its opener.
  useLayoutEffect(() => {
    // A replacing overlay may restore focus during commit. Prefer that connected
    // outside control; use the render-time opener when child autofocus owns focus.
    const active = document.activeElement as HTMLElement | null;
    const previous =
      active && active !== document.body && !ref.current?.contains(active)
        ? active
        : returnFocus.current;
    const token = Symbol("overlay");
    if (!overlayStack.length) originalOverflow = document.body.style.overflow;
    overlayStack.push({ token, element: ref.current });
    document.body.style.overflow = "hidden";
    const controls = () =>
      [
        ...(ref.current?.querySelectorAll<HTMLElement>(
          'button:not(:disabled),[href],input:not(:disabled),select:not(:disabled),textarea:not(:disabled),summary:not([tabindex="-1"]),[tabindex]:not([tabindex="-1"]):not(:disabled)',
        ) ?? []),
      ]
        .filter((element) => {
          // Roving listbox options are programmatically focusable buttons, but
          // do not participate in Tab order and cannot define the trap's end.
          const tabIndex = element.getAttribute("tabindex");
          if (tabIndex !== null && Number(tabIndex) < 0) return false;
          // Native summaries participate in Tab order; controls inside a closed
          // disclosure do not, even though their computed display stays visible.
          for (
            let parent = element.parentElement;
            parent;
            parent = parent.parentElement
          ) {
            if (
              parent.tagName === "DETAILS" &&
              !parent.hasAttribute("open") &&
              !parent.querySelector(":scope > summary")?.contains(element)
            )
              return false;
          }
          return (
            !element.closest('[hidden],[inert],[aria-hidden="true"]') &&
            getComputedStyle(element).display !== "none" &&
            getComputedStyle(element).visibility !== "hidden"
          );
        })
        .sort((a, b) =>
          a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING
            ? -1
            : 1,
        );
    if (!ref.current?.querySelector('[role="dialog"]')) {
      if (ref.current?.contains(document.activeElement))
        initialFocus.current = document.activeElement as HTMLElement;
      else
        (initialFocus.current && ref.current?.contains(initialFocus.current)
          ? initialFocus.current
          : (controls()[0] ?? ref.current)
        )?.focus();
    }
    const keydown = (event: KeyboardEvent) => {
      const top = overlayStack
        .filter(
          (entry) =>
            !overlayStack.some(
              (other) =>
                other !== entry &&
                other.element &&
                entry.element?.contains(other.element),
            ),
        )
        .at(-1);
      if (top?.token !== token) return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        closeRef.current();
      }
      if (event.key !== "Tab") return;
      const items = controls(),
        first = items[0],
        last = items.at(-1);
      if (!first) {
        event.preventDefault();
        ref.current?.focus();
        return;
      }
      if (
        !ref.current?.contains(document.activeElement) ||
        (!event.shiftKey && document.activeElement === last) ||
        (event.shiftKey && document.activeElement === first)
      ) {
        event.preventDefault();
        (event.shiftKey ? last : first)?.focus();
      }
    };
    document.addEventListener("keydown", keydown, true);
    return () => {
      document.removeEventListener("keydown", keydown, true);
      overlayStack.splice(
        overlayStack.findIndex((entry) => entry.token === token),
        1,
      );
      if (!overlayStack.length) document.body.style.overflow = originalOverflow;
      if (previous?.isConnected && previous !== document.body) previous.focus();
      else if (fallbackId && !overlayStack.length)
        document.getElementById(fallbackId)?.focus({ preventScroll: true });
    };
  }, [fallbackId]);
  return ref;
}
