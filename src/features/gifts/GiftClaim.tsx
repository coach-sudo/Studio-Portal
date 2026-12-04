import "../../styles/public.css";
import "./gifts.css";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { formatMoney } from "../../domain/finance";
import { supabase } from "../../lib/supabase";
import { GiftCopyLink } from "./GiftCopyLink";
import { giftDeadline, giftRequest, type GiftSummary } from "./giftApi";

type Mode = "self" | "transfer" | "guardian";
type Invitation = {
  action: "open_transfer" | "verify" | "login";
  value: string;
  booking?: string;
};
type Result = Partial<GiftSummary> & {
  state: string;
  transferLink?: string;
  delivery?: string;
  email?: string;
};
const giftBookingPath = /^\/book\/[a-z0-9-]+\?gift=[0-9a-f-]{36}$/i;

function readInvitation(): Invitation | undefined {
  const fragment = new URLSearchParams(window.location.hash.slice(1));
  for (const [key, action] of [
    ["accept", "open_transfer"],
    ["verify", "verify"],
    ["login", "login"],
  ] as const) {
    const value = fragment.get(key);
    if (value) {
      const booking = fragment.get("booking");
      return {
        action,
        value,
        booking:
          action === "login" && booking && giftBookingPath.test(booking)
            ? booking
            : undefined,
      };
    }
  }
}

