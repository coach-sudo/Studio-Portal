import { Link } from "react-router-dom";
import { Section } from "../../components/Primitives";
import { DisplayBalanceTotal, DisplayMoney } from "../finance/PreferredMoney";
import type { ReadinessData } from "../../domain/lessonReadiness";
import type { Student } from "../../domain/model";
import { studentFinancialSummary } from "../../domain/studentFinancialSummary";
import { packageCoverageRecommendations } from "../../domain/packageRecommendations";
import { formatStudioDateTime } from "../../domain/presentation";
import { coverageLabels } from "./readinessPresentation";
import "./operational-intelligence.css";

export function StudentFinancialSetup({
  data,
  student,
  now = Date.now(),
}: {
  data: ReadinessData & {
    bookingServices?: readonly { id: string; currency: string }[];
  };
  student: Student;
  now?: number;
}) {
  const {
    payer,
    forecasts,
    next,
    outstanding,
    requiresReconciliation,
    nextPaymentDueAt,
  } = studentFinancialSummary(student, data, now);
  return (
    <div className="financial-setup">
      <Section title="Financial setup" flush>
        {packageCoverageRecommendations(
          student.id,
          student.studioId,
          data,
          now,
        ).map((item) => (
          <p key={item.id} data-reason-code={item.reasonCode}>
            <strong>{item.title}:</strong> {item.explanation}
          </p>
        ))}
        <dl className="detail-grid">
          <div>
            <dt>Billing structure</dt>
            <dd>
              {forecasts.length ? "Credits and pay as you go" : "Pay as you go"}
            </dd>
          </div>
          <div>
            <dt>Primary payer</dt>
            <dd>
              {payer.name || "Not configured"}
              {payer.needsConfiguration ? " · Needs configuration" : ""}{" "}
              <Link to={`/coach/students/${student.id}/account`}>
                Manage payer
              </Link>
            </dd>
          </div>
          <div>
            <dt>Payment method</dt>
            <dd>{student.paymentMethodSummary || "None saved"}</dd>
          </div>
          <div>
            <dt>Outstanding balance</dt>
            <dd>
              {outstanding.length ? (
                <DisplayBalanceTotal
                  amounts={outstanding}
                  className="billing-amounts"
                />
              ) : requiresReconciliation ? (
                "Review needed"
              ) : (
                "None recorded"
              )}
              {requiresReconciliation && outstanding.length > 0 && (
                <small>Some lessons need reconciliation</small>
              )}
            </dd>
          </div>
          <div>
            <dt>Next lesson</dt>
            <dd>
              {next ? (
                <>
                  {formatStudioDateTime(
                    next.lesson.startsAt,
                    data.settings.timezone,
                  )}{" "}
                  · {coverageLabels[next.readiness.financial.state]}
                  {next.readiness.financial.amountDueMinor > 0 && (
                    <>
                      {" "}
                      ·{" "}
                      <DisplayMoney
                        minor={next.readiness.financial.amountDueMinor}
                        currency={next.currency}
                        showOriginal
                      />
                    </>
                  )}
                </>
              ) : (
                "None scheduled"
              )}
            </dd>
          </div>
          {(nextPaymentDueAt ||
            Boolean(next?.readiness.financial.amountDueMinor)) && (
            <div>
              <dt>Next payment due</dt>
              <dd>
                {nextPaymentDueAt
                  ? formatStudioDateTime(
                      nextPaymentDueAt,
                      data.settings.timezone,
                    )
                  : "No due date recorded"}
              </dd>
            </div>
          )}
        </dl>
        {forecasts.map((forecast) => (
          <div className="billing-forecast" key={forecast.packageId}>
            <strong>
              {data.packages.find((pkg) => pkg.id === forecast.packageId)?.name}
            </strong>
            <p>
              {forecast.projectedCredits} credits projected after upcoming
              lessons
              {forecast.expectedConsumption > 0 &&
                ` · ${forecast.expectedConsumption} planned`}
              {forecast.reservedLessonIds.length > 0 &&
                ` · ${forecast.reservedLessonIds.length} reserved`}
            </p>
            <p>
              {forecast.uncoveredLessonIds.length
                ? `Package shortfall: ${forecast.uncoveredLessonIds.length} uncovered upcoming lesson(s).`
                : "Upcoming eligible lessons are covered."}
              {forecast.firstUncoveredLessonId
                ? ` First uncovered: ${formatStudioDateTime(data.lessons.find((lesson) => lesson.id === forecast.firstUncoveredLessonId)!.startsAt, data.settings.timezone)}.`
                : ""}
            </p>
            {forecast.expiresBeforeLessonIds.length > 0 && (
              <p>
                Package expires before {forecast.expiresBeforeLessonIds.length}{" "}
                upcoming lesson(s).
              </p>
            )}
          </div>
        ))}
      </Section>
    </div>
  );
}
