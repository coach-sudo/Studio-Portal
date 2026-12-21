import {LessonArrival} from "../../components/ArrivalDetails";
import { useQueries } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Section } from "../../components/Primitives";
import { useSearchIdentity } from "../../data/globalSearch";
import type { PortalContext } from "../../data/portalContext";
import { loadStudioSnapshot, type StudioDomain } from "../../data/repository";
import {
  coachingContext,
  portalContextLink,
} from "../../domain/coachingContext";
import type { StudioSnapshot } from "../../domain/model";
import {
  formatStudioDate,
  formatStudioDateTime,
  formatStudioTime,
} from "../../domain/presentation";
import { scopeStudioSnapshot, useStudioStore } from "../../state/StudioStore";

function LearnerInitials({ name }: { name: string }) {
  return (
    <span className="family-learner-initials" aria-hidden="true">
      {name
        .trim()
        .split(/\s+/)
        .slice(0, 2)
        .map((part) => part[0])
        .join("")
        .toUpperCase()}
    </span>
  );
}

export type HouseholdLearner = Pick<
  PortalContext,
  "id" | "fullName" | "preferredName"
> &
  Partial<
    Pick<PortalContext, "canViewSchedule" | "canViewWork" | "canViewFinance">
  >;

export function FamilyHub({
  data,
  isDemo,
  learners,
  scheduleOnly = false,
}: {
  data: StudioSnapshot;
  isDemo: boolean;
  learners: HouseholdLearner[];
  scheduleOnly?: boolean;
}) {
  const studentId = data.students[0]?.id;
  const identity = useSearchIdentity();
  const demo = useStudioStore().snapshot;
  const queries = useQueries({
    queries: learners.map((learner) => {
      const domains: StudioDomain[] = ["identity", "students"];
      if (learner.canViewSchedule) domains.push("lessons");
      if (learner.canViewWork) domains.push("work");
      return {
        queryKey: ["household-home", identity, learner.id, domains] as const,
        queryFn: ({ signal }: { signal: AbortSignal }) =>
          loadStudioSnapshot("guardian", learner.id, domains, signal, false),
        enabled:
          !isDemo &&
          !!identity &&
          learner.id !== studentId &&
          domains.length > 2,
        staleTime: 0,
        refetchOnMount: "always" as const,
        refetchOnWindowFocus: "always" as const,
        refetchInterval: 30_000,
        gcTime: 60_000,
        retry: false,
      };
    }),
  });
  const learnerRecords = learners.map((learner, index) => {
    const query = queries[index];
    const snapshot =
      learner.id === studentId
        ? data
        : isDemo
          ? scopeStudioSnapshot(demo, "guardian", learner.id)
          : query.isError
            ? undefined
            : query.data;
    const context = snapshot
      ? coachingContext(snapshot, learner.id)
      : undefined;
    return {
      learner,
      context,
      timezone: snapshot?.settings.timezone || data.settings.timezone,
      pending:
        !isDemo &&
        learner.id !== studentId &&
        (learner.canViewSchedule || learner.canViewWork) &&
        query.isPending &&
        !query.isError,
      error: !isDemo && learner.id !== studentId && query.isError,
      retry: query.refetch,
    };
  });
  const schedule = learnerRecords
    .flatMap(({ context, learner, timezone }) =>
      learner.canViewSchedule
        ? (context?.upcoming || []).map((lesson) => ({
            lesson,
            learner,
            timezone,
          }))
        : [],
    )
    .sort(
      (a, b) => Date.parse(a.lesson.startsAt) - Date.parse(b.lesson.startsAt),
    );
  const work = learnerRecords.flatMap(({ context, learner, timezone }) =>
    learner.canViewWork
      ? (context?.practice.active || []).map((assignment) => ({
          assignment,
          learner,
          timezone,
        }))
      : [],
  );
  const pending = learnerRecords.some((entry) => entry.pending);
  const errors = learnerRecords.filter((entry) => entry.error);

  return (
    <div
      className={
        scheduleOnly
          ? "family-dashboard family-individual-schedule"
          : "family-dashboard"
      }
    >
      {learners.some((learner) => learner.canViewSchedule) && (
        <Section
          title="Upcoming lessons"
          aside={
            scheduleOnly && learners[0]?.canViewSchedule ? (
              <Link
                className="text-link"
                to={portalContextLink("/portal/bookings", learners[0].id)}
              >
                Open schedule
              </Link>
            ) : undefined
          }
        >
          <ol className="dashboard-timeline">
            {schedule.slice(0, 8).map(({ lesson, learner, timezone }) => (
              <li
                className="dashboard-family-row"
                key={learner.id + ":" + lesson.id}
              >
                <div className="family-lesson-date">
                  <time dateTime={lesson.startsAt}>
                    {formatStudioDate(lesson.startsAt, timezone, {
                      month: "short",
                      day: "numeric",
                      year: undefined,
                    })}
                  </time>
                </div>
                <div className="family-lesson-context">
                  <strong>
                    <LearnerInitials
                      name={learner.preferredName || learner.fullName}
                    />
                    {learner.preferredName || learner.fullName}
                  </strong>
                  <span>{lesson.topic}</span>
                  <span>
                    {formatStudioTime(lesson.startsAt, timezone)} ·{" "}
                    {lesson.locationLabel}
                  </span>
<LessonArrival lesson={lesson} student={learner.id}/>
                </div>
                <Link
                  className="button-link"
                  aria-label={`View lesson · ${learner.preferredName || learner.fullName} · ${lesson.topic} · ${formatStudioDateTime(lesson.startsAt, timezone)}`}
                  to={portalContextLink(
                    `/portal/lessons/${lesson.id}`,
                    learner.id,
                  )}
                >
                  View lesson
                </Link>
              </li>
            ))}
          </ol>
          {pending && <p role="status">Loading authorized lessons and work…</p>}
          {!schedule.length && !pending && !errors.length && (
            <p className="family-empty">No upcoming lessons.</p>
          )}
          {!scheduleOnly &&
            learners.some((learner) => learner.canViewSchedule) && (
              <details className="family-schedule-links">
                <summary>Manage schedules</summary>
                {learners
                  .filter((learner) => learner.canViewSchedule)
                  .map((learner) => (
                    <Link
                      key={learner.id}
                      to={portalContextLink("/portal/bookings", learner.id)}
                    >
                      {learner.preferredName || learner.fullName}
                    </Link>
                  ))}
              </details>
            )}
        </Section>
      )}
      {!scheduleOnly && learners.some((learner) => learner.canViewWork) && (
        <Section title="Student responsibilities">
          <ul className="dashboard-attention">
            {work.slice(0, 6).map(({ assignment, learner, timezone }) => (
              <li key={assignment.id}>
                <div>
                  <strong>{assignment.title}</strong>
                  <span>
                    <LearnerInitials
                      name={learner.preferredName || learner.fullName}
                    />
                    {learner.preferredName || learner.fullName}
                    {assignment.dueAt
                      ? " · Due " + formatStudioDate(assignment.dueAt, timezone)
                      : ""}
                  </span>
                </div>
                <Link
                  className="button-link"
                  to={portalContextLink(
                    `/portal/work#practice-${assignment.id}`,
                    learner.id,
                  )}
                >
                  Open work
                </Link>
              </li>
            ))}
          </ul>
          {!work.length && !pending && !errors.length && (
            <p className="family-empty">No active assignments.</p>
          )}
        </Section>
      )}
      {errors.map(({ learner, retry }) => (
        <div className="portal-notice" key={learner.id}>
          <p>
            {learner.preferredName || learner.fullName}’s dashboard could not be
            loaded.
          </p>
          <button type="button" onClick={() => void retry()}>
            Retry
          </button>
        </div>
      ))}
      {!scheduleOnly && (
        <div className="family-action-rail">
          {learners.some(
            (learner) => learner.canViewWork || learner.canViewFinance,
          ) && (
            <ul
              className="dashboard-family-links family-learner-actions"
              aria-label="Work and payment actions by learner"
            >
              {learners
                .filter(
                  (learner) => learner.canViewWork || learner.canViewFinance,
                )
                .map((learner) => (
                  <li key={learner.id}>
                    <strong>{learner.preferredName || learner.fullName}</strong>
                    {learner.canViewWork && (
                      <Link to={portalContextLink("/portal/work", learner.id)}>
                        All work
                      </Link>
                    )}
                    {learner.canViewFinance && (
                      <Link
                        to={portalContextLink("/portal/payments", learner.id)}
                      >
                        Payments
                      </Link>
                    )}
                  </li>
                ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
