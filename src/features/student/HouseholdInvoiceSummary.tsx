import { Link } from "react-router-dom";
import type { PortalContext } from "../../data/portalContext";
import { portalContextLink } from "../../domain/coachingContext";
import { directLessonReceipt } from "../../domain/directLessonReceipt";
import { lessonPaymentPath } from "../../domain/lessonPaymentLink";
import type { Invoice } from "../../domain/invoices";
import type { StudioSnapshot } from "../../domain/model";
import { HouseholdBillingBalances } from "../finance/HouseholdBillingBalances";
import { HouseholdPaymentHistory } from "../finance/HouseholdPaymentHistory";
import { useTrainingPayers } from "./useTrainingPayers";

type Learner = Pick<
  PortalContext,
  "id" | "fullName" | "preferredName" | "canViewSchedule"
>;

export function HouseholdInvoiceSummary({
  data,
  students,
  studentId,
  invoices,
}: {
  data: StudioSnapshot;
  students: Learner[];
  studentId: string;
  invoices: {
    items: readonly Invoice[];
    pending: boolean;
    unavailable: boolean;
    retry: () => void;
  };
}) {
  const payer = useTrainingPayers(
    studentId,
    students.map(({ id }) => id),
    true,
  );
  const payable = new Set(
    payer.isError || !payer.data?.ready ? [] : payer.data.studentIds,
  );

  return (
    <HouseholdBillingBalances
      title="Household payments"
      issuedInvoices={invoices}
      nameFilter
      learners={students.map(({ id, preferredName, fullName }) => ({
        id,
        name: preferredName || fullName,
      }))}
      renderActions={({ id, name }) => (
        <>
          <Link
            to={portalContextLink("/portal/payments", id)}
            aria-label={`View payments for ${name}`}
          >
            View payments
          </Link>
          {payable.has(id) && (
            <Link
              to={lessonPaymentPath(id)}
              aria-label={`Choose lessons to pay for ${name}`}
            >
              Choose lessons
            </Link>
          )}
        </>
      )}
      renderActivity={({ learners, currency }) => (
        <HouseholdPaymentHistory
          studioId={data.studioId}
          timezone={data.settings.timezone}
          learners={learners}
          currency={currency}
          renderReceipt={(entry) => {
            const lesson = directLessonReceipt(
              entry.external_reference ?? undefined,
            );
            const canView = students.some(
              ({ id, canViewSchedule }) =>
                id === entry.student_id && canViewSchedule,
            );
            if (!lesson || !canView) return null;
            return (
              <Link
                aria-label={`View paid lesson · Receipt ${entry.id}`}
                to={portalContextLink(
                  `/portal/lessons/${lesson.lessonId}`,
                  entry.student_id,
                )}
              >
                View paid lesson
              </Link>
            );
          }}
        />
      )}
    />
  );
}