export default function GiftClaim() {
  const [invitation, setInvitation] = useState(readInvitation);
  const [gift, setGift] = useState<GiftSummary>();
  const [mode, setMode] = useState<Mode>();
  const [result, setResult] = useState<Result>();
  const [correcting, setCorrecting] = useState(false);
  const [cooldown, setCooldown] = useState<number>();
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [identity, setIdentity] = useState<{ name: string; email: string }>();
  const heading = useRef<HTMLHeadingElement>(null);
  const pending = useRef(false);
  const transferred = invitation?.action === "open_transfer";

  useEffect(() => {
    if (invitation && window.location.hash)
      window.history.replaceState(null, "", window.location.pathname);
  }, [invitation]);
  useEffect(() => {
    if (!cooldown) return;
    const timer = window.setTimeout(
      () => setCooldown(undefined),
      Math.max(0, cooldown - Date.now()),
    );
    return () => window.clearTimeout(timer);
  }, [cooldown]);
  useEffect(() => {
    if (result || gift) heading.current?.focus();
  }, [gift, result]);
  useEffect(() => {
    let mounted = true;
    void supabase?.auth.getUser().then(({ data: { user } }) => {
      if (mounted && user?.email_confirmed_at && user.email)
        setIdentity({
          name:
            typeof user.user_metadata.full_name === "string"
              ? user.user_metadata.full_name
              : "",
          email: user.email,
        });
    });
    return () => {
      mounted = false;
    };
  }, []);

  async function run(task: () => Promise<void>) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      await task();
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "Something went wrong. Try again.",
      );
    } finally {
      setBusy(false);
      pending.current = false;
    }
  }

  function open(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void run(async () => {
      if (invitation?.action === "login") {
        if (!supabase)
          throw new Error("The portal is temporarily unavailable.");
        const { data, error: signInError } = await supabase.auth.verifyOtp({
          token_hash: invitation.value,
          type: "email",
        });
        if (signInError)
          throw new Error(
            "This sign-in link is unavailable. Ask your coach for a fresh invitation.",
          );
        const booking = invitation.booking;
        window.location.replace(
          data.user?.user_metadata.must_change_password === true && booking
            ? `/change-password?giftReturn=${encodeURIComponent(booking)}`
            : (booking ?? "/portal"),
        );
        return;
      }
      if (invitation?.action === "verify") {
        setResult(
          await giftRequest<Result>("verify", { secret: invitation.value }),
        );
        setInvitation(undefined);
        return;
      }
      const summary = await giftRequest<GiftSummary>(
        invitation?.action ?? "open_code",
        {
          secret: invitation?.value ?? code,
        },
      );
      setGift(summary);
      setCode("");
    });
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    void run(async () => {
      const { recipientEmail, ...claimFields } = fields;
      const response = await giftRequest<Result>("submit", {
        mode,
        ...claimFields,
        ...(mode === "transfer" &&
        typeof recipientEmail === "string" &&
        recipientEmail.trim()
          ? { recipientEmail: recipientEmail.trim() }
          : {}),
        adult: fields.adult === "on",
        consent: fields.consent === "on",
      });
      setResult({
        ...response,
        email:
          response.email ??
          (typeof fields.email === "string" ? fields.email.trim() : undefined),
      });
      if (response.delivery === "accepted" || response.delivery === "sending")
        setCooldown(Date.now() + 120_000);
      setInvitation(undefined);
    });
  }

  function startOver() {
    setInvitation(undefined);
    setGift(undefined);
    setMode(undefined);
    setError("");
    window.requestAnimationFrame(() => heading.current?.focus());
  }

  return (
    <main className="gift-page raffle-claim">
      <section className="gift-card raffle-card" aria-busy={busy}>
        <p className="raffle-brand">Coach’D</p>
        {result ? (
          <>
            <h1 ref={heading} tabIndex={-1}>
              {result.state === "redeemed"
                ? "Your gifted lessons are ready!"
                : result.state === "verified" || result.delivery === "verified"
                  ? "Email verified!"
                  : result.state === "transfer_pending"
                    ? "Your gift invitation is ready."
                    : result.delivery === "accepted"
                      ? "Check your inbox"
                      : "Your gift claim is received"}
            </h1>
            {(result.title || gift) && (
              <p>
                {result.title ?? gift?.title} ·{" "}
                {result.quantity ?? gift?.quantity}{" "}
                {(result.quantity ?? gift?.quantity) === 1
                  ? "lesson"
                  : "lessons"}
              </p>
            )}
            {result.state === "transfer_pending" ? (
              <>
                <p>
                  {result.delivery === "accepted"
                    ? "We submitted the acceptance email to our mail provider. You can also share the private link below."
                    : "Share the private link directly with the recipient or their guardian. They can accept it and complete their own claim."}{" "}
                  The link works for up to seven days, through the claim
                  deadline.
                </p>
                {result.transferLink ? (
                  <GiftCopyLink
                    link={result.transferLink}
                    label="Copy gift acceptance link"
                  />
                ) : (
                  <p>Ask your coach for a fresh copy of the invitation.</p>
                )}
              </>
            ) : (
              <>
                {result.email && (
                  <p>
                    Coach’D email <strong>{result.email}</strong>
                  </p>
                )}
                {result.state === "redeemed" ? (
                  <Link
                    className="button-link primary"
                    to="/login?returnTo=%2Fportal"
                  >
                    Sign in to view your gifted lessons
                  </Link>
                ) : result.state === "verified" ||
                  result.delivery === "verified" ? (
                  <p>
                    Your gift is awaiting coach approval. Use the same email
                    when you sign in. Your coach can help you access Coach’D if
                    automated email is unavailable.
                  </p>
                ) : (
                  <>
                    <p>
                      {result.delivery === "accepted"
                        ? "We submitted your verification email. Open it and verify your email so your coach can approve your gift. Check spam or junk if it doesn’t appear."
                        : result.delivery === "superseded"
                          ? "Your email was corrected and the previous link is no longer valid. Request a new verification email for the corrected address."
                          : "Your coach needs to help you verify your email before approving your gift. If you received a private verification link, open it and choose Verify my email."}
                    </p>
                    {(result.delivery === "accepted" ||
                      result.delivery === "sending" ||
                      result.delivery === "failed" ||
                      result.delivery === "uncertain" ||
                      result.delivery === "superseded") && (
                      <button
                        type="button"
                        disabled={busy || Boolean(cooldown)}
                        onClick={() =>
                          void run(async () => {
                            const response = await giftRequest<Result>(
                              "resend_verification",
                              {},
                            );
                            setResult({
                              ...result,
                              delivery: response.delivery,
                            });
                            setCooldown(Date.now() + 120_000);
                          })
                        }
                      >
                        Resend verification email
                      </button>
                    )}
                    {cooldown && (
                      <small role="status">
                        You can request another verification email in up to two
                        minutes.
                      </small>
                    )}
                    {correcting ? (
                      <form
                        className="raffle-form"
                        onSubmit={(event) => {
                          event.preventDefault();
                          const email = new FormData(event.currentTarget).get(
                            "email",
                          );
                          void run(async () => {
                            const response = await giftRequest<Result>(
                              "correct_email",
                              { email },
                            );
                            setResult({ ...result, ...response });
                            if (
                              response.delivery === "superseded" ||
                              response.delivery === "accepted" ||
                              response.delivery === "sending"
                            )
                              setCooldown(Date.now() + 120_000);
                            else setCooldown(undefined);
                            setCorrecting(false);
                          });
                        }}
                      >
                        <label htmlFor="gift-correct-email">
                          Corrected email
                          <input
                            id="gift-correct-email"
                            name="email"
                            type="email"
                            autoComplete="email"
                            maxLength={254}
                            defaultValue={result.email}
                            required
                          />
                        </label>
                        <button className="primary" disabled={busy}>
                          Save corrected email
                        </button>
                        <button
                          type="button"
                          onClick={() => setCorrecting(false)}
                        >
                          Cancel
                        </button>
                      </form>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setCorrecting(true)}
                        disabled={busy}
                      >
                        Correct email address
                      </button>
                    )}
                  </>
                )}
              </>
            )}
            {error && (
              <p role="alert" className="form-error">
                {error}
              </p>
            )}
            {result.state !== "redeemed" && (
              <p>
                <Link to="/">Return to Coach’D</Link>
              </p>
            )}
          </>
        ) : gift ? (
          <>
            <h1 ref={heading} tabIndex={-1}>
              {gift.title}
            </h1>
            <p>
              <strong>
                {gift.quantity} {gift.quantity === 1 ? "lesson" : "lessons"}
              </strong>{" "}
              · {gift.duration} minutes each · Virtual
            </p>
            <p>
              {formatMoney(gift.retailMinor, gift.currency)} retail value ·
              Complimentary
            </p>
            <p>
              Claim by{" "}
              <strong>{giftDeadline(gift.claimBy)}, Eastern Time</strong>.
            </p>
            {gift.message && <p className="gift-message">{gift.message}</p>}
            <details className="raffle-terms">
              <summary>Gift terms</summary>
              <p>
                {gift.occasion}. All lessons go to one actor. Scheduling is
                subject to coach availability. Eligible lessons require no
                payment and have no cash redemption. The deadline applies to
                claiming your gift.{" "}
                {gift.transferable &&
                  "The gift can be transferred before redemption."}
              </p>
            </details>
            {gift.canSubmit === false ? (
              <p>
                Claiming opens on {giftDeadline(gift.issuedOn)}, Eastern Time.
              </p>
            ) : (
              <form className="raffle-form" onSubmit={submit}>
                <fieldset>
                  <legend>Who’s the lucky actor?</legend>
                  {(
                    [
                      [
                        "self",
                        transferred
                          ? "I’m accepting for myself."
                          : "I’m keeping it for myself!",
                      ],
                      ...(gift.transferable && !transferred
                        ? [["transfer", "I’d like to gift it to someone."]]
                        : []),
                      [
                        "guardian",
                        "It’s for my child or someone I’m the guardian of.",
                      ],
                    ] as [Mode, string][]
                  ).map(([value, label]) => (
                    <label
                      className="raffle-choice"
                      key={value}
                      htmlFor={`gift-claim-mode-${value}`}
                    >
                      <input
                        id={`gift-claim-mode-${value}`}
                        name="recipientChoice"
                        type="radio"
                        value={value}
                        checked={mode === value}
                        onChange={() => setMode(value)}
                      />
                      <span>{label}</span>
                    </label>
                  ))}
                </fieldset>
                {mode && (
                  <div className="raffle-form" key={mode}>
                    <label htmlFor="gift-claim-name">
                      {mode === "guardian" ? "Guardian name" : "Your full name"}
                      <input
                        id="gift-claim-name"
                        name="name"
                        autoComplete="name"
                        required
                        minLength={2}
                        maxLength={120}
                        defaultValue={identity?.name}
                      />
                    </label>
                    <label htmlFor="gift-claim-email">
                      {mode === "guardian" ? "Guardian email" : "Your email"}
                      <input
                        id="gift-claim-email"
                        name="email"
                        aria-describedby="gift-email-help"
                        type="email"
                        autoComplete="email"
                        required
                        maxLength={254}
                        defaultValue={identity?.email}
                      />
                    </label>
                    <small id="gift-email-help">
                      {mode === "transfer"
                        ? "This is your contact email. The recipient or their guardian will use their own email to claim the gift."
                        : mode === "guardian"
                          ? "Use the email you sign in with as the guardian. The actor’s name goes in the next field."
                          : "Use the email you want to use for Coach’D. If you already have an account, use its email when claiming, signing in, and booking."}
                    </small>
                    {mode === "transfer" && (
                      <label htmlFor="gift-recipient-email">
                        Recipient or guardian email (optional)
                        <input
                          id="gift-recipient-email"
                          name="recipientEmail"
                          type="email"
                          maxLength={254}
                        />
                        <small>
                          Share the private link yourself if studio email is
                          unavailable.
                        </small>
                      </label>
                    )}
                    {mode !== "self" && (
                      <label htmlFor="gift-claim-actor">
                        Actor’s name
                        <input
                          id="gift-claim-actor"
                          name="actor"
                          required
                          minLength={2}
                          maxLength={120}
                        />
                      </label>
                    )}
                    {mode === "self" && (
                      <>
                        <label
                          className="raffle-choice"
                          htmlFor="gift-claim-adult"
                        >
                          <input
                            id="gift-claim-adult"
                            name="adult"
                            type="checkbox"
                            required
                          />
                          <span>I’m 18 or older.</span>
                        </label>
                        <label htmlFor="gift-claim-experience">
                          Acting experience (optional)
                          <input
                            id="gift-claim-experience"
                            name="experience"
                            maxLength={500}
                          />
                        </label>
                      </>
                    )}
                    {mode === "guardian" && (
                      <label
                        className="raffle-choice"
                        htmlFor="gift-claim-consent"
                      >
                        <input
                          id="gift-claim-consent"
                          name="consent"
                          type="checkbox"
                          required
                        />
                        <span>
                          I am this actor’s parent or legal guardian. I consent
                          to their participation and agree to the{" "}
                          <Link to="/terms" target="_blank" rel="noreferrer">
                            studio terms
                          </Link>
                          .
                        </span>
                      </label>
                    )}
                    {mode !== "guardian" && (
                      <label htmlFor="gift-claim-message">
                        {mode === "self"
                          ? "Message to your coach (optional)"
                          : "Personal message (optional)"}
                        <textarea
                          id="gift-claim-message"
                          name="message"
                          rows={2}
                          maxLength={500}
                        />
                      </label>
                    )}
                    <button type="submit" className="primary" disabled={busy}>
                      {busy
                        ? "Submitting…"
                        : mode === "transfer"
                          ? "Create acceptance link"
                          : "Submit claim"}
                    </button>
                  </div>
                )}
                {error && (
                  <p role="alert" className="form-error">
                    {error}
                  </p>
                )}
                <button type="button" onClick={startOver} disabled={busy}>
                  Start over
                </button>
              </form>
            )}
          </>
        ) : (
          <>
            <h1 ref={heading} tabIndex={-1}>
              {invitation?.action === "verify"
                ? "Verify your gift claim"
                : invitation?.action === "login"
                  ? "Open your Coach’D portal"
                  : "The gift of acting."}
            </h1>
            {!invitation && (
              <>
                <p>
                  Someone has gifted you time to explore, develop, and grow in
                  your craft.
                </p>
                <p>
                  Enter the private redemption code included with your gift
                  certificate to get started.
                </p>
              </>
            )}
            <form className="raffle-form" onSubmit={open}>
              {!invitation && (
                <label htmlFor="gift-claim-redemption-code">
                  Private redemption code
                  <input
                    id="gift-claim-redemption-code"
                    name="redemption-code"
                    autoComplete="off"
                    autoCapitalize="characters"
                    spellCheck={false}
                    value={code}
                    onChange={(event) => setCode(event.target.value)}
                    required
                    maxLength={120}
                  />
                </label>
              )}
              {error && (
                <p role="alert" className="form-error">
                  {error}
                </p>
              )}
              <button type="submit" className="primary" disabled={busy}>
                {busy
                  ? "Opening…"
                  : invitation?.action === "verify"
                    ? "Verify my email"
                    : invitation?.action === "login"
                      ? "Sign in"
                      : invitation
                        ? "Open gift invitation"
                        : "Find my gift"}
              </button>
            </form>
          </>
        )}
      </section>
    </main>
  );
}
