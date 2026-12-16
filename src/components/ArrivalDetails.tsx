import { usePrivateIdentity } from "../hooks/usePrivateIdentity";
import { useEffect, useState } from "react";
import { arrivalRequest } from "../data/arrivalRequest";
import {
  address,
  directions,
  instructions,
  type Arrival,
  type ArrivalView,
} from "../domain/arrival";
import type { Lesson } from "../domain/model";
import "./arrival.css";

export function ArrivalCard({
  details: d,
  contact,
}: {
  details: Arrival;
  contact?: string;
}) {
  const [feedback, setFeedback] = useState("");
  return (
    <div className="arrival-card">
      {d.venue && <strong>{d.venue}</strong>}
      <p>{address(d)}</p>
      <div className="arrival-actions">
        <a href={directions(d)} target="_blank" rel="noreferrer">
          Get directions
        </a>
        <button
          type="button"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(address(d));
              setFeedback("Copied");
            } catch {
              setFeedback("Select the address to copy it.");
            }
          }}
        >
          Copy address
        </button>
        {contact && (
          <a href={"mailto:" + encodeURIComponent(contact)}>Contact coach</a>
        )}
      </div>
      <small role="status">{feedback}</small>
      <p>{instructions(d)}</p>
    </div>
  );
}
export function LessonArrival({
  lesson,
  student,
  token,
}: {
  lesson?: Lesson;
  student?: string;
  token?: string;
}) {
  const identity = usePrivateIdentity();
  if (
    !token &&
    (!lesson ||
      lesson.locationType !== "in_person" ||
      lesson.status !== "scheduled")
  )
    return null;
  return (
    <ArrivalControl
      key={identity + ":" + lesson?.id + ":" + student + ":" + lesson?.version}
      showLabel={!lesson?.locationLabel?.startsWith("In person · ")}
      lesson={lesson?.id}
      student={student}
      token={token}
    />
  );
}
function ArrivalControl({
  showLabel,
  lesson,
  student,
  token,
}: {
  showLabel: boolean;
  lesson?: string;
  student?: string;
  token?: string;
}) {
  const [info, setInfo] = useState<ArrivalView>(),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    const refresh = () => {
      if (document.hidden) {
        setInfo(undefined);
        return;
      }
      arrivalRequest<ArrivalView>(
        token
          ? { op: "guest", token, preview: true }
          : { op: "status", lesson, student },
      )
        .then((v) => {
          if (active) {
            setInfo(v);
            setError("");
          }
        })
        .catch(() => {
          if (active) setError("Contact the studio for arrival help.");
        });
    };
    refresh();
    document.addEventListener("visibilitychange", refresh);
    return () => {
      active = false;
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [lesson, student, token]);
  async function run(op: string, label: string) {
    if (
      op !== "view" &&
      !window.confirm(
        label +
          " for this lesson? Payments stay unchanged. Previously shared details cannot be recalled.",
      )
    )
      return;
    setBusy(true);
    setError("");
    try {
      setInfo(
        await arrivalRequest<ArrivalView>(
          token
            ? { op: "guest", token, preview: false }
            : { op, lesson, student },
        ),
      );
    } catch {
      setInfo(undefined);
      setError("Arrival details unavailable. Please reopen the lesson.");
    } finally {
      setBusy(false);
    }
  }
  const action = (op: string, label: string) => (
    <button type="button" disabled={busy} onClick={() => run(op, label)}>
      {label}
    </button>
  );
  return (
    <div className="arrival-panel">
      {error && <small role="alert">{error}</small>}
      {info && (
        <>
          <small>
            {showLabel && info.label && "In person · " + info.label + " · "}
            {info.missing
              ? "Contact the studio for directions."
              : info.override
                ? "Released by coach"
                : info.available
                  ? "Arrival details available"
                  : info.coach
                    ? "Awaiting payment"
                    : "The address is available after full payment or eligible coverage."}
          </small>
          {info.details ? (
            <>
              <ArrivalCard details={info.details} contact={info.contact} />
              <button
                type="button"
                onClick={() => setInfo({ ...info, details: undefined })}
              >
                Hide details
              </button>
            </>
          ) : (
            !info.missing &&
            (info.available || info.coach) &&
            action("view", "View arrival details")
          )}
          {info.coach && (
            <>
              <small>
                {info.pending
                  ? "Delivery pending"
                  : info.delivery === "sent"
                    ? "Provider accepted"
                    : info.delivery}
              </small>
              <div className="arrival-actions">
                {info.canApply &&
                  action("apply", "Apply current studio information")}
                {!info.missing &&
                  (info.override
                    ? action("revoke", "Revoke release")
                    : !info.available &&
                      action("release", "Release arrival details"))}
                {info.available &&
                  action("notify", "Notify of updated directions")}
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}
