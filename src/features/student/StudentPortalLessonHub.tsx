import {LessonArrival} from "../../components/ArrivalDetails";
import { lessonPaymentPath } from "../../domain/lessonPaymentLink";
import { hasRecurringPackageOffer } from "../../domain/packagePresentation";
import { useLessonAutopayOptions } from "./useLessonAutopayOptions";
import { useDirectLessonOptions } from "./useDirectLessonOptions";
import { LessonFiles } from "../library/LessonFiles";
import {
  useUrlValue,
  useUrlNumber,
  useWorkspaceNavigation,
} from "../../hooks/useWorkspaceLocation";
import { ResourceBrowser } from "../library/ResourceBrowser";
import { recordLink } from "../../app/recordLinks";
import { useQueryClient } from "@tanstack/react-query";
import DOMPurify from "dompurify";
import {
  CalendarDays,
  CheckSquare,
  FileText,
  FolderOpen,
  MessageSquare,
  ShieldCheck,
  Video,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Link, Navigate, useParams, useSearchParams } from "react-router-dom";
import { AssignmentActivity } from "../../components/AssignmentActivity";
import "../../components/IdentityActions.css";
import {
  Dialog,
  EmptyState,
  ListControls,
  Section,
  Status,
  usePagedList,
} from "../../components/Primitives";
import { studioCommand } from "../../data/bookingCommands";
import { portalPageSize, shouldShowPagination } from "../../data/pagination";
import { mapNoteRow } from "../../data/studioMappers";
import { selectLessonDelivery } from "../../domain/lessonExperience";
import {
  trainingArrangement,
  trainingPaymentLabel,
} from "../../domain/trainingArrangement";
import {
  formatStudioDate,
  formatStudioDateTime,
} from "../../domain/presentation";
import { usePaginatedStudioRows } from "../../hooks/usePaginatedStudioRows";
import {
  invalidateStudioDomains,
  queryLayerV2Enabled,
} from "../../hooks/useStudio";
import { useStudioStore } from "../../state/StudioStore";

import { type Snapshot } from "./StudentPortal.shared";
import {
  coachingContext,
  portalContextLink,
} from "../../domain/coachingContext";
import { RecordUnavailable } from "../../components/RecordRoute";

