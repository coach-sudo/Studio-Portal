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
};
type Result = { state: string; transferLink?: string };

function readInvitation(): Invitation | undefined {
  const fragment = new URLSearchParams(window.location.hash.slice(1));
  for (const [key, action] of [
    ["accept", "open_transfer"],
    ["verify", "verify"],
    ["login", "login"],
  ] as const) {
    const value = fragment.get(key);
    if (value) return { action, value };
  }
}

export default function GiftClaim() {
  const [invitation, setInvitation] = useState(readInvitation);
  const [gift, setGift] = useState<GiftSummary>();
  const [mode, setMode] = useState<Mode>();
  const [result, setResult] = useState<Result>();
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
        const { error: signInError } = await supabase.auth.verifyOtp({
          token_hash: invitation.value,
          type: "email",
        });
        if (signInError)
          throw new Error(
            "This sign-in link is unavailable. Ask your coach for a fresh invitation.",
          );
        window.location.replace("/portal");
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
      const response = await giftRequest<Result>("submit", {
        mode,
        ...fields,
        adult: fields.adult === "on",
        consent: fields.consent === "on",
      });
      setResult(response);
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
              {result.state === "verified"
                ? "Your email is verified."
                : result.state === "transfer_pending"
                  ? "Your gift invitation is ready."
                  : "Your gift is one step closer to the stage."}
            </h1>
            {result.state === "transfer_pending" ? (
              <>
                <p>
                  Share the private link directly with the recipient or their
                  guardian. They can accept it and complete their own claim. The
                  link works for up to seven days, through the claim deadline.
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
              <p>
                Once your coach verifies the claim and confirms your gift,
                you’ll receive everything you need to book your lesson.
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
                        type="email"
                        autoComplete="email"
                        required
                        maxLength={254}
                        defaultValue={identity?.email}
                      />
                    </label>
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
                    ? "Verify email"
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
