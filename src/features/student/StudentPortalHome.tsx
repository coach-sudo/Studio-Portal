import {
  CalendarDays,
  CheckSquare,
  CircleDollarSign,
  FileText,
  FolderOpen,
  Mail,
  MessageSquare,
} from "lucide-react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { FamilyHub, type HouseholdLearner } from "./FamilyHub";
import "../../components/IdentityActions.css";
import "../../styles/dashboards.css";
import { JoinLessonBanner } from "../../components/JoinLessonBanner";
import { EmptyState, Section } from "../../components/Primitives";
import { lessonPaymentPath } from "../../domain/lessonPaymentLink";
import {
  trainingArrangement,
  trainingPaymentLabel,
} from "../../domain/trainingArrangement";
import {
  formatStudioDate,
  formatStudioDateTime,
} from "../../domain/presentation";

import { type Snapshot } from "./StudentPortal.shared";
import { useLessonAutopayAccount } from "./useLessonAutopayOptions";
import {
  AssignedWorkSummary,
  PublishedFeedback,
} from "../../components/CoachingContinuity";
import {
  coachingContext,
  portalContextLink,
} from "../../domain/coachingContext";

export function Header({ data }: { data: Snapshot }) {
  return (
    <header className="dashboard-welcome">
      <div>
        <small>
          {formatStudioDate(new Date(), data.settings.timezone, {
            weekday: "long",
          })}
        </small>
        <h1>Welcome back, {data.displayName}</h1>
        {data.settings.welcomeMessage && (
          <details className="disclosure-section">
            <summary>Studio welcome message</summary>
            <p>{data.settings.welcomeMessage}</p>
          </details>
        )}
      </div>
    </header>
  );
}
function PortalRow({
  icon: Icon,
  title,
  detail,
  action,
  onClick,
}: {
  icon: typeof FileText;
  title: string;
  detail: string;
  action: string;
  onClick: () => void;
}) {
  return (
    <div className="portal-row">
      <Icon />
      <div>
        <strong>{title}</strong>
        {detail && <small>{detail}</small>}
      </div>
      <button onClick={onClick}>
        {action}
        <span>›</span>
      </button>
    </div>
  );
}
export function StudentHome({
  data,
  base,
  isDemo = false,
}: {
  data: Snapshot;
  base: string;
  isDemo?: boolean;
}) {
  return (
    <div className="student-page training-home">
      <Header data={data} />
      <JoinLessonBanner lessons={data.lessons} />
      <HomePriorities
        data={data}
        base={base}
        isDemo={isDemo}
        showAccount={!data.students[0]?.isMinor}
      />
      <div className="student-quick-actions">
        {data.settings.showContactButtons && (
          <Link className="primary-contact-action" to={`${base}/inbox`}>
            <MessageSquare />
            Message coach
          </Link>
        )}
        {data.settings.showBookingButton && (
          <a href={data.settings.bookingUrl}>
            <CalendarDays />
            Book a lesson
          </a>
        )}
        {data.settings.showContactButtons && (
          <a
            className="secondary-contact-action"
            href={`mailto:${data.settings.contactEmail}`}
          >
            <Mail />
            Email coach
          </a>
        )}
        {data.settings.showDriveFolder && data.students[0]?.driveFolderUrl && (
          <a
            href={data.students[0].driveFolderUrl}
            target="_blank"
            rel="noreferrer"
          >
            <FolderOpen />
            Drive folder
          </a>
        )}
      </div>
    </div>
  );
}
export function GuardianHome({
  data,
  base,
  isDemo,
  canViewWork,
  canViewSchedule,
  canViewFinance,
  learners,
}: {
  data: Snapshot;
  base: string;
  isDemo: boolean;
  canViewWork: boolean;
  canViewSchedule: boolean;
  canViewFinance: boolean;
  learners: HouseholdLearner[];
}) {
  const [params] = useSearchParams();
  const studentId = data.students[0].id;
  const multiple = learners.length > 1;
  const all =
    multiple && (params.get("household") === "all" || !params.has("student"));
  const authorizedLearners = learners.map((learner) =>
    learner.id !== studentId
      ? learner
      : { ...learner, canViewSchedule, canViewWork, canViewFinance },
  );

  return (
    <div className="student-page training-home">
      <header className="dashboard-welcome">
        <div>
          <small>
            {formatStudioDate(new Date(), data.settings.timezone, {
              weekday: "long",
            })}
          </small>
          <h1>Family Hub</h1>
          <p>
            {all
              ? data.displayName
              : data.students[0].preferredName || data.students[0].fullName}
          </p>
        </div>
      </header>
      {multiple && (
        <nav
          className="dashboard-learner-filter"
          aria-label="Household learners"
        >
          <Link
            aria-current={all ? "page" : undefined}
            to={portalContextLink(base + "?household=all", studentId)}
          >
            All students
          </Link>
          {all &&
            learners.map((learner) => (
              <Link
                aria-current={
                  !all && learner.id === studentId ? "page" : undefined
                }
                key={learner.id}
                to={portalContextLink(base + "?household=student", learner.id)}
              >
                {learner.preferredName || learner.fullName}
              </Link>
            ))}
        </nav>
      )}
      {all ? (
        <FamilyHub data={data} isDemo={isDemo} learners={authorizedLearners} />
      ) : (
        <>
          {canViewSchedule && <JoinLessonBanner lessons={data.lessons} />}
          <HomePriorities
            data={data}
            base={base}
            isDemo={isDemo}
            showAccount={canViewFinance}
            showWork={canViewWork}
            showSchedule={canViewSchedule}
          />
        </>
      )}
    </div>
  );
}