export function StudentNotes({
  data,
  isDemo,
}: {
  data: Snapshot;
  isDemo: boolean;
}) {
  const [, setParams] = useSearchParams();
  const closeNote = () =>
    setParams((current) => {
      const next = new URLSearchParams(current);
      next.delete("note");
      next.delete("lesson");
      return next;
    });
  const [query, setQuery] = useUrlValue("q"),
    [selectedLessonId, setSelectedLessonId] = useUrlValue("lesson"),
    [selectedNote, setSelectedNote] = useUrlValue("note");
  const [serverPage, setServerPage] = useUrlNumber("page", 1);
  const [serverPageSize, setServerPageSize] = useUrlNumber(
    "pageSize",
    portalPageSize,
    100,
  );
  const serverPaging = queryLayerV2Enabled && !isDemo;
  const remoteNotes = usePaginatedStudioRows(
    {
      domain: "work",
      table: "notes",
      page: serverPage,
      pageSize: serverPageSize,
      search: query.trim() ? { column: "title", value: query } : undefined,
      filters: { status: "published", student_id: data.students[0]?.id },
      sort: { column: "updated_at", ascending: false },
    },
    serverPaging,
  );

  const exactQuery = usePaginatedStudioRows(
    {
      domain: "work",
      table: "notes",
      page: 1,
      pageSize: 1,
      filters: {
        id: selectedNote,
        status: "published",
        student_id: data.students[0]?.id,
      },
    },
    serverPaging && !!selectedNote,
  );
  const exactNote = serverPaging
    ? (exactQuery.data?.items || []).map(mapNoteRow)[0]
    : data.notes.find(
        (n) =>
          n.id === selectedNote &&
          n.status === "published" &&
          n.studentId === data.students[0]?.id,
      );
  const notes = serverPaging
    ? (remoteNotes.data?.items ?? []).map((row) => mapNoteRow(row))
    : data.notes.filter(
        (note) =>
          note.status === "published" &&
          note.studentId === data.students[0]?.id,
      );
  const filtered = notes
    .filter((note) =>
      [note.title, note.body, note.category, ...(note.tags ?? [])]
        .join(" ")
        .toLowerCase()
        .includes(query.toLowerCase()),
    )
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const groups = Object.values(
    filtered.reduce<
      Record<
        string,
        { lessonId: string; notes: Snapshot["notes"]; updatedAt: string }
      >
    >((result, note) => {
      const key = note.lessonId || `general-${note.id}`;
      const group = result[key] || {
        lessonId: note.lessonId,
        notes: [],
        updatedAt: note.updatedAt,
      };
      group.notes.push(note);
      if (note.updatedAt > group.updatedAt) group.updatedAt = note.updatedAt;
      result[key] = group;
      return result;
    }, {}),
  ).sort((a, b) => {
    const aDate =
      data.lessons.find((item) => item.id === a.lessonId)?.startsAt ||
      a.updatedAt;
    const bDate =
      data.lessons.find((item) => item.id === b.lessonId)?.startsAt ||
      b.updatedAt;
    return bDate.localeCompare(aDate);
  });
  const localPage = usePagedList(groups, portalPageSize);
  const page = serverPaging
    ? {
        visible: groups,
        page: serverPage,
        setPage: setServerPage,
        pageSize: serverPageSize,
        setPageSize: setServerPageSize,
        pageCount: Math.max(
          1,
          Math.ceil((remoteNotes.data?.total ?? 0) / serverPageSize),
        ),
        total: remoteNotes.data?.total ?? 0,
      }
    : localPage;
  const selected = exactNote
    ? {
        lessonId: exactNote.lessonId,
        updatedAt: exactNote.updatedAt,
        notes: [exactNote],
      }
    : selectedLessonId
      ? groups.find((group) => group.lessonId === selectedLessonId)
      : undefined;
  return (
    <div>
      <h2 id="student-notes-title">Published lesson notes</h2>
      <section className="section marked" aria-labelledby="student-notes-title">
        <div className="library-toolbar">
          <label>
            <FileText />
            <input
              aria-label="Search notes"
              placeholder="Search your notes…"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
        </div>
        {shouldShowPagination(page.total, page.pageSize) && (
          <ListControls
            page={page.page}
            pageCount={page.pageCount}
            pageSize={page.pageSize}
            total={page.total}
            onPage={page.setPage}
            onPageSize={page.setPageSize}
            label="notes"
          />
        )}
        <div className="lesson-note-index">
          {page.visible.map((group) => {
            const lesson = data.lessons.find(
              (item) => item.id === group.lessonId,
            );
            return (
              <button
                type="button"
                key={group.lessonId || group.notes[0].id}
                onClick={() => {
                  if (group.lessonId) setSelectedLessonId(group.lessonId);
                  else setSelectedNote(group.notes[0].id);
                }}
              >
                <CalendarDays aria-hidden="true" />
                <span>
                  <strong>{group.notes[0].title}</strong>
                  <small>
                    {lesson
                      ? formatStudioDate(
                          lesson.startsAt,
                          data.settings.timezone,
                        ) +
                        " · " +
                        lesson.topic
                      : "General coaching"}{" "}
                    · {group.notes.length}{" "}
                    {group.notes.length === 1 ? "note" : "notes"}
                  </small>
                </span>
                <Status tone="good">published</Status>
              </button>
            );
          })}
          {!page.total && (
            <EmptyState
              title="No published notes yet"
              detail="Notes appear here as soon as your coach publishes them."
            />
          )}
        </div>
        {selected && (
          <Dialog
            title={
              data.lessons.find((item) => item.id === selected.lessonId)
                ?.topic || "Coaching notes"
            }
            description={
              selected.lessonId
                ? formatStudioDateTime(
                    data.lessons.find((item) => item.id === selected.lessonId)
                      ?.startsAt || selected.updatedAt,
                    data.settings.timezone,
                  )
                : "General coaching note"
            }
            onClose={closeNote}
          >
            <div className="lesson-note-stack">
              {selected.notes.map((note) => (
                <article key={note.id}>
                  <strong>{note.title}</strong>
                  {note.bodyHtml ? (
                    <div
                      className="published-note-body"
                      dangerouslySetInnerHTML={{
                        __html: DOMPurify.sanitize(note.bodyHtml),
                      }}
                    />
                  ) : (
                    <p>{note.body}</p>
                  )}
                </article>
              ))}
            </div>
            <div className="form-actions">
              {selected.lessonId && (
                <Link
                  className="button-link"
                  to={portalContextLink(
                    `/portal/lessons/${selected.lessonId}`,
                    data.students[0].id,
                  )}
                >
                  Open lesson workspace
                </Link>
              )}
              <button type="button" onClick={closeNote}>
                Close
              </button>
            </div>
          </Dialog>
        )}
      </section>
    </div>
  );
}

