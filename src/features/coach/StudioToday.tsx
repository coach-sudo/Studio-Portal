import { ContextPhoto } from "../../components/ContextPhoto";
import { localSchedulingConflicts } from "../../domain/schedulingConflicts";
import "../../styles/dashboards.css";
import { useWorkspaceNavigation } from "../../hooks/useWorkspaceLocation";
import { recordLink } from "../../app/recordLinks";
import {
  coachLessonLink,
  coachingContext,
  lessonDraft,
  isSharedLesson,
} from "../../domain/coachingContext";
import { JoinLessonBanner } from "../../components/JoinLessonBanner";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useLocation } from "react-router-dom";
import {
  CalendarDays,
  ArrowRight,
  CheckCircle2,
  FileText,
  FolderOpen,
  UserRound,
} from "lucide-react";
import { useRef, useState, type FormEvent } from "react";
import {
  Dialog,
  EmptyState,
  ListControls,
  Section,
  Status,
  usePagedList,
} from "../../components/Primitives";
import { RescheduleLessonForm } from "../../components/RescheduleLessonForm";
import { LessonReadinessPanel } from "./LessonReadinessPanel";
import {
  checkSchedulingConflicts,
  studioCommand,
} from "../../data/bookingCommands";
import { staleReviewPayload } from "../../domain/intakeRecency";
import type {
  IntegrationImport,
  Lesson,
  StudioSnapshot,
} from "../../domain/model";
import {
  formatStudioDateTime,
  formatStudioTime,
  studioDateKey,
} from "../../domain/presentation";
import { invalidateStudioDomains } from "../../hooks/useStudio";
import { useSearchIdentity } from "../../data/globalSearch";
import {
  lessonNoteAction,
  readLessonNoteAction,
} from "../../data/lessonNoteAction";
import { useStudioStore } from "../../state/StudioStore";

import { sourceLabel, studentName } from "./StudioOperations.shared";

