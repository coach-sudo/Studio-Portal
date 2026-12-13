import { Link } from "react-router-dom";
import { Status } from "../../components/Primitives";
import { bookingForLesson } from "../../domain/packageForecast";
import { formatCurrencyAmount } from "../../domain/finance";
import {
  evaluateLessonReadiness,
  type ReadinessData,
} from "../../domain/lessonReadiness";
import type { Lesson } from "../../domain/model";
import { formatStudioDateTime } from "../../domain/presentation";
import { coverageLabels } from "./readinessPresentation";
import "./operational-intelligence.css";

export function LessonReadinessPanel({
  lesson,
  data,
  now = Date.now(),
  compact = false,
  inLesson = false,
}: {
  lesson: Lesson;
  data: ReadinessData;
  now?: number;
  compact?: boolean;
  inLesson?: boolean;
}) {
  const readiness = evaluateLessonReadiness(lesson, data, now);
  if (!readiness.active) return null;
  const financial = readiness.financial;
  const prepared = Object.values(readiness.preparation).every(Boolean);
  return (
    <details
      className="lesson-readiness"
      data-testid={`readiness-${lesson.id}`}
    >
      <summary>
        {!compact && (
          <Status
            tone={
              readiness.state === "ready"
                ? "good"
                : readiness.state === "blocked"
                  ? "danger"
                  : "warn"
            }
          >
            {readiness.state === "ready"
              ? "Ready"
              : readiness.state === "blocked"
                ? "Blocked"
                : "Needs attention"}
          </Status>
        )}
        <span>
          {coverageLabels[financial.state]}
          {financial.amountDueMinor > 0
            ? ` · ${formatCurrencyAmount(financial.amountDueMinor, bookingForLesson(lesson, data)?.currency ?? data.settings.currency)}`
            : ""}
        </span>
        {compact ? (
          <span className="readiness-compact-label">
            Preparation & payment details
          </span>
        ) : (
          <span className="readiness-signals">
            Preparation {prepared ? "ready" : "pending"} · Reminder{" "}
            {readiness.communication.reminderState.replaceAll("_", " ")} ·
            Meeting {readiness.logistics.meetingReady ? "ready" : "pending"}
          </span>
        )}
      </summary>
      <dl className="detail-grid">
        <div>
          <dt>Preparation</dt>
          <dd>
            {prepared ? "Ready" : "Needs preparation"} · Plan{" "}
            {readiness.preparation.planned ? "✓" : "pending"} · Setup{" "}
            {readiness.preparation.setupReady ? "✓" : "pending"} · Materials{" "}
            {readiness.preparation.materialsReady ? "✓" : "pending"}
          </dd>
        </div>
        <div>
          <dt>Financial coverage</dt>
          <dd>{financial.reason}</dd>
        </div>
        <div>
          <dt>Payer</dt>
          <dd>{financial.payerName || "Not configured"}</dd>
        </div>
        <div>
          <dt>Confirmation / reminder</dt>
          <dd>
            {readiness.communication.confirmationState.replaceAll("_", " ")} /{" "}
            {readiness.communication.reminderState.replaceAll("_", " ")}
          </dd>
        </div>
        <div>
          <dt>Next communication</dt>
          <dd>
            {readiness.communication.nextMessageAt
              ? formatStudioDateTime(
                  readiness.communication.nextMessageAt,
                  data.settings.timezone,
                )
              : "None queued"}
          </dd>
        </div>
        <div>
          <dt>Calendar / meeting</dt>
          <dd>
            {readiness.logistics.calendarReady === "unknown"
              ? "Calendar status not verified"
              : readiness.logistics.calendarReady
                ? "Calendar ready"
                : "Calendar pending"}{" "}
            ·{" "}
            {readiness.logistics.meetingReady
              ? "Meeting ready"
              : "Meeting pending"}
          </dd>
        </div>
        {financial.packageId && (
          <div>
            <dt>Package credits</dt>
            <dd>
              {financial.currentPackageCredits} available ·{" "}
              {financial.projectedPackageCredits} projected after scheduled
              lessons
            </dd>
          </div>
        )}
      </dl>
      {readiness.issues.length > 0 && (
        <ul>
          {readiness.issues.map((issue) => (
            <li key={issue.code}>
              <strong>{issue.title}</strong> — {issue.explanation}
            </li>
          ))}
        </ul>
      )}
      <div className="form-actions">
        {!inLesson && !compact && (
          <Link
            className="button-link"
            to={`/coach/students/${lesson.studentId}/lessons/${lesson.id}`}
          >
            Open lesson
          </Link>
        )}
        <Link
          className="button-link"
          to={`/coach/students/${lesson.studentId}/payments`}
        >
          Review finance / arrangement
        </Link>
        <Link
          className="button-link"
          to={`/coach/students/${lesson.studentId}/account`}
        >
          Payer & communication
        </Link>
      </div>
    </details>
  );
}