function HomePriorities({
  data,
  base,
  showAccount,
  isDemo,
  showWork = true,
  showSchedule = true,
}: {
  data: Snapshot;
  base: string;
  showAccount: boolean;
  isDemo: boolean;
  showWork?: boolean;
  showSchedule?: boolean;
}) {
  const student = data.students[0];
  const open = useNavigate();
  const navigate = (path: string) => open(portalContextLink(path, student.id));
  const context = coachingContext(data, student.id)!;
  const next = showSchedule
    ? trainingArrangement(data, student.id).upcoming[0]
    : undefined;
  const lesson = next?.lesson;
  const automatic = useLessonAutopayAccount(student.id, showAccount && !isDemo)
    .data?.arrangement;
  const failed = automatic?.lessons.find((item) => item.status === "failed");
  const nextAutomatic =
    automatic?.status === "active" && !automatic.needsReauthorization
      ? automatic.lessons.find(
          (item) => item.lessonId === lesson?.id && item.status === "planned",
        )
      : undefined;
  const readyToPay =
    next?.payment === "unpaid" && Boolean(next.lesson.invoiceId);
  const script = showWork ? context.scripts[0] : undefined;
  return (
    <div className="training-dashboard">
      {showSchedule && (
        <div className="training-lesson">
          <Section title="Up next">
            {lesson ? (
              <article className="training-hero">
                <CalendarDays
                  className="training-hero-icon"
                  aria-hidden="true"
                />
                <div>
                  <h3>{lesson.topic}</h3>
                  <p>
                    <time dateTime={lesson.startsAt}>
                      {formatStudioDateTime(
                        lesson.startsAt,
                        data.settings.timezone,
                      )}
                    </time>{" "}
                    · {lesson.locationLabel}
                  </p>
                  {script && (
                    <Link
                      to={portalContextLink(
                        `${base}/work?view=scripts`,
                        student.id,
                      )}
                    >
                      Current script · {script.title}
                    </Link>
                  )}
                </div>
                <button
                  className="primary"
                  onClick={() => navigate(`${base}/lessons/${lesson.id}`)}
                >
                  View lesson<span aria-hidden="true"> ›</span>
                </button>
              </article>
            ) : (
              <EmptyState
                title="No upcoming lesson"
                detail="Your next scheduled lesson appears here."
              />
            )}
          </Section>
        </div>
      )}
      {showWork && (
        <div className="training-work">
          <Section
            title="Your practice"
            aside={
              <Link
                className="button-link"
                to={portalContextLink(`${base}/work`, student.id)}
              >
                All work
              </Link>
            }
          >
            {context.practice.active.length ? (
              <div className="training-practice">
                {context.practice.active.slice(0, 3).map((item) => (
                  <PortalRow
                    key={item.id}
                    icon={CheckSquare}
                    title={item.title}
                    detail={
                      item.dueAt
                        ? `Due ${formatStudioDate(item.dueAt, data.settings.timezone)}`
                        : item.status.replaceAll("_", " ")
                    }
                    action="Open practice"
                    onClick={() => navigate(`${base}/work#practice-${item.id}`)}
                  />
                ))}
              </div>
            ) : (
              <EmptyState
                title="No active practice"
                detail="New studio assignments appear here."
              />
            )}
          </Section>
          <AssignedWorkSummary
            data={data}
            isDemo={isDemo}
            studentId={student.id}
          />
          <PublishedFeedback
            data={data}
            isDemo={isDemo}
            studentId={student.id}
          />
        </div>
      )}
      {showAccount && student && (
        <section className="portal-account-summary" aria-label="Account">
          {failed && (
            <p className="portal-notice" role="status">
              A lesson payment needs attention.{" "}
              <Link
                to={portalContextLink(
                  "/portal/payments?recurring=arrangements",
                  student.id,
                )}
              >
                Review automatic payments
              </Link>
            </p>
          )}
          <PortalRow
            icon={CircleDollarSign}
            title="Lesson payments"
            detail={
              next
                ? next.lesson.topic +
                  " · " +
                  (nextAutomatic
                    ? `Automatic payment ${formatStudioDateTime(nextAutomatic.payAt, automatic?.timeZone)}`
                    : trainingPaymentLabel[next.payment])
                : "Invoices and packages"
            }
            action={readyToPay ? "Pay for this lesson" : "View payments"}
            onClick={() =>
              readyToPay && lesson
                ? open(lessonPaymentPath(student.id, lesson.id))
                : navigate(`${base}/payments`)
            }
          />
        </section>
      )}
    </div>
  );
}
