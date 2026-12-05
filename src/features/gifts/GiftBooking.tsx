import { useEffect, useRef, useState } from "react";
import {
  PublicBooking,
  type PersonalGiftBooking,
} from "../booking/PublicBooking";
import { giftPublicRequest } from "./giftApi";
import "./gifts.css";

function readBookingLink() {
  const value = new URLSearchParams(window.location.hash.slice(1)).get("book");
  return value && /^[A-Za-z0-9_-]{43}$/.test(value) ? value : undefined;
}

function sessionSecret() {
  return btoa(
    String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))),
  )
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}

export default function GiftBooking() {
  const [link] = useState(readBookingLink);
  const [gift, setGift] = useState<PersonalGiftBooking>();
  const [busy, setBusy] = useState(!link);
  const [error, setError] = useState("");
  const secret = useRef<string | undefined>(undefined);
  const opening = useRef(false);

  useEffect(() => {
    document.title = "Book your gifted lesson · Coach’D";
    if (window.location.hash)
      window.history.replaceState(null, "", window.location.pathname);
    if (link) return;
    const controller = new AbortController();
    void giftPublicRequest<PersonalGiftBooking>(
      "booking_session",
      {},
      controller.signal,
    )
      .then(setGift)
      .catch(() => {
        if (!controller.signal.aborted)
          setError("Ask your coach for a fresh personal booking link.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setBusy(false);
      });
    return () => controller.abort();
  }, [link]);

  async function open() {
    if (!link || opening.current) return;
    opening.current = true;
    setBusy(true);
    setError("");
    try {
      secret.current ??= sessionSecret();
      setGift(
        await giftPublicRequest<PersonalGiftBooking>("open_booking", {
          secret: link,
          session: secret.current,
        }),
      );
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "This link could not be opened. Try again.",
      );
    } finally {
      opening.current = false;
      setBusy(false);
    }
  }

  if (gift) return <PublicBooking personalGift={gift} />;
  return (
    <main className="gift-booking-intro">
      <h1>Book your gifted acting lesson</h1>
      <p>
        Choose a time that works for you. Your gifted lesson is already covered.
      </p>
      {link && (
        <button
          className="booking-primary"
          disabled={busy}
          onClick={() => void open()}
        >
          {busy ? "Opening your gift…" : "Choose a time"}
        </button>
      )}
      {!link && busy && <p role="status">Opening your gift…</p>}
      {error && <p role="alert">{error}</p>}
    </main>
  );
}