export function LessonHub({
  data,
  isDemo,
  showFinance,
  showPaymentStatus = showFinance,
  showWork = true,
  showSchedule = true,
}: {
  data: Snapshot;
  isDemo: boolean;
  showFinance: boolean;
  showPaymentStatus?: boolean;
  showWork?: boolean;
  showSchedule?: boolean;
}) {
  const { lessonId = "" } = useParams();
  const workspace = useWorkspaceNavigation(
    "/portal/bookings?student=" +
      encodeURIComponent(data.students[0]?.id || ""),
  );
  const lesson = data.lessons.find((item) => item.id === lessonId);
  const selectedStudent = data.students[0];
  const autopay = useLessonAutopayOptions(
    data,
    selectedStudent?.id ?? "",
    isDemo,
    showFinance,
  );
  const context = selectedStudent && coachingContext(data, selectedStudent.id);
  const lessonVisible = !!context?.lessons.some((item) => item.id === lessonId);
  const direct = useDirectLessonOptions(
    selectedStudent?.id ?? "",
    [],
    !isDemo &&
      showFinance &&
      lessonVisible &&
      !!lesson &&
      !lesson.invoiceId &&
      ["due", "partially_paid"].includes(lesson.paymentStatus ?? ""),
    lessonId,
  );
  const store = useStudioStore();
  const queryClient = useQueryClient();
  const [attaching, setAttaching] = useState(false);
  const [assignmentBusy, setAssignmentBusy] = useState("");
  const [notice, setNotice] = useState("");
  const [delivery, setDelivery] = useState<{
    calendar?: { status: string; lastError?: string };
    email?: { status: string; event_key: string }[];
    correlationId?: string;
  }>();
  useEffect(() => {
    if (isDemo || !showSchedule || !lesson || !lessonVisible) return;
    let active = true;
    setDelivery(undefined);
    const load = async () => {
      const { supabase } = await import("../../lib/supabase");
      const token = (await supabase?.auth.getSession())?.data.session
        ?.access_token;
      if (!token) return;
      const response = await fetch(
        `/api/v2/portal/lessons/${encodeURIComponent(lessonId)}/delivery`,
        { headers: { Authorization: `Bearer ${token}` } },
      );
      if (response.ok && active) setDelivery(await response.json());
    };
    void load();
    const timer = window.setInterval(() => void load(), 5000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [lessonId, isDemo, showSchedule, lesson?.id, lessonVisible]);
  if (!lesson || !context || !showSchedule || !lessonVisible)
    return (
      <RecordUnavailable
        fallback={portalContextLink("/portal", selectedStudent?.id || "")}
      />
    );
  const deliveryPresentation = selectLessonDelivery(lesson, {
    calendarStatus: delivery?.calendar?.status,
  });
  const notes = data.notes.filter(
    (item) =>
      showWork &&
      item.studentId === selectedStudent.id &&
      item.status === "published" &&
      item.lessonId === lesson.id,
  );
  const assignments = data.assignments.filter(
    (item) =>
      showWork &&
      item.studentId === selectedStudent.id &&
      item.lessonId === lesson.id,
  );
  const offering = data.serviceOfferings.find(
    (item) => item.id === lesson.offeringId,
  );
  const student = selectedStudent;
  const occurrence = trainingArrangement(data, student.id).occurrences.find(
    (item) => item.lesson.id === lesson.id,
  );
  const payment = occurrence?.payment ?? "review";
  const directBalance = direct.data?.items.find(
    (item) => item.lessonId === lesson.id,
  );
  const canPay =
    showFinance &&
    ["scheduled", "completed"].includes(lesson.status) &&
    payment === "unpaid" &&
    Boolean(
      lesson.invoiceId ||
      directBalance ||
      (direct.data?.enabled !== true &&
        data.settings.bookingDefaults.allowLearnerLessonInvoices &&
        lesson.serviceId &&
        lesson.priceMinor),
    );
  const updateAssignment = async (
    assignment: Snapshot["assignments"][number],
    command: "complete" | "help",
  ) => {
    if (assignmentBusy) return;
    setAssignmentBusy(assignment.id);
    try {
      if (isDemo)
        store.transact((draft) => {
          const current = draft.assignments.find(
            (item) => item.id === assignment.id,
          );
          if (!current) return;
          if (command === "complete") current.status = "completed";
          else current.helpRequested = true;
          current.version += 1;
          current.updatedAt = new Date().toISOString();
        });
      else {
        await studioCommand("work", {
          command,
          entityId: assignment.id,
          expectedVersion: assignment.version,
          reason:
            command === "complete"
              ? "Student completed lesson practice"
              : "Student requested help from lesson workspace",
        });
        await invalidateStudioDomains(queryClient, ["work"]);
      }
      setNotice(
        command === "complete"
          ? "Assignment completed and moved to your archive."
          : "Your coach will see this help request in Today.",
      );
    } catch (reason) {
      setNotice(
        reason instanceof Error
          ? reason.message
          : "Assignment could not be updated.",
      );
    } finally {
      setAssignmentBusy("");
    }
  };
  const saveLessonAssignment = async (
    assignment: Snapshot["assignments"][number],
    responses: Record<string, unknown>,
  ) => {
    if (assignmentBusy) return;
    setAssignmentBusy(assignment.id);
    try {
      if (isDemo)
        store.transact((draft) => {
          const current = draft.assignments.find(
            (item) => item.id === assignment.id,
          );
          if (!current) return;
          current.responses = responses;
          current.status =
            current.status === "assigned" ? "in_progress" : current.status;
          current.progress = Math.max(current.progress || 0, 25);
          current.version += 1;
          current.updatedAt = new Date().toISOString();
        });
      else {
        await studioCommand("work", {
          command: "save_response",
          entityId: assignment.id,
          expectedVersion: assignment.version,
          payload: {
            responses,
            progress: Math.max(assignment.progress || 0, 25),
          },
          reason: "Student saved lesson assignment progress",
        });
        await invalidateStudioDomains(queryClient, ["work"]);
      }
      setNotice("Assignment progress saved.");
    } catch (reason) {
      setNotice(
        reason instanceof Error
          ? reason.message
          : "Assignment progress could not be saved.",
      );
      throw reason;
    } finally {
      setAssignmentBusy("");
    }
  };
  return (
    <div className="student-page lesson-hub">
      <header className="student-header lesson-hub-header">
        <div>
          <button className="text-link" onClick={workspace.back}>
            ‹ Back
          </button>
          <h1>{lesson.topic}</h1>
          {showPaymentStatus && (
            <Status tone={payment === "paid" ? "good" : "warn"}>
              {trainingPaymentLabel[payment]}
            </Status>
          )}
          <p>
            {formatStudioDateTime(lesson.startsAt, data.settings.timezone)} ·{" "}
            {lesson.locationLabel}
          </p>
        </div>
        <div className="lesson-immediate-actions">
<LessonArrival lesson={lesson} student={student.id}/>
          {showWork && (
            <Link
              className="button-link"
              to={portalContextLink("/portal/inbox", student.id)}
              state={workspace.returnState()}
            >
              <MessageSquare />
              Message coach
            </Link>
          )}
          {lesson.joinUrl && deliveryPresentation.state === "available" && (
            <a
              className="button-link primary"
              href={lesson.joinUrl}
              target="_blank"
              rel="noreferrer"
            >
              <Video />
              {deliveryPresentation.actionLabel}
            </a>
          )}
          <Link
            className="button-link"
            to={portalContextLink("/portal/bookings", student.id)}
          >
            <CalendarDays />
            Manage schedule
          </Link>
          {canPay && (
            <Link
              className="button-link primary"
              to={lessonPaymentPath(student.id, lesson.id)}
              state={workspace.returnState()}
            >
              {directBalance ? "Pay now" : "Pay for my lesson"}
            </Link>
          )}
          {showFinance &&
            (autopay ||
              hasRecurringPackageOffer(
                data.packageDefinitions,
                data.packageBillingOptions,
              )) && (
              <Link
                className="button-link"
                to={portalContextLink(
                  `/portal/payments?recurring=arrangements&lesson=${encodeURIComponent(lesson.id)}`,
                  student.id,
                )}
              >
                Make Recurring
              </Link>
            )}
        </div>
      </header>
      {notice && <p className="portal-notice">{notice}</p>}
      {(lesson.locationType === "virtual" ||
        lesson.meetingProvider === "google_meet") && (
        <details className="lesson-delivery-receipt" role="status">
          <summary>
            <ShieldCheck />
            <strong>{deliveryPresentation.label}</strong>
          </summary>
          <div>
            <small>{deliveryPresentation.detail}</small>
          </div>
        </details>
      )}
      {offering && (
        <Section title="Class information" marked>
          {offering.description && <p>{offering.description}</p>}
          <div className="student-quick-actions">
            {(offering.meetingUrl || lesson.joinUrl) && (
              <a
                className="button-link primary"
                href={offering.meetingUrl || lesson.joinUrl}
                target="_blank"
                rel="noreferrer"
              >
                <Video />
                Open Google Meet
              </a>
            )}
            {showWork &&
              offering.resourceLinks?.map((resource) => (
                <a
                  className="button-link"
                  key={`${resource.label}-${resource.url}`}
                  href={resource.url}
                  target="_blank"
                  rel="noreferrer"
                >
                  <FolderOpen />
                  {resource.label}
                </a>
              ))}
          </div>
        </Section>
      )}
      {showWork && (
        <section
          className="lesson-work-surface"
          aria-labelledby="lesson-work-title"
        >
          <h2 id="lesson-work-title">Lesson work</h2>
          {!notes.length && context.feedback[0] && (
            <Link
              className="button-link"
              to={recordLink(data.role, {
                kind: "note",
                id: context.feedback[0].id,
                studentId: student.id,
              })}
            >
              Recent feedback · {context.feedback[0].title}
            </Link>
          )}
          {student.focusArea && (
            <p>
              <strong>Coaching focus</strong> · {student.focusArea}
            </p>
          )}
          <Link
            className="button-link"
            to={portalContextLink("/portal/work", student.id)}
          >
            All current work &amp; feedback
          </Link>
          <div className="lesson-hub-grid">
            <Section title="Coach notes" marked>
              <div className="note-cards">
                {notes.map((note) => (
                  <article key={note.id}>
                    <details className="disclosure-section">
                      <summary>Read {note.title}</summary>
                      {note.bodyHtml ? (
                        <div
                          className="published-note-body"
                          dangerouslySetInnerHTML={{
                            __html: DOMPurify.sanitize(note.bodyHtml),
                          }}
                        />
                      ) : (
                        <p>{note.body}</p>
                      )}
                    </details>
                  </article>
                ))}
                {!notes.length && (
                  <EmptyState
                    title="No published note yet"
                    detail="Your coach’s lesson note will appear here."
                  />
                )}
              </div>
            </Section>
            <Section
              title="Homework"
              aside={
                <Link
                  className="button-link"
                  to={portalContextLink(
                    "/portal/work?view=scripts&fromLesson=" +
                      encodeURIComponent(lesson.id),
                    student.id,
                  )}
                >
                  Current script
                </Link>
              }
            >
              <div className="table-list">
                {assignments.map((item) => (
                  <article key={item.id} className="assignment-card">
                    <header>
                      <CheckSquare />
                      <div>
                        <strong>{item.title}</strong>
                        <small>
                          {item.dueAt
                            ? `Due ${formatStudioDate(item.dueAt, data.settings.timezone)}`
                            : "Attached to this lesson"}
                        </small>
                      </div>
                      <Status
                        tone={item.status === "completed" ? "good" : "neutral"}
                      >
                        {item.status.replaceAll("_", " ")}
                      </Status>
                    </header>
                    <Link
                      className="button-link assignment-lesson-link"
                      to={portalContextLink(
                        `/portal/work?practice=${encodeURIComponent(item.id)}`,
                        student.id,
                      )}
                      state={workspace.returnState()}
                    >
                      Open assignment
                    </Link>
                    <AssignmentActivity
                      attachmentStudioId={isDemo ? undefined : data.studioId}
                      readOnly={data.role === "guardian"}
                      assignment={item}
                      busy={assignmentBusy === item.id}
                      onSave={(responses) =>
                        saveLessonAssignment(item, responses)
                      }
                      onComplete={() => void updateAssignment(item, "complete")}
                      onHelp={() => void updateAssignment(item, "help")}
                    />
                  </article>
                ))}
                {!assignments.length && (
                  <EmptyState
                    title="No practice attached"
                    detail="Assignments connected to this lesson appear here."
                  />
                )}
              </div>
            </Section>
            <ResourceBrowser
              data={data}
              isDemo={isDemo}
              studentId={student.id}
              lessonId={lesson.id}
              catalog={false}
              showActions={false}
              excludeScripts
              title="Lesson files"
              primaryAction={
                data.role === "student" && (
                  <button
                    className="primary"
                    type="button"
                    onClick={() => setAttaching(true)}
                  >
                    Attach files
                  </button>
                )
              }
            />
            {attaching && (
              <LessonFiles
                data={data}
                isDemo={isDemo}
                studentId={student.id}
                lessonId={lesson.id}
                onClose={() => setAttaching(false)}
              />
            )}
          </div>
        </section>
      )}
      <details className="lesson-admin-details">
        <summary>Administrative details</summary>
        <dl>
          <div>
            <dt>Status</dt>
            <dd>{lesson.status.replaceAll("_", " ")}</dd>
          </div>
          <div>
            <dt>Source</dt>
            <dd>{(lesson.sourceProvider || "studio").replaceAll("_", " ")}</dd>
          </div>
          <div>
            <dt>Recurrence</dt>
            <dd>{lesson.seriesId ? "Recurring lesson" : "One-time lesson"}</dd>
          </div>
        </dl>
      </details>
    </div>
  );
}
