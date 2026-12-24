import {PortalAmount} from "./PortalAmount";
import {LessonArrival} from "../../components/ArrivalDetails";
import { useInvoices } from "../../data/invoices";
import { OpenInvoiceList } from "../finance/OpenInvoiceList";
import { studioDateKey } from "../../domain/presentation";
import { GiftedLessons } from "../gifts/GiftedLessons";
import { ContextPhoto } from "../../components/ContextPhoto";
import {
  ArrowRight,
  ChevronRight,
  CalendarDays,
  ClipboardList,
  CircleDollarSign,
  FileText,
  FolderOpen,
  Mail,
  MessageSquare,
} from "lucide-react";
import type { ReactNode } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { FamilyHub, type HouseholdLearner } from "./FamilyHub";
import "../../components/IdentityActions.css";
import "../../styles/dashboards.css";
import { JoinLessonBanner } from "../../components/JoinLessonBanner";
import { recordLink } from "../../app/recordLinks";
import { useWorkspaceNavigation } from "../../hooks/useWorkspaceLocation";
import { Section } from "../../components/Primitives";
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

export function Header({
  data,
  actions,
}: {
  data: Snapshot;
  actions?: ReactNode;
}) {
  return (
    <header className="dashboard-welcome">
      <div>
        <small>
          {formatStudioDate(new Date(), data.settings.timezone, {
            weekday: "long",
          })}
        </small>
        <h1>Welcome back, {data.displayName}</h1>
      </div>
      {actions}
    </header>
  );
}
function PortalRow({
  icon: Icon,
  title,
  detail,
  description,
  action,
  compact = false,
  onClick,
}: {
  icon: typeof FileText;
  title: string;
  detail: ReactNode;
  description?: string;
  action: string;
  compact?: boolean;
  onClick: () => void;
}) {
  return (
    <div className="portal-row">
      <Icon />
      <div>
        <strong>{title}</strong>
        {detail && <small>{detail}</small>}
        {description && (
          <p className="training-practice-excerpt">{description}</p>
        )}
      </div>
      <button
        aria-label={compact ? action + ": " + title : undefined}
        onClick={onClick}
      >
        {compact ? (
          <ChevronRight size={18} aria-hidden="true" />
        ) : (
          <>
            {action}
            <span aria-hidden="true">›</span>
          </>
        )}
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
      <Header
        data={data}
        actions={
          <div className="training-header-actions">
            {data.settings.showContactButtons && (
              <Link
                to={portalContextLink(`${base}/inbox`, data.students[0].id)}
              >
                <MessageSquare size={16} aria-hidden="true" />
                Message coach
              </Link>
            )}
            {(data.settings.welcomeMessage ||
              (data.settings.showContactButtons && data.settings.contactEmail) ||
              data.settings.showBookingButton ||
              (data.settings.showDriveFolder &&
                data.students[0]?.driveFolderUrl)) && (
              <details className="training-studio-actions">
                <summary>More studio actions</summary>
                <div>
                  {data.settings.welcomeMessage && (
                    <p>{data.settings.welcomeMessage}</p>
                  )}
                  {data.settings.showBookingButton && (
                    <a href={data.settings.bookingUrl}>
                      <CalendarDays />
                      Book a lesson
                    </a>
                  )}
                  {data.settings.showContactButtons && data.settings.contactEmail && (
                    <a
                      className="secondary-contact-action"
                      href={`mailto:${data.settings.contactEmail}`}
                    >
                      <Mail />
                      Email coach
                    </a>
                  )}
                  {data.settings.showDriveFolder &&
                    data.students[0]?.driveFolderUrl && (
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
              </details>
            )}
          </div>
        }
      />
      {!isDemo && <GiftedLessons studentId={data.students[0]?.id} />}
      <JoinLessonBanner lessons={data.lessons} timezone={data.settings.timezone} />
      <HomePriorities
        data={data}
        base={base}
        isDemo={isDemo}
        showAccount={!data.students[0]?.isMinor}
      />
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
  const financeOnly = canViewFinance && !canViewWork && !canViewSchedule;
  const all =
    multiple && (params.get("household") === "all" || !params.has("student"));
  const authorizedLearners = learners.map((learner) =>
    learner.id !== studentId
      ? learner
      : { ...learner, canViewSchedule, canViewWork, canViewFinance },
  );

  return (
    <div className="student-page training-home family-home">
      <header className="dashboard-welcome family-welcome">
        <div>
          <small>
            {formatStudioDate(new Date(), data.settings.timezone, {
              weekday: "long",
            })}
          </small>
          <h1>Family Hub</h1>
          {!all && (
            <p>{data.students[0].preferredName || data.students[0].fullName}</p>
          )}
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
            All learners
          </Link>
          {learners.map((learner) => {
            const name = learner.preferredName || learner.fullName;
            const initials = name
              .trim()
              .split(/\s+/)
              .slice(0, 2)
              .map((part) => part[0])
              .join("");
            return (
              <Link
                aria-current={
                  !all && learner.id === studentId ? "page" : undefined
                }
                key={learner.id}
                to={portalContextLink(base + "?household=student", learner.id)}
              >
                <span className="family-initials" aria-hidden="true">
                  {initials}
                </span>
                <span className="family-learner-name">{name}</span>
              </Link>
            );
          })}
        </nav>
      )}
      {all ? (
        <FamilyHub data={data} isDemo={isDemo} learners={authorizedLearners} />
      ) : (
        <>
          {canViewSchedule && (
            <JoinLessonBanner
              lessons={data.lessons}
              timezone={data.settings.timezone}
            />
          )}
          {canViewSchedule && (
            <FamilyHub
              data={data}
              isDemo={isDemo}
              learners={authorizedLearners.filter(
                (learner) => learner.id === studentId,
              )}
              scheduleOnly
            />
          )}
          {financeOnly && (
            <PayerOverview data={data} studentId={studentId} isDemo={isDemo} />
          )}
          <HomePriorities
            data={data}
            base={base}
            isDemo={isDemo}
            showAccount={canViewFinance}
            showWork={canViewWork}
            showSchedule={canViewSchedule}
            showLesson={false}
          />
        </>
      )}
    </div>
  );
}

function PayerOverview({
  data,
  studentId,
  isDemo,
}: {
  data: Snapshot;
  studentId: string;
  isDemo: boolean;
}) {
  const query = useInvoices(isDemo, data.invoices, true);
  const path = (suffix: string) =>
    portalContextLink("/portal/" + suffix, studentId);
  return (
    <div className="payer-overview">
      {query.isError ? (
        <p role="alert">
          Invoices unavailable.{" "}
          <button onClick={() => void query.refetch()}>Retry invoices</button>
        </p>
      ) : query.isLoading ? (
        <p role="status">Loading invoices…</p>
      ) : (
        <OpenInvoiceList
          invoices={query.data?.filter(
            (i) => i.studio_id === data.studioId && i.student_id === studentId,
          )}
          today={studioDateKey(new Date(), data.settings.timezone)}
          primaryOriginal
          invoiceLink={(i) =>
            path("payments?invoice=" + encodeURIComponent(i.id))
          }
          allLink={path("payments?section=invoices")}
        />
      )}
      <Link to={path("settings#billing")}>Payment settings</Link>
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
  showLesson = showSchedule,
}: {
  data: Snapshot;
  base: string;
  showAccount: boolean;
  isDemo: boolean;
  showWork?: boolean;
  showSchedule?: boolean;
  showLesson?: boolean;
}) {
  const student = data.students[0];
  const open = useNavigate();
  const workspace = useWorkspaceNavigation(base);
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
      {showLesson && (
        <div className="training-lesson">
          <Section title="Up next">
            {lesson ? (
              <article className="training-hero">
                {student.profilePhotoUrl && (
                  <ContextPhoto
                    className="dashboard-portrait"
                    src={student.profilePhotoUrl}
                    position={student.profilePhotoPosition}
                  />
                )}
                <div className="training-hero-content">
                  <h3>{lesson.topic}</h3>
                </div>
                <div className="training-session-plan">
                  <p className="dashboard-lesson-meta">
                    <CalendarDays aria-hidden="true" />
                    <time dateTime={lesson.startsAt}>
                      {formatStudioDateTime(
                        lesson.startsAt,
                        data.settings.timezone,
                      )}
                    </time>{" "}
                    · {lesson.locationLabel}
                  </p>
<LessonArrival lesson={lesson} student={lesson.studentId}/>
                  {script && (
                    <Link
                      className="training-script"
                      to={recordLink(data.role, {
                        kind: "resource",
                        id: script.resourceId || script.id,
                        assignmentId: script.resourceId ? script.id : undefined,
                        studentId: student.id,
                      })}
                      state={workspace.returnState()}
                    >
                      <FileText size={18} aria-hidden="true" /> {script.title}
                    </Link>
                  )}
                  <button
                    className="primary"
                    onClick={() =>
                      open(
                        portalContextLink(
                          `${base}/lessons/${lesson.id}`,
                          student.id,
                        ),
                        { state: workspace.returnState() },
                      )
                    }
                  >
                    View lesson <ArrowRight size={18} aria-hidden="true" />
                  </button>
                </div>
              </article>
            ) : (
              <div className="connected-row">
                <strong>No upcoming lesson</strong>
                <Link
                  className="button-link"
                  to={portalContextLink(base + "/bookings", student.id)}
                >
                  Open schedule
                </Link>
              </div>
            )}
          </Section>
        </div>
      )}
      {showWork && (
        <div className="training-work">
          <div className="training-practice-section">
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
                      icon={ClipboardList}
                      title={item.title}
                      detail={
                        item.dueAt
                          ? `Due ${formatStudioDate(item.dueAt, data.settings.timezone)}`
                          : item.status.replaceAll("_", " ")
                      }
                      description={item.details || undefined}
                      action="Open practice"
                      compact
                      onClick={() =>
                        navigate(`${base}/work#practice-${item.id}`)
                      }
                    />
                  ))}
                </div>
              ) : (
                <p className="family-empty">No active practice</p>
              )}
            </Section>
          </div>
          <div className="training-resource-section">
            <AssignedWorkSummary
              data={data}
              isDemo={isDemo}
              studentId={student.id}
              featured
            />
          </div>
          <div className="training-feedback-section">
            <PublishedFeedback
              data={data}
              isDemo={isDemo}
              studentId={student.id}
              featured
            />
          </div>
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
            detail={<>{showSchedule&&<><PortalAmount data={data} isDemo={isDemo}/> · </>}{
              next
                ? next.lesson.topic +
                  " · " +
                  (nextAutomatic
                    ? `Automatic payment ${formatStudioDateTime(nextAutomatic.payAt, automatic?.timeZone)}`
                    : trainingPaymentLabel[next.payment])
                : "Invoices and packages"
            }</>}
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