export function TodayView({
  data,
  isDemo,
}: {
  data: StudioSnapshot;
  isDemo: boolean;
}) {
  const store = useStudioStore(),
    queryClient = useQueryClient(),
    navigate = useWorkspaceNavigation("/coach/today").open,
    [notice, setNotice] = useState(""),
    [reviewing, setReviewing] = useState<IntegrationImport>(),
    [rescheduling, setRescheduling] = useState<Lesson>(),
    [rescheduleBusy, setRescheduleBusy] = useState(false),
    [prepBusy, setPrepBusy] = useState("");
  const { hash } = useLocation();
  const today = studioDateKey(new Date(), data.settings.timezone);
  const lessons = data.lessons
    .filter(
      (i) =>
        ["scheduled", "completed"].includes(i.status) &&
        studioDateKey(i.startsAt, data.settings.timezone) === today,
    )
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  const now = Date.now();
  const upNext = data.lessons
    .filter(
      (lesson) =>
        lesson.status === "scheduled" && Date.parse(lesson.endsAt) >= now,
    )
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt))[0];
  const nextContext = upNext?.studentId
    ? coachingContext(data, upNext.studentId, now)
    : undefined;
  const noteIdentity = useSearchIdentity();
  const noteStudent = upNext && !upNext.offeringId ? upNext.studentId : "";
  const nextNote = useQuery({
    queryKey: ["dashboard-lesson-note", noteIdentity, noteStudent, upNext?.id],
    queryFn: ({ signal }) =>
      readLessonNoteAction(noteIdentity!, noteStudent!, upNext!.id, signal),
    enabled: !isDemo && !!noteIdentity && !!noteStudent,
    gcTime: 0,
    retry: false,
    refetchInterval: 15_000,
    refetchOnWindowFocus: "always",
    refetchOnReconnect: "always",
  });
  const noteOpening = useRef(false);
  const [openingNote, setOpeningNote] = useState(false);
  const openedLessonKey = useRef("");
  openedLessonKey.current = `${noteIdentity}:${noteStudent}:${upNext?.id}`;
  const demoNote = isDemo
    ? lessonNoteAction(
        data.notes
          .filter(
            (note) =>
              note.studentId === noteStudent && note.lessonId === upNext?.id,
          )
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
      )
    : undefined;
  const noteAction = demoNote ?? (nextNote.isError ? undefined : nextNote.data);
  const openNextNote = async () => {
    if (!noteStudent || !upNext || noteOpening.current) return;
    const key = openedLessonKey.current;
    noteOpening.current = true;
    setOpeningNote(true);
    try {
      const fresh =
        demoNote ?? (await nextNote.refetch({ throwOnError: true })).data;
      if (!fresh || key !== openedLessonKey.current) return;
      if (fresh.view && fresh.noteId) {
        navigate(
          recordLink("coach", {
            kind: "note",
            id: fresh.noteId,
            studentId: noteStudent,
          }),
        );
        return;
      }
      const params = new URLSearchParams({
        writeNote: upNext.id,
        noteTarget: fresh.noteId ?? "new",
      });
      navigate(`${coachLessonLink(upNext)}?${params}`);
    } catch {
      // The query presents the unavailable state and a retry action.
    } finally {
      noteOpening.current = false;
      setOpeningNote(false);
    }
  };
  const featuredLessonId =
    lessons.find(
      (lesson) =>
        lesson.status === "scheduled" &&
        new Date(lesson.startsAt).getTime() <= now &&
        new Date(lesson.endsAt).getTime() >= now,
    )?.id ||
    lessons.find(
      (lesson) =>
        lesson.status === "scheduled" && Date.parse(lesson.startsAt) >= now,
    )?.id;
  const noteFollowups = data.lessons
    .filter((lesson) => {
      const ended = new Date(lesson.endsAt).getTime();
      return (
        ended <= Date.now() &&
        ended >= Date.now() - 8 * 86400000 &&
        !["cancelled", "late_cancelled"].includes(lesson.status) &&
        !data.notes.some(
          (note) => note.lessonId === lesson.id && note.status === "published",
        )
      );
    })
    .sort((a, b) => a.endsAt.localeCompare(b.endsAt));
  const notePage = usePagedList(noteFollowups);
  const reviewGroups = Object.values(
    data.integrationImports
      .filter(
        (item) =>
          item.status === "needs_review" && !staleReviewPayload(item.payload),
      )
      .reduce<Record<string, IntegrationImport[]>>((groups, item) => {
        const key = `${item.detectedSource}:${importSummary(item)}`;
        (groups[key] ||= []).push(item);
        return groups;
      }, {}),
  );
  const importPage = usePagedList(reviewGroups);
  const pendingMaterials = data.materials.filter(
    (item) => item.approvalStatus === "pending_review",
  );
  const pendingActorPages = data.actorProfiles.filter(
    (item) => item.status === "review_requested",
  );
  const helpRequests = data.assignments.filter((item) => item.helpRequested);
  const bookingAttention = data.bookings.filter(
    (item) => item.status === "needs_attention",
  );
  const complete = async (lesson: Lesson) => {
    try {
      if (isDemo)
        store.transact((draft) => {
          const item = draft.lessons.find((i) => i.id === lesson.id)!;
          item.status = "completed";
          item.version += 1;
          item.updatedAt = new Date().toISOString();
        });
      else {
        await studioCommand("lessons", {
          command: "complete",
          entityId: lesson.id,
          expectedVersion: lesson.version,
          reason: "Coach completed lesson",
        });
        await invalidateStudioDomains(queryClient, ["lessons"]);
      }
      setNotice(
        "Lesson completed. Notes and follow-up remain separate actions in the lesson workspace.",
      );
    } catch (reason) {
      setNotice(
        reason instanceof Error
          ? reason.message
          : "Lesson could not be completed.",
      );
    }
  };
  const reviewed = async () => {
    setReviewing(undefined);
    await invalidateStudioDomains(queryClient, ["students", "administration"]);
    setNotice(
      "The provider signal was reviewed and the student record was updated.",
    );
  };
  const reschedule = async (
    startsAt: string,
    endsAt: string,
    allowConflict = false,
  ) => {
    if (!rescheduling || rescheduleBusy) return;
    setRescheduleBusy(true);
    try {
      if (isDemo)
        store.transact((draft) => {
          const item = draft.lessons.find(
            (lesson) => lesson.id === rescheduling.id,
          );
          if (!item) return;
          item.startsAt = startsAt;
          item.endsAt = endsAt;
          item.version += 1;
          item.updatedAt = new Date().toISOString();
        });
      else {
        await studioCommand("lessons", {
          command: "reschedule",
          entityId: rescheduling.id,
          expectedVersion: rescheduling.version,
          payload: { startsAt, endsAt, allowConflict },
          reason: "Coach rescheduled lesson from Today",
        });
        await invalidateStudioDomains(queryClient, ["lessons"]);
      }
      setRescheduling(undefined);
      setNotice(
        "Lesson rescheduled. Calendar and student invitation updates are queued.",
      );
    } catch (reason) {
      setNotice(
        reason instanceof Error
          ? reason.message
          : "Lesson could not be rescheduled.",
      );
    } finally {
      setRescheduleBusy(false);
    }
  };
  const togglePreparation = async (
    lesson: Lesson,
    key: "planned" | "setupReady" | "materialsReady",
  ) => {
    if (prepBusy) return;
    const preparation = {
      planned: Boolean(lesson.preparation?.planned),
      setupReady: Boolean(lesson.preparation?.setupReady),
      materialsReady: Boolean(lesson.preparation?.materialsReady),
      [key]: !lesson.preparation?.[key],
    };
    setPrepBusy(`${lesson.id}:${key}`);
    try {
      if (isDemo)
        store.transact((draft) => {
          const current = draft.lessons.find((item) => item.id === lesson.id);
          if (!current) return;
          current.preparation = preparation;
          current.version += 1;
          current.updatedAt = new Date().toISOString();
        });
      else {
        await studioCommand("lessons", {
          command: "prepare",
          entityId: lesson.id,
          expectedVersion: lesson.version,
          payload: { preparation },
          reason: "Coach updated today's lesson preparation",
        });
        await invalidateStudioDomains(queryClient, ["lessons"]);
      }
    } catch (reason) {
      setNotice(
        reason instanceof Error
          ? reason.message
          : "Preparation could not be saved.",
      );
    } finally {
      setPrepBusy("");
    }
  };
  const attention = [
    ...bookingAttention.map((item) => ({
      key: `booking-${item.id}`,
      title: item.guestName,
      detail: "Booking needs attention",
      label: "Open booking",
      open: () =>
        navigate(
          recordLink("coach", {
            kind: "booking",
            id: item.id,
            studentId: item.studentId,
          }),
        ),
    })),
    ...noteFollowups.map((lesson) => ({
      key: `note-${lesson.id}`,
      title: studentName(data, lesson.studentId) + " · " + lesson.topic,
      detail:
        Date.parse(lesson.endsAt) + 48 * 3_600_000 <= now
          ? "Lesson note overdue"
          : "Lesson note due",
      label: lesson.offeringId
        ? "Open class"
        : lessonDraft(data, lesson.studentId, lesson.id)
          ? "Continue draft"
          : "Write note",
      open: () => navigate(coachLessonLink(lesson, true)),
    })),
    ...helpRequests.map((item) => ({
      key: `help-${item.id}`,
      title: studentName(data, item.studentId) + " · " + item.title,
      detail: "Practice help requested",
      label: "Open work",
      open: () =>
        navigate(
          item.lessonId
            ? `/coach/students/${item.studentId}/lessons/${item.lessonId}#practice-${item.id}`
            : `/coach/students/${item.studentId}/work#practice-${item.id}`,
        ),
    })),
    ...reviewGroups.map(([item]) => ({
      key: `import-${item.id}`,
      title: importSummary(item),
      detail: sourceLabel(item.detectedSource) + " · Import to verify",
      label: "Verify",
      open: () => setReviewing(item),
    })),
    ...pendingMaterials.map((item) => ({
      key: `material-${item.id}`,
      title: item.title,
      detail: studentName(data, item.studentId) + " · Actor material approval",
      label: "Review material",
      open: () =>
        navigate(
          recordLink("coach", {
            kind: "resource",
            id: item.resourceId || item.id,
            studentId: item.studentId,
          }),
        ),
    })),
    ...pendingActorPages.map((item) => ({
      key: `actor-${item.id}`,
      title: item.displayName,
      detail: "Actor page review requested",
      label: "Review actor page",
      open: () => navigate(`/coach/students/${item.studentId}/actor-page`),
    })),
  ];
  const prepControls = (lesson: Lesson) => (
    <fieldset
      className="today-prep-checks"
      aria-label={`Preparation for ${studentName(data, lesson.studentId)}`}
    >
      <legend>Preparation</legend>
      {(
        [
          ["planned", "Plan"],
          ["setupReady", "Setup"],
          ["materialsReady", "Materials"],
        ] as const
      ).map(([key, label]) => (
        <label key={key} className="compact-check">
          <input
            type="checkbox"
            checked={Boolean(lesson.preparation?.[key])}
            disabled={Boolean(prepBusy)}
            onChange={() => void togglePreparation(lesson, key)}
          />
          <span>{label}</span>
        </label>
      ))}
    </fieldset>
  );

  return (
    <>
      <JoinLessonBanner
        lessons={data.lessons}
        timezone={data.settings.timezone}
      />
      {notice && (
        <p className="portal-notice" role="status">
          {notice}
        </p>
      )}
      <div className="today-dashboard">
        <Section title="Up next">
          {upNext ? (
            <div className="today-hero">
              {nextContext?.student.profilePhotoUrl && (
                <ContextPhoto
                  className="dashboard-portrait"
                  src={nextContext.student.profilePhotoUrl}
                  position={nextContext.student.profilePhotoPosition}
                />
              )}
              <div className="today-hero-content">
                <p className="dashboard-featured-name">
                  {nextContext ? (
                    <Link
                      className="today-student-link"
                      to={
                        "/coach/students/" +
                        encodeURIComponent(upNext.studentId)
                      }
                      state={{ returnTo: "/coach/today" }}
                    >
                      {studentName(data, upNext.studentId)}
                    </Link>
                  ) : (
                    studentName(data, upNext.studentId)
                  )}
                </p>
                <h3 className="dashboard-session-topic">{upNext.topic}</h3>
                <p className="dashboard-lesson-meta">
                  <CalendarDays aria-hidden="true" />
                  <time dateTime={upNext.startsAt}>
                    {formatStudioDateTime(
                      upNext.startsAt,
                      data.settings.timezone,
                    )}
                  </time>
                  {" · "}
                  {upNext.locationLabel}
                </p>
                {nextContext?.feedback[0] && (
                  <div className="dashboard-context">
                    <FileText size={17} aria-hidden="true" />
                    <div>
                      <strong>Recent feedback</strong>
                      <Link
                        to={recordLink("coach", {
                          kind: "note",
                          id: nextContext.feedback[0].id,
                          studentId: nextContext.feedback[0].studentId,
                        })}
                      >
                        {nextContext.feedback[0].title}
                      </Link>
                      {nextContext.feedback[0].body.trim() && (
                        <p className="dashboard-feedback-excerpt">
                          {nextContext.feedback[0].body}
                        </p>
                      )}
                    </div>
                  </div>
                )}
              </div>
              <div className="today-featured-preparation">
                {prepControls(upNext)}
                <LessonReadinessPanel
                  lesson={upNext}
                  data={data}
                  now={now}
                  compact
                />
              </div>
              <div className="today-featured-actions">
                <button
                  className="primary"
                  aria-label="Open lesson workspace"
                  onClick={() => navigate(coachLessonLink(upNext))}
                >
                  Open lesson <ArrowRight size={18} aria-hidden="true" />
                </button>
                {noteStudent &&
                  (noteAction ? (
                    <button
                      disabled={openingNote}
                      onClick={() => void openNextNote()}
                    >
                      <FileText size={18} aria-hidden="true" />{" "}
                      {noteAction.label}
                    </button>
                  ) : nextNote.isError ? (
                    <button
                      disabled={nextNote.isFetching}
                      onClick={() => void nextNote.refetch()}
                    >
                      Retry loading notes
                    </button>
                  ) : (
                    <span role="status">Checking lesson notes…</span>
                  ))}
              </div>
            </div>
          ) : (
            <EmptyState
              title="No upcoming lessons"
              detail="Your next scheduled lesson appears here."
            />
          )}
        </Section>
        <Section
          title="Today’s schedule"
          aside={
            <Link className="button-link" to="/coach/bookings">
              View calendar
            </Link>
          }
        >
          <ol className="dashboard-timeline">
            {lessons.map((lesson) => {
              const completed = lesson.status === "completed";
              const isActive =
                !completed &&
                Date.parse(lesson.startsAt) <= now &&
                Date.parse(lesson.endsAt) >= now;
              const isFeatured = lesson.id === featuredLessonId;
              return (
                <li
                  key={lesson.id}
                  className={isFeatured ? "featured" : undefined}
                >
                  <div className="dashboard-timeline-row">
                    <time dateTime={lesson.startsAt}>
                      {formatStudioTime(
                        lesson.startsAt,
                        data.settings.timezone,
                      )}
                    </time>
                    <div>
                      <Link to={coachLessonLink(lesson)}>
                        {studentName(data, lesson.studentId)}
                      </Link>
                      <span>{lesson.topic}</span>
                    </div>
                    <Status
                      tone={
                        isActive
                          ? "warn"
                          : completed || isFeatured
                            ? "good"
                            : "neutral"
                      }
                    >
                      {completed
                        ? "Completed"
                        : isActive
                          ? "In progress"
                          : isFeatured
                            ? "Up next"
                            : "Scheduled"}
                    </Status>
                  </div>
                  <details className="dashboard-lesson-actions">
                    <summary
                      aria-label={`Lesson actions for ${studentName(data, lesson.studentId)} · ${lesson.topic}`}
                    >
                      <span aria-hidden="true">···</span>
                    </summary>
                    <div className="form-actions">
                      <button onClick={() => navigate(coachLessonLink(lesson))}>
                        Open lesson
                      </button>
                      {!completed && (
                        <button onClick={() => setRescheduling(lesson)}>
                          Reschedule
                        </button>
                      )}
                      {!completed && !isSharedLesson(data, lesson) && (
                        <button onClick={() => void complete(lesson)}>
                          Complete
                        </button>
                      )}
                    </div>
                    {!completed && lesson.id !== upNext?.id && (
                      <>
                        {prepControls(lesson)}
                        <LessonReadinessPanel
                          lesson={lesson}
                          data={data}
                          now={now}
                        />
                      </>
                    )}
                  </details>
                </li>
              );
            })}
          </ol>
          {!lessons.length && (
            <p className="dashboard-clear-day">
              <CalendarDays size={17} aria-hidden="true" />
              No lessons today
            </p>
          )}
          <details className="dashboard-lesson-actions">
            <summary>Week preview</summary>
            <div className="table-list">
              {data.lessons
                .filter(
                  (lesson) =>
                    lesson.status === "scheduled" &&
                    Date.parse(lesson.startsAt) >= now &&
                    Date.parse(lesson.startsAt) < now + 7 * 86400000,
                )
                .sort((a, b) => a.startsAt.localeCompare(b.startsAt))
                .map((lesson) => (
                  <button
                    key={lesson.id}
                    onClick={() => navigate(coachLessonLink(lesson))}
                  >
                    {studentName(data, lesson.studentId)} · {lesson.topic} ·{" "}
                    {formatStudioDateTime(
                      lesson.startsAt,
                      data.settings.timezone,
                    )}
                  </button>
                ))}
            </div>
          </details>
        </Section>
        <Section title="Needs attention" marked>
          {attention.length ? (
            <ul className="dashboard-attention">
              {attention.slice(0, 3).map((item) => (
                <li key={item.key}>
                  <span className="dashboard-attention-mark" aria-hidden="true">
                    <FileText size={16} />
                  </span>
                  <div>
                    <strong>{item.title}</strong>
                    <span>{item.detail}</span>
                  </div>
                  <button className="button-link" onClick={item.open}>
                    {item.label}
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState
              title="No actions waiting"
              detail="Lesson follow-ups and review requests appear here."
            />
          )}
          <details
            className="dashboard-queues"
            open={hash === "#verification" || undefined}
          >
            <summary>All studio queues</summary>
            <nav
              className="dashboard-queue-links"
              aria-label="Related studio queues"
            >
              <Link to="/coach/finance">Finance</Link>
              <Link to="/coach/inbox">Communications</Link>
            </nav>
            <Section title="Notes due within 48 hours" marked>
              <div className="workflow-list">
                {notePage.visible.map((lesson) => {
                  const due = new Date(
                      new Date(lesson.endsAt).getTime() + 48 * 60 * 60 * 1000,
                    ),
                    remaining = due.getTime() - Date.now();
                  return (
                    <article
                      className="note-followup-row"
                      key={`note-${lesson.id}`}
                    >
                      <FileText />
                      <div>
                        <strong>
                          {studentName(data, lesson.studentId)} · {lesson.topic}
                        </strong>
                        <small>
                          {remaining > 0
                            ? `${Math.max(1, Math.ceil(remaining / 3_600_000))} hours remaining`
                            : `Overdue since ${formatStudioDateTime(due, data.settings.timezone)}`}
                        </small>
                      </div>
                      <Status
                        tone={
                          remaining <= 0
                            ? "danger"
                            : remaining < 12 * 3_600_000
                              ? "warn"
                              : "neutral"
                        }
                      >
                        {remaining <= 0 ? "overdue" : "due"}
                      </Status>
                      <button
                        onClick={() => navigate(coachLessonLink(lesson, true))}
                      >
                        {lesson.offeringId
                          ? "Open class"
                          : lessonDraft(data, lesson.studentId, lesson.id)
                            ? "Continue draft"
                            : "Write note"}
                      </button>
                    </article>
                  );
                })}
                {!noteFollowups.length && (
                  <EmptyState
                    title="Lesson notes are caught up"
                    detail="A reminder appears here after each lesson and remains until a note is published."
                  />
                )}
              </div>
              {noteFollowups.length > 0 && (
                <ListControls
                  page={notePage.page}
                  pageCount={notePage.pageCount}
                  pageSize={notePage.pageSize}
                  total={notePage.total}
                  onPage={notePage.setPage}
                  onPageSize={notePage.setPageSize}
                  label="note follow-ups"
                />
              )}
            </Section>
            {reviewGroups.length > 0 && (
              <div id="verification">
                <Section title="Verify imported lessons">
                  <div className="table-list">
                    {importPage.visible.map((group) => {
                      const item = group[0];
                      return (
                        <article key={item.id}>
                          <CalendarDays />
                          <div>
                            <strong>
                              {sourceLabel(item.detectedSource)}
                              {group.length > 1
                                ? ` · ${group.length} matching lessons`
                                : " lesson"}
                            </strong>
                            <small>
                              {importSummary(item)} ·{" "}
                              {item.studentId
                                ? `suggested: ${studentName(data, item.studentId)} · `
                                : "student not matched · "}
                              {Math.round(item.confidence * 100)}% confidence
                              {item.matchedBy ? ` by ${item.matchedBy}` : ""}
                            </small>
                          </div>
                          <Status tone="warn">needs decision</Status>
                          <button onClick={() => setReviewing(item)}>
                            Verify
                          </button>
                        </article>
                      );
                    })}
                  </div>
                  <ListControls
                    page={importPage.page}
                    pageCount={importPage.pageCount}
                    pageSize={importPage.pageSize}
                    total={importPage.total}
                    onPage={importPage.setPage}
                    onPageSize={importPage.setPageSize}
                    label="import groups"
                  />
                </Section>
              </div>
            )}
            {(pendingMaterials.length > 0 ||
              pendingActorPages.length > 0 ||
              helpRequests.length > 0 ||
              bookingAttention.length > 0) && (
              <Section title="Approve & resolve" marked>
                <div className="table-list">
                  {pendingMaterials.map((item) => (
                    <article key={`material-${item.id}`}>
                      <FolderOpen />
                      <div>
                        <strong>Review {item.title}</strong>
                        <small>
                          {studentName(data, item.studentId)} · actor material
                        </small>
                      </div>
                      <Status tone="warn">approval</Status>
                      <button
                        onClick={() =>
                          navigate(
                            recordLink("coach", {
                              kind: "resource",
                              id: item.resourceId || item.id,
                              studentId: item.studentId,
                            }),
                          )
                        }
                      >
                        Review
                      </button>
                    </article>
                  ))}
                  {pendingActorPages.map((item) => (
                    <article key={`actor-${item.id}`}>
                      <UserRound />
                      <div>
                        <strong>Review {item.displayName}’s actor page</strong>
                        <small>Requested by the student</small>
                      </div>
                      <Status tone="warn">approval</Status>
                      <button
                        onClick={() =>
                          navigate(
                            `/coach/students/${item.studentId}/actor-page`,
                          )
                        }
                      >
                        Review
                      </button>
                    </article>
                  ))}
                  {helpRequests.map((item) => (
                    <article key={`help-${item.id}`}>
                      <CheckCircle2 />
                      <div>
                        <strong>
                          {studentName(data, item.studentId)} asked for help
                        </strong>
                        <small>{item.title}</small>
                      </div>
                      <Status tone="warn">reply</Status>
                      <button
                        onClick={() =>
                          navigate(
                            item.lessonId
                              ? `/coach/students/${item.studentId}/lessons/${item.lessonId}#practice-${item.id}`
                              : `/coach/students/${item.studentId}/work#practice-${item.id}`,
                          )
                        }
                      >
                        Open work
                      </button>
                    </article>
                  ))}
                  {bookingAttention.map((item) => (
                    <article key={`booking-${item.id}`}>
                      <CalendarDays />
                      <div>
                        <strong>
                          {item.guestName} · {item.reference}
                        </strong>
                        <small>
                          Booking or integration delivery needs attention
                        </small>
                      </div>
                      <Status tone="warn">resolve</Status>
                      <button
                        onClick={() =>
                          navigate(
                            recordLink("coach", {
                              kind: "booking",
                              id: item.id,
                              studentId: item.studentId,
                            }),
                          )
                        }
                      >
                        Open
                      </button>
                    </article>
                  ))}
                </div>
              </Section>
            )}
          </details>
        </Section>
      </div>
      {reviewing && (
        <ImportReviewDialog
          item={reviewing}
          similarCount={
            reviewGroups.find((group) =>
              group.some((entry) => entry.id === reviewing.id),
            )?.length || 1
          }
          data={data}
          onClose={() => setReviewing(undefined)}
          onReviewed={reviewed}
        />
      )}
      {rescheduling && (
        <Dialog
          title="Reschedule upcoming lesson"
          description={`${studentName(data, rescheduling.studentId)} · ${rescheduling.topic}`}
          onClose={() => !rescheduleBusy && setRescheduling(undefined)}
        >
          <RescheduleLessonForm
            lesson={rescheduling}
            studentName={studentName(data, rescheduling.studentId)}
            timezone={data.settings.timezone}
            cancellationWindowHours={
              data.settings.bookingDefaults.cancellationWindowHours
            }
            busy={rescheduleBusy}
            onCheckConflicts={(startsAt, endsAt) =>
              isDemo
                ? Promise.resolve(
                    localSchedulingConflicts(
                      data.lessons,
                      rescheduling,
                      startsAt,
                      endsAt,
                    ),
                  )
                : checkSchedulingConflicts(startsAt, endsAt, rescheduling.id)
            }
            onCancel={() => setRescheduling(undefined)}
            onSubmit={reschedule}
          />
        </Dialog>
      )}
    </>
  );
}

function importSummary(item: IntegrationImport) {
  const payload = item.payload || {},
    headers = (payload.headers || {}) as Record<string, string>;
  return String(
    payload.summary ||
      headers.subject ||
      payload.snippet ||
      sourceLabel(item.detectedSource),
  );
}

function importEmail(item: IntegrationImport, data: StudioSnapshot) {
  const payload = item.payload || {},
    attendees = Array.isArray(payload.attendees) ? payload.attendees : [];
  const attendeeEmails = attendees.map((attendee) =>
    String((attendee as Record<string, unknown>).email || ""),
  );
  const textEmails =
    JSON.stringify(payload).match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi) ||
    [];
  const matches = [...attendeeEmails, ...textEmails].filter(Boolean);
  const coachEmails = new Set(
    [data.settings.contactEmail, ...(data.settings.coachEmails || [])].map(
      (email) => email.toLowerCase(),
    ),
  );
  return (
    matches.find((email) => {
      const normalized = email.toLowerCase();
      return (
        !coachEmails.has(normalized) &&
        !normalized.endsWith("@google.com") &&
        !normalized.includes("calendar-notification") &&
        !normalized.includes("noreply")
      );
    }) || ""
  );
}

function ImportReviewDialog({
  item,
  similarCount,
  data,
  onClose,
  onReviewed,
}: {
  item: IntegrationImport;
  similarCount: number;
  data: StudioSnapshot;
  onClose: () => void;
  onReviewed: () => Promise<void>;
}) {
  const candidate = (item.payload?.candidate || {
      startsAt: (item.payload?.start as { dateTime?: string })?.dateTime,
      endsAt: (item.payload?.end as { dateTime?: string })?.dateTime,
      locationLabel: item.payload?.location,
    }) as {
      startsAt?: string;
      endsAt?: string;
      locationLabel?: string;
    },
    [mode, setMode] = useState<"existing" | "create">(
      item.studentId ||
        ["cancellation", "reschedule"].includes(
          String(item.payload?.changeType),
        )
        ? "existing"
        : "create",
    ),
    [studentId, setStudentId] = useState(item.studentId || ""),
    [name, setName] = useState(""),
    [email, setEmail] = useState(importEmail(item, data)),
    [merge, setMerge] = useState(false),
    [lessonId, setLessonId] = useState(item.lessonId || ""),
    [note, setNote] = useState(""),
    [saving, setSaving] = useState(false),
    [error, setError] = useState("");
  const isChange = ["cancellation", "reschedule"].includes(
    String(item.payload?.changeType),
  );
  const reviewedRows = data.integrationImports
    .filter(
      (row) =>
        row.status === "needs_review" &&
        row.detectedSource === item.detectedSource &&
        importSummary(row) === importSummary(item) &&
        !staleReviewPayload(row.payload),
    )
    .map((row) => ({ id: row.id, updatedAt: row.updatedAt }));
  const selectedLesson = data.lessons.find(
    (lesson) => lesson.id === lessonId && lesson.studentId === studentId,
  );
  const retryKeys = useRef(new Map<string, string>());
  const reviewCommand = (payload: Record<string, unknown>) => {
    const signature = JSON.stringify(payload);
    const key = retryKeys.current.get(signature) || crypto.randomUUID();
    retryKeys.current.set(signature, key);
    return studioCommand("integrations", {
      command: "review_import",
      entityId: item.id,
      expectedVersion: 0,
      idempotencyKey: key,
      payload,
      reason: "Coach reviewed provider lesson",
    });
  };
  const saveReview = async (action: "ignore" | "existing" | "create") => {
    if (saving) return;
    setSaving(true);
    setError("");
    try {
      const selection =
        action === "ignore"
          ? {}
          : {
              lessonId: isChange ? selectedLesson?.id : undefined,
              lessonVersion: isChange ? selectedLesson?.version : undefined,
              studentId: action === "existing" ? studentId : undefined,
              fullName: action === "create" ? name : undefined,
              email: action === "create" ? email : undefined,
              mergeStudentId:
                merge && item.studentId && item.studentId !== studentId
                  ? item.studentId
                  : undefined,
            };
      await reviewCommand({
        action,
        applySimilar: !isChange && similarCount > 1,
        reviewRows: isChange
          ? [{ id: item.id, updatedAt: item.updatedAt }]
          : reviewedRows,
        ...selection,
        note,
      });
      await onReviewed();
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : action === "ignore"
            ? "The provider item could not be ignored."
            : "The lesson could not be verified.",
      );
    } finally {
      setSaving(false);
    }
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void saveReview(mode);
  };
  return (
    <Dialog
      title="Verify imported lesson"
      description={`${sourceLabel(item.detectedSource)} · ${importSummary(item)}${similarCount > 1 ? ` · ${similarCount} matching occurrences` : ""}`}
      onClose={onClose}
      closeDisabled={saving}
    >
      <form className="workflow-form" onSubmit={submit} aria-busy={saving}>
        {error && (
          <p className="inline-error" role="alert">
            {error}
          </p>
        )}
        {candidate.startsAt && (
          <div className="import-evidence full">
            <strong>Lesson detected</strong>
            <span>
              {formatStudioDateTime(candidate.startsAt, data.settings.timezone)}{" "}
              –{" "}
              {candidate.endsAt
                ? formatStudioTime(candidate.endsAt, data.settings.timezone)
                : "end time unavailable"}
            </span>
            <small>{candidate.locationLabel || "Provider booking"}</small>
          </div>
        )}
        <p className="full">
          Confirming creates or links this lesson in the selected student
          profile. It verifies the source, identity and schedule. Attendance and
          financial coverage remain separate; confirm the actual outcome in the
          lesson workspace.
        </p>
        {isChange && (
          <label className="full">
            Existing lesson to{" "}
            {item.payload?.changeType === "cancellation"
              ? "cancel"
              : "reschedule"}
            <select
              required
              value={lessonId}
              onChange={(event) => setLessonId(event.target.value)}
            >
              <option value="">Choose the exact occurrence</option>
              {data.lessons
                .filter(
                  (lesson) =>
                    lesson.studentId === studentId &&
                    lesson.status === "scheduled",
                )
                .map((lesson) => (
                  <option key={lesson.id} value={lesson.id}>
                    {lesson.topic} ·{" "}
                    {formatStudioDateTime(
                      lesson.startsAt,
                      data.settings.timezone,
                    )}
                  </option>
                ))}
            </select>
            <small>
              Only this occurrence changes. Shared booking and payment
              safeguards still apply.
            </small>
          </label>
        )}
        <fieldset className="settings-list full import-student-mode">
          <legend>Student record</legend>
          <label className="check-row" htmlFor="import-existing">
            <input
              type="radio"
              name="student-mode"
              id="import-existing"
              checked={mode === "existing"}
              onChange={() => setMode("existing")}
              aria-labelledby="existing-title"
              aria-describedby="existing-detail"
            />
            <span>
              <strong id="existing-title">Link an existing student</strong>
              <small id="existing-detail">
                Use one current record and avoid a duplicate.
              </small>
            </span>
          </label>
          <label className="check-row" htmlFor="import-create">
            <input
              type="radio"
              name="student-mode"
              id="import-create"
              disabled={isChange}
              checked={mode === "create"}
              onChange={() => setMode("create")}
              aria-labelledby="create-title"
              aria-describedby="create-detail"
            />
            <span>
              <strong id="create-title">Create an interested student</strong>
              <small id="create-detail">
                Save a new lead from this provider signal.
              </small>
            </span>
          </label>
        </fieldset>
        {mode === "existing" ? (
          <>
            <label className="full">
              Student
              <select
                required
                value={studentId}
                onChange={(event) => {
                  setStudentId(event.target.value);
                  setLessonId("");
                  setMerge(false);
                }}
              >
                <option value="">Choose a student</option>
                {[...data.students]
                  .sort((a, b) => a.fullName.localeCompare(b.fullName))
                  .map((student) => (
                    <option key={student.id} value={student.id}>
                      {student.fullName} ·{" "}
                      {student.email || student.guardianEmail || "no email"}
                    </option>
                  ))}
              </select>
            </label>
            {item.studentId && studentId && item.studentId !== studentId && (
              <label className="check-row full">
                <input
                  type="checkbox"
                  checked={merge}
                  onChange={(event) => setMerge(event.target.checked)}
                />
                <span>
                  <strong>
                    Merge {studentName(data, item.studentId)} into this record
                  </strong>
                  <small>
                    Lessons, notes, materials, payments, relationships, and
                    portal access move to the selected student.
                  </small>
                </span>
              </label>
            )}
          </>
        ) : (
          <>
            <label>
              Full name
              <input
                required
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            </label>
            <label>
              Email
              <input
                type="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
              />
            </label>
          </>
        )}
        <label className="full">
          Verification note (optional)
          <input
            value={note}
            onChange={(event) => setNote(event.target.value)}
            placeholder="What you checked or corrected"
          />
        </label>
        <div className="form-actions full">
          <button
            type="button"
            disabled={saving}
            onClick={() => void saveReview("ignore")}
          >
            Ignore{similarCount > 1 ? ` ${similarCount} signals` : " signal"}
          </button>
          <button type="button" disabled={saving} onClick={onClose}>
            Cancel
          </button>
          <button className="primary" disabled={saving} aria-busy={saving}>
            {saving
              ? "Saving…"
              : mode === "create"
                ? `Create & attach lesson${similarCount > 1 ? `s (${similarCount})` : ""}`
                : `Confirm student & lesson${similarCount > 1 ? `s (${similarCount})` : ""}`}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
