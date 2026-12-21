import { UserRound } from "lucide-react";
import { StudentInformation } from "./StudentInformation";
import { StudentContextLinks } from "./StudentWorkspaceContext";
import { ContextPhoto } from "../../components/ContextPhoto";
import "./StudentDirectory.css";
import { workSectionSearch } from "../../hooks/useWorkView";
import {
  useWorkspaceNavigation,
  useWorkspaceReturnFocus,
} from "../../hooks/useWorkspaceLocation";
import type { ComponentProps } from "react";
import { RecordUnavailable } from "../../components/RecordRoute";
import { WritingArea } from "../../components/WritingArea";
import { useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  Mail,
  MessageSquare,
  MoreHorizontal,
  Plus,
  RotateCcw,
  Trash2,
} from "lucide-react";
import {
  lazy,
  Suspense,
  useEffect,
  useState,
  useSyncExternalStore,
} from "react";
import {
  Link,
  Navigate,
  Route,
  Routes,
  useLocation,
  useNavigate,
  useParams,
} from "react-router-dom";
import { Dialog, Drawer, Status } from "../../components/Primitives";
import { studioCommand } from "../../data/bookingCommands";
import { coachingContext, lessonDraft } from "../../domain/coachingContext";
import { uploadStudioFile } from "../../data/uploads";
import { AddResourceFlow } from "../library/ResourceBrowser";
import type {
  Assignment,
  Lesson,
  Material,
  Note,
  Student,
} from "../../domain/model";
import { formatStudioDateTime } from "../../domain/presentation";
import { invalidateStudioDomains, useStudioRoute } from "../../hooks/useStudio";
import { useStudioMutation } from "../../hooks/useStudioMutation";
import { useStudioStore } from "../../state/StudioStore";

import {
  belongsToStudent,
  now,
  uid,
  useStudentWorkspaceSummary,
} from "./StudentWorkspace.shared";
import { scheduleStudentBookingHref } from "./BookingCenter.shared";
import { studentWorkspaceDomains } from "./routeDomains";
type NoteEditor = typeof import("./LessonNoteComposer").LessonNoteComposer;

function DeferredNoteComposer(props: ComponentProps<NoteEditor>) {
  const [Editor, setEditor] = useState<NoteEditor>();
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    import("./LessonNoteComposer").then(
      (module) => {
        if (active) setEditor(() => module.LessonNoteComposer);
      },
      () => {
        if (active) setFailed(true);
      },
    );
    return () => {
      active = false;
    };
  }, [attempt]);
  if (Editor) return <Editor {...props} />;
  return (
    <Dialog title="Lesson notes" onClose={props.onClose}>
      <div className="workflow-content">
        {failed ? (
          <>
            <p role="alert">The note editor could not load.</p>
            <button
              type="button"
              onClick={() => {
                setFailed(false);
                setAttempt((value) => value + 1);
              }}
            >
              Try again
            </button>
          </>
        ) : (
          <p role="status">Opening note editor…</p>
        )}
      </div>
    </Dialog>
  );
}

const Account = lazy(() =>
  import("./StudentWorkspaceAccount").then((module) => ({
    default: module.Account,
  })),
);
const StudentPricing = lazy(() =>
  import("./StudentWorkspaceAccount").then((module) => ({
    default: module.StudentPricing,
  })),
);
const LinkedContacts = lazy(() =>
  import("./StudentWorkspaceAccount").then((module) => ({
    default: module.LinkedContacts,
  })),
);
const HouseholdContactProfile = lazy(() =>
  import("./StudentWorkspaceAccount").then((module) => ({
    default: module.HouseholdContactProfile,
  })),
);
const ActorPage = lazy(() =>
  import("./StudentWorkspaceActorPage").then((module) => ({
    default: module.ActorPage,
  })),
);
const CoachLessonHub = lazy(() =>
  import("./StudentWorkspaceLessons").then((module) => ({
    default: module.CoachLessonHub,
  })),
);
const Lessons = lazy(() =>
  import("./StudentWorkspaceLessons").then((module) => ({
    default: module.Lessons,
  })),
);

const Overview = lazy(() =>
  import("./StudentWorkspaceOverview").then((module) => ({
    default: module.Overview,
  })),
);
const Payments = lazy(() =>
  import("./StudentWorkspacePayments").then((module) => ({
    default: module.Payments,
  })),
);
const StudentMaterials = lazy(() =>
  import("./StudentWorkspaceWork").then((module) => ({
    default: module.StudentMaterials,
  })),
);
const Work = lazy(() =>
  import("./StudentWorkspaceWork").then((module) => ({
    default: module.Work,
  })),
);
const GuidedSetup = lazy(() =>
  import("./StudentGuidedSetup").then((module) => ({
    default: module.StudentGuidedSetup,
  })),
);

const narrowQuery = "(max-width: 600px)";
const narrowSnapshot = () => window.matchMedia?.(narrowQuery).matches ?? false;
const subscribeNarrow = (notify: () => void) => {
  const query = window.matchMedia?.(narrowQuery);
  if (!query) return () => {};
  query.addEventListener("change", notify);
  return () => query.removeEventListener("change", notify);
};

export function StudentWorkspace() {
  const narrow = useSyncExternalStore(subscribeNarrow, narrowSnapshot);
  const { studentId = "" } = useParams();
  const location = useLocation();
  const search = new URLSearchParams(location.search);
  const store = useStudioStore();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const workspace = useWorkspaceNavigation();
  const restoreFocus = useWorkspaceReturnFocus();
  const [dialog, setDialog] = useState<
    | "assignment"
    | "material"
    | "lesson-files"
    | "note-resource"
    | "actor-material"
    | "note"
    | null
  >(null);
  const identityRoute = useStudioRoute(
    "coach",
    undefined,
    ["identity", "students"],
    { scoped: true },
  );
  const {
    data: sectionData,
    isDemo,
    isError,
    isFetching,
    refetch,
  } = useStudioRoute(
    "coach",
    undefined,
    studentWorkspaceDomains(
      location.pathname,
      !dialog && !search.has("writeNote") && search.get("setup") !== "1",
    ),
    { scoped: true },
  );
  const [editingNote, setEditingNote] = useState<Note>();
  const [notice, setNotice] = useState("");
  const studentMutation = useStudioMutation();
  const [settingCredentials, setSettingCredentials] = useState(false);
  const [undoInvite, setUndoInvite] = useState<string>();
  const [removingStudent, setRemovingStudent] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [recordMenuOpen, setRecordMenuOpen] = useState(false);
  const [workflowLessonId, setWorkflowLessonId] = useState<string>();
  useEffect(() => {
    setDialog(null);
    setEditingNote(undefined);
    setWorkflowLessonId(undefined);
    setRecordMenuOpen(false);
    setNotice("");
  }, [studentId]);
  const data = sectionData ?? identityRoute.data;
  const student = data?.students.find((item) => item.id === studentId);
  const summary = useStudentWorkspaceSummary(student?.id, isDemo);
  const section =
    location.pathname
      .slice(("/coach/students/" + studentId).length)
      .split("/")[1] || "";
  const inLesson =
    section === "lessons" && Boolean(location.pathname.split("/")[5]);
  const training = [
    "lessons",
    "work",
    "notes",
    "materials",
    "actor-page",
  ].includes(section);
  const returnTo = (location.state as { returnTo?: string } | null)?.returnTo;
  const fromHousehold = returnTo?.startsWith("/coach/households");
  const activeTraining =
    section === "work" && search.get("view") === "notes" ? "notes" : section;
  const activeSection = training
    ? "lessons"
    : ["contacts", "household"].includes(section)
      ? "account"
      : section;
  useEffect(() => {
    const tabs = document.querySelector<HTMLElement>(".record-tabs");
    const active = tabs?.querySelector<HTMLElement>("a.active");
    if (tabs && active)
      tabs.scrollLeft = Math.max(
        0,
        active.offsetLeft -
          tabs.offsetLeft -
          (tabs.clientWidth - active.clientWidth) / 2,
      );
  }, [location.pathname]);
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const requested = params.get("writeNote");
    const target = params.get("noteTarget");
    if (!requested || !sectionData || !student || (target && isFetching))
      return;
    const lesson = sectionData.lessons.find(
      (item) =>
        item.id === requested &&
        belongsToStudent(sectionData, item, student.id),
    );
    const notes = sectionData.notes.filter(
      (note) =>
        note.lessonId === requested &&
        note.studentId === student.id &&
        (note.status === "draft" || note.status === "published"),
    );
    const current =
      target && target !== "new"
        ? notes.find((note) => note.id === target)
        : lessonDraft(sectionData, student.id, requested);
    if (
      !lesson ||
      (target && isError) ||
      (target === "new" && notes.length) ||
      (target && target !== "new" && !current)
    ) {
      setNotice(
        "This lesson or its note changed. Return to Today and reopen it.",
      );
    } else {
      setWorkflowLessonId(requested);
      setEditingNote(current);
      setDialog("note");
    }
    params.delete("writeNote");
    params.delete("noteTarget");
    navigate(
      { pathname: location.pathname, search: params.toString() },
      { replace: true, state: location.state },
    );
  }, [
    sectionData,
    student,
    isError,
    isFetching,
    location.pathname,
    location.search,
    location.state,
    navigate,
  ]);
  if (!data)
    return isError || identityRoute.isError ? (
      <div className="page">
        <p role="alert">Student record could not be loaded.</p>
        <button
          onClick={() => {
            void identityRoute.refetch();
            void refetch();
          }}
        >
          Retry
        </button>
      </div>
    ) : (
      <div className="loading" role="status">
        Opening student record…
      </div>
    );
  if (!student) return <RecordUnavailable fallback="/coach/students" />;

  const base = `/coach/students/${student.id}`;
  const noteContext =
    dialog === "note" ? coachingContext(data, student.id) : undefined;
  const studentLessons = data.lessons
    .filter((item) => belongsToStudent(data, item, student.id))
    .sort((a, b) => b.startsAt.localeCompare(a.startsAt));
  const tabs = [
    ["", "Overview"],
    ["information", "Information"],
    ["account", "Account"],
    ["payments", "Billing"],
    ["lessons", "Training"],
  ] as const;
  const trainingTabs = [
    ["lessons", "Lessons"],
    ["work", "My Work"],
    ["notes", "Coach notes"],
    ["materials", "Materials"],
    ["actor-page", "Actor Page"],
  ] as const;
  const saveStudent = async (
    updates: Partial<Student>,
    expectedVersion = student.version,
    reportInEditor = false,
  ) => {
    if (studentMutation.isPending()) return false;
    if (!reportInEditor) setNotice("Saving student details…");
    try {
      await studentMutation.run("student-details", async () => {
        if (isDemo)
          store.transact((draft) => {
            const record = draft.students.find(
              (item) => item.id === student.id,
            );
            if (record?.version !== expectedVersion)
              throw new Error(
                "This student changed. Reopen the editor to review the latest values.",
              );
            Object.assign(record, updates, {
              version: expectedVersion + 1,
              updatedAt: now(),
            });
          });
        else {
          await studioCommand("students", {
            command: "update",
            entityId: student.id,
            expectedVersion,
            payload: updates as Record<string, unknown>,
            reason: "Coach updated student record",
          });
          await invalidateStudioDomains(queryClient, ["students"]);
        }
      });
      setNotice("Student details saved.");
      return true;
    } catch (reason) {
      if (reportInEditor) throw reason;
      setNotice(
        reason instanceof Error
          ? reason.message
          : "Student details could not be saved.",
      );
      return false;
    }
  };
  const sendPortalInvite = async (
    accountType: "student" | "guardian",
    linkedContactId?: string,
    recover = false,
    expectedEmail?: string,
  ) => {
    if (settingCredentials) return;
    setSettingCredentials(true);
    setNotice(
      recover
        ? "Requesting secure recovery…"
        : "Generating a secure one-time login and queueing the invitation…",
    );
    try {
      if (isDemo) {
        store.transact((draft) => {
          const item = draft.students.find((row) => row.id === student.id)!;
          item.portalUsername ||= item.fullName
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, ".")
            .replace(/^\.|\.$/g, "");
          item.portalEnabled = true;
          item.version += 1;
          item.updatedAt = now();
        });
      } else {
        const result = await studioCommand("students", {
          command: recover ? "recover_portal_access" : "invite",
          entityId: student.id,
          expectedVersion: student.version,
          payload: recover
            ? { linkedContactId, expectedLoginEmail: expectedEmail }
            : {
                accountType,
                linkedContactId,
                expectedRecipient: expectedEmail?.toLowerCase(),
                newIdentityOnly: true,
              },
          reason: recover
            ? "Coach requested verified portal recovery"
            : "Coach sent a reviewed portal invitation",
        });
        if (result.outboxMessageId) {
          setUndoInvite(result.outboxMessageId);
          window.setTimeout(
            () =>
              setUndoInvite((current) =>
                current === result.outboxMessageId ? undefined : current,
              ),
            8_000,
          );
        }
        await invalidateStudioDomains(queryClient, ["students", "messaging"]);
      }
      setNotice(
        recover
          ? "Recovery requested for the verified login email."
          : `${accountType === "guardian" ? "Linked-contact" : "Student"} invitation is sending now. The audited queue remains available as automatic retry protection.`,
      );
    } catch (reason) {
      setNotice(
        reason instanceof Error
          ? reason.message
          : "The portal invitation could not be sent.",
      );
    } finally {
      setSettingCredentials(false);
    }
  };
  const undoPortalInvite = async () => {
    if (!undoInvite) return;
    const messageId = undoInvite;
    setUndoInvite(undefined);
    try {
      await studioCommand("outbox", {
        command: "cancel_manual",
        entityId: messageId,
        expectedVersion: 1,
        reason: "Coach undid portal invitation email",
      });
      await invalidateStudioDomains(queryClient, ["messaging"]);
      setNotice(
        "Invitation email send undone. Portal access remains available.",
      );
    } catch (reason) {
      setNotice(
        reason instanceof Error
          ? reason.message
          : "The invitation has already started sending.",
      );
    }
  };
  const addAssignment = async (assignment: Assignment) => {
    try {
      if (isDemo) store.transact((draft) => draft.assignments.push(assignment));
      else {
        await studioCommand("work", {
          command: "create",
          expectedVersion: 0,
          payload: {
            studentId: student.id,
            lessonId: assignment.lessonId,
            title: assignment.title,
            details: assignment.details,
            dueAt: assignment.dueAt,
            activityType: assignment.activityType,
            activityConfig: assignment.activityConfig,
          },
          reason: "Coach assigned practice",
        });
        await invalidateStudioDomains(queryClient, ["work"]);
      }
      setDialog(null);
      setWorkflowLessonId(undefined);
      setNotice("Practice assigned and visible in the student workspace.");
    } catch (reason) {
      setNotice(
        reason instanceof Error
          ? reason.message
          : "Practice could not be assigned.",
      );
    }
  };
  const addMaterial = async (material: Material) => {
    try {
      if (isDemo) store.transact((draft) => draft.materials.push(material));
      else {
        await studioCommand("materials", {
          command: "create",
          expectedVersion: 0,
          payload: {
            studentId: student.id,
            title: material.title,
            category: material.category,
            lessonId: material.lessonId,
            externalUrl: material.externalUrl,
            storagePath: material.storagePath,
            role: material.role,
            caption: material.caption,
            mimeType: material.mimeType,
            fileSizeBytes: material.fileSizeBytes,
            mediaKind: material.mediaKind,
            publicEmbed: material.publicEmbed,
          },
          reason: "Coach added student material",
        });
        void invalidateStudioDomains(queryClient, ["work"]);
      }
      setDialog(null);
      setWorkflowLessonId(undefined);
      setNotice("Material added to the student record.");
    } catch (reason) {
      setNotice(
        reason instanceof Error
          ? reason.message
          : "Material could not be added.",
      );
    }
  };
  const saveNote = async (
    note: Note,
    creating: boolean,
    actorId?: string,
  ): Promise<Note> => {
    if (isDemo) {
      const saved = { ...note, version: creating ? 1 : note.version + 1 };
      store.transact((draft) => {
        const current = draft.notes.find((item) => item.id === note.id);
        if (current) Object.assign(current, saved);
        else draft.notes.push(saved);
      });
      return saved;
    }
    const result = await studioCommand(
      "notes",
      {
        command: creating ? "create" : "update",
        entityId: creating ? undefined : note.id,
        expectedVersion: creating ? 0 : note.version,
        payload: {
          studentId: student.id,
          lessonId: note.lessonId,
          title: note.title,
          body: note.body,
          bodyHtml: note.bodyHtml,
          richContent: note.richContent,
          status: note.status,
          composerNoteId: note.id,
        },
        reason:
          note.status === "published"
            ? "Coach published lesson notes"
            : "Coach saved a private lesson note",
      },
      actorId,
    );
    void invalidateStudioDomains(queryClient, ["work"]);
    return {
      ...note,
      id: result.resource.id,
      version: result.resource.version,
    };
  };
  const deleteNote = async (note: Note) => {
    if (!window.confirm(`Delete “${note.title}”? This cannot be undone.`))
      return;
    try {
      if (isDemo)
        store.transact((draft) => {
          draft.notes = draft.notes.filter((item) => item.id !== note.id);
        });
      else {
        await studioCommand("notes", {
          command: "delete",
          entityId: note.id,
          expectedVersion: note.version,
          reason: "Coach deleted student note",
        });
        await invalidateStudioDomains(queryClient, ["work"]);
      }
      setNotice("Note deleted.");
    } catch (reason) {
      setNotice(
        reason instanceof Error ? reason.message : "Note could not be deleted.",
      );
    }
  };
  const removeStudent = async () => {
    if (removingStudent) return;
    setRemovingStudent(true);
    try {
      if (isDemo)
        store.transact((draft) => {
          draft.students = draft.students.filter(
            (item) => item.id !== student.id,
          );
          draft.lessons = draft.lessons.filter(
            (item) => item.studentId !== student.id,
          );
        });
      else
        await studioCommand("students", {
          command: "remove",
          entityId: student.id,
          expectedVersion: student.version,
          reason: "Coach removed student from the studio",
        });
      await invalidateStudioDomains(queryClient, ["students"]);
      navigate("/coach/students", { replace: true });
    } catch (reason) {
      setNotice(
        reason instanceof Error
          ? reason.message
          : "Student could not be removed.",
      );
      setConfirmRemove(false);
    } finally {
      setRemovingStudent(false);
    }
  };

  const studentTools = (
    <>
      <StudentContextLinks
        data={data}
        student={student}
        isDemo={isDemo}
        summary={summary.data}
      />
      <div className="record-actions">
        {!inLesson && (
          <>
            <Link
              className="button-link primary"
              to={scheduleStudentBookingHref(student.id)}
              id="student-schedule-opener"
              ref={restoreFocus}
              state={workspace.returnState("student-schedule-opener")}
            >
              <Plus />
              Schedule lesson
            </Link>
            {!narrow && (
              <button onClick={() => setDialog("note")}>Write note</button>
            )}
            <details className="record-add-menu">
              <summary className="button-link">
                {narrow ? "Add" : "Assign"}
              </summary>
              <div className="stack-actions">
                {narrow && (
                  <button onClick={() => setDialog("note")}>Write note</button>
                )}
                <button onClick={() => setDialog("material")}>
                  Add material
                </button>
                <button onClick={() => setDialog("assignment")}>
                  Assign practice
                </button>
              </div>
            </details>
          </>
        )}
        <Link
          className="button-link"
          to={`/coach/inbox?student=${encodeURIComponent(student.id)}`}
          id="student-message-opener"
          ref={restoreFocus}
          state={workspace.returnState("student-message-opener")}
        >
          <MessageSquare />
          Message
        </Link>
        <button onClick={() => setRecordMenuOpen(true)}>
          <MoreHorizontal />
          More actions
        </button>
      </div>
    </>
  );
  return (
    <div className="page student-record-page">
      {search.get("setup") === "1" && sectionData && (
        <Suspense fallback={<p role="status">Opening setup…</p>}>
          <GuidedSetup
            key={student.id}
            student={student}
            data={data}
            isDemo={isDemo}
            onClose={() => {
              const params = new URLSearchParams(location.search);
              params.delete("setup");
              navigate(
                {
                  pathname: location.pathname,
                  search: params.toString(),
                },
                { state: location.state },
              );
            }}
          />
        </Suspense>
      )}
      <header
        className={
          inLesson
            ? "student-record-header current-lesson"
            : "student-record-header"
        }
      >
        <button
          className="back-button"
          aria-label={
            fromHousehold
              ? "Back to household"
              : returnTo?.startsWith("/coach/today")
                ? "Back to Today"
                : "Back to students"
          }
          onClick={workspace.back}
        >
          <ArrowLeft />
          {fromHousehold
            ? "Household"
            : returnTo?.startsWith("/coach/today")
              ? "Today"
              : "Students"}
        </button>
        <div className="student-record-identity">
          {student.profilePhotoUrl ? (
            <ContextPhoto
              className="student-record-photo"
              src={student.profilePhotoUrl}
              position={student.profilePhotoPosition}
            />
          ) : (
            <span
              className="student-record-photo workspace-avatar"
              aria-hidden="true"
            >
              <UserRound />
            </span>
          )}
          <div>
            <h1>{student.fullName}</h1>
            {(student.email ||
              (student.preferredName &&
                student.preferredName !== student.fullName)) && (
              <p>
                {[
                  student.preferredName !== student.fullName &&
                    student.preferredName,
                  student.email,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            )}
          </div>
          <Status
            tone={
              student.status === "active"
                ? "good"
                : student.status === "lead"
                  ? "warn"
                  : "neutral"
            }
          >
            {student.status}
          </Status>
        </div>
        {inLesson && narrow ? (
          <details className="lesson-student-tools">
            <summary>Student details & actions</summary>
            {studentTools}
          </details>
        ) : (
          studentTools
        )}
      </header>
      {notice && (
        <p className="portal-notice" role="status">
          {notice}
        </p>
      )}
      {undoInvite && (
        <div className="undo-send" role="status">
          <span>Invitation email queued</span>
          <button onClick={() => void undoPortalInvite()}>
            <RotateCcw />
            Undo
          </button>
        </div>
      )}
      <nav className="record-tabs" aria-label={`${student.fullName} sections`}>
        {tabs.map(([path, label]) => (
          <Link
            key={path}
            to={`${base}${path ? `/${path}` : ""}`}
            state={location.state}
            className={activeSection === path ? "active" : undefined}
            aria-current={activeSection === path ? "page" : undefined}
          >
            {label}
          </Link>
        ))}
      </nav>
      {training && (
        <nav className="workspace-subnav" aria-label="Training sections">
          {trainingTabs.map(([path, label]) => (
            <Link
              key={path}
              to={
                path === "notes" ? `${base}/work?view=notes` : `${base}/${path}`
              }
              state={location.state}
              className={activeTraining === path ? "active" : ""}
              aria-current={activeTraining === path ? "page" : undefined}
            >
              {label}
            </Link>
          ))}
        </nav>
      )}
      <Suspense
        fallback={
          <div className="loading" role="status">
            Opening this section…
          </div>
        }
      >
        {!sectionData && section ? (
          <div className="loading" role={isError ? "alert" : "status"}>
            {isError ? (
              <>
                This section could not be opened.{" "}
                <button onClick={() => void refetch()}>Retry</button>
              </>
            ) : (
              "Opening this section…"
            )}
          </div>
        ) : (
          <Routes>
            <Route
              index
              element={
                <Overview
                  data={data}
                  student={student}
                  isDemo={isDemo}
                  summary={summary}
                />
              }
            />
            <Route
              path="information"
              element={
                <StudentInformation
                  key={student.id}
                  student={student}
                  onSave={(values, version) =>
                    saveStudent(values, version, true)
                  }
                />
              }
            />
            <Route
              path="lessons"
              element={
                <Lessons data={data} student={student} isDemo={isDemo} />
              }
            />
            <Route
              path="lessons/:lessonId"
              element={
                <CoachLessonHub
                  data={data}
                  student={student}
                  isDemo={isDemo}
                  onAddNote={(lessonId) => {
                    setWorkflowLessonId(lessonId);
                    setEditingNote(lessonDraft(data, student.id, lessonId));
                    setDialog("note");
                  }}
                  onEditNote={(note) => {
                    setWorkflowLessonId(note.lessonId);
                    setEditingNote(note);
                    setDialog("note");
                  }}
                  onAddAssignment={(lessonId) => {
                    setWorkflowLessonId(lessonId);
                    setDialog("assignment");
                  }}
                  onAttachFiles={(lessonId) => {
                    setWorkflowLessonId(lessonId);
                    setDialog("lesson-files");
                  }}
                  onAddMaterial={(lessonId) => {
                    setWorkflowLessonId(lessonId);
                    setDialog("material");
                  }}
                />
              }
            />
            <Route
              path="work"
              element={
                <Work
                  data={data}
                  student={student}
                  isDemo={isDemo}
                  onAddAssignment={() => setDialog("assignment")}
                  onAddNote={() => setDialog("note")}
                  onEditNote={(note) => {
                    setEditingNote(note);
                    setDialog("note");
                  }}
                  onDeleteNote={deleteNote}
                />
              }
            />
            <Route
              path="notes"
              element={
                <Navigate
                  to={{
                    pathname: base + "/work",
                    search: workSectionSearch(location.search, "notes"),
                  }}
                  state={location.state}
                  replace
                />
              }
            />
            <Route
              path="materials"
              element={
                <StudentMaterials
                  data={data}
                  student={student}
                  isDemo={isDemo}
                />
              }
            />
            <Route
              path="household"
              element={
                <div>
                  <SectionHouseholdStudent
                    student={student}
                    onManage={() =>
                      navigate(`${base}/account`, { state: location.state })
                    }
                  />
                  <LinkedContacts
                    key={student.id}
                    data={data}
                    student={student}
                    isDemo={isDemo}
                  />
                </div>
              }
            />
            <Route
              path="account"
              element={
                <Account
                  key={student.id}
                  data={data}
                  student={student}
                  isDemo={isDemo}
                  onSave={(updates) => {
                    void saveStudent(updates);
                  }}
                  onInvite={sendPortalInvite}
                  settingCredentials={settingCredentials}
                />
              }
            />
            <Route
              path="contacts/:contactId"
              element={
                <HouseholdContactProfile
                  data={data}
                  student={student}
                  busy={settingCredentials}
                  onInvite={sendPortalInvite}
                  isDemo={isDemo}
                />
              }
            />
            <Route
              path="payments"
              element={
                <Payments
                  key={student.id}
                  data={data}
                  student={student}
                  isDemo={isDemo}
                  pricing={
                    <StudentPricing
                      data={data}
                      student={student}
                      isDemo={isDemo}
                      onSave={(updates) => {
                        void saveStudent(updates);
                      }}
                    />
                  }
                />
              }
            />
            <Route
              path="actor-page"
              element={
                <ActorPage
                  data={data}
                  student={student}
                  isDemo={isDemo}
                  onAddMaterial={() => setDialog("actor-material")}
                />
              }
            />
            <Route path="*" element={<Navigate to={base} replace />} />
          </Routes>
        )}
      </Suspense>
      {confirmRemove && (
        <Dialog
          title="Remove student from the studio?"
          description="This is different from inactive status."
          onClose={() => setConfirmRemove(false)}
        >
          <div className="workflow-content">
            <p>
              <strong>{student.fullName}</strong> will lose portal access.
              Future lessons will be cancelled and removed from active
              calendars. Past lessons, payments, credits, and audit history stay
              preserved.
            </p>
            <div className="form-actions">
              <button type="button" onClick={() => setConfirmRemove(false)}>
                Keep student
              </button>
              <button
                type="button"
                className="danger-button"
                disabled={removingStudent}
                onClick={() => void removeStudent()}
              >
                {removingStudent ? "Removing…" : "Remove student"}
              </button>
            </div>
          </div>
        </Dialog>
      )}
      {recordMenuOpen && (
        <Dialog
          title="Student actions"
          onClose={() => setRecordMenuOpen(false)}
        >
          <div className="stack-actions student-overflow-actions">
            <button
              className="button-link"
              onClick={() => {
                setRecordMenuOpen(false);
                navigate(
                  { pathname: location.pathname, search: "?setup=1" },
                  { state: location.state },
                );
              }}
            >
              Continue Guided Setup
            </button>
            <Link
              className="button-link"
              to={`${base}/account`}
              state={location.state}
              onClick={() => setRecordMenuOpen(false)}
            >
              Account administration
            </Link>
            <Link
              className="button-link"
              to={`${base}/actor-page`}
              state={location.state}
              onClick={() => setRecordMenuOpen(false)}
            >
              Actor Page
            </Link>
            <Link
              className="button-link"
              to={`${base}/information`}
              state={location.state}
              onClick={() => setRecordMenuOpen(false)}
            >
              Edit details
            </Link>
            {student.email && (
              <Link
                className="button-link"
                to={`/coach/inbox?student=${encodeURIComponent(student.id)}&email=1`}
                onClick={() => setRecordMenuOpen(false)}
              >
                <Mail />
                Email
              </Link>
            )}
            <button
              className="danger-button"
              onClick={() => {
                setRecordMenuOpen(false);
                setConfirmRemove(true);
              }}
            >
              <Trash2 />
              Remove student
            </button>
          </div>
        </Dialog>
      )}
      {dialog && !sectionData && !section && (
        <p role={isError ? "alert" : "status"}>
          {isError
            ? "Workflow unavailable. Reopen the action to try again."
            : "Opening workflow…"}
        </p>
      )}
      {sectionData && dialog === "assignment" && (
        <AssignmentForm
          student={student}
          lessons={studentLessons}
          timezone={data.settings.timezone}
          initialLessonId={workflowLessonId}
          onClose={() => {
            setDialog(null);
            setWorkflowLessonId(undefined);
          }}
          onSave={addAssignment}
        />
      )}
      {sectionData && (dialog === "material" || dialog === "lesson-files") && (
        <AddResourceFlow
          data={data}
          isDemo={isDemo}
          studentId={student.id}
          lessonId={workflowLessonId}
          initialMode={dialog === "lesson-files" ? "upload" : "options"}
          onClose={() => {
            setDialog(null);
            setWorkflowLessonId(undefined);
          }}
        />
      )}
      {sectionData && dialog === "note-resource" && editingNote && (
        <AddResourceFlow
          data={data}
          isDemo={isDemo}
          studentId={student.id}
          lessonId={editingNote.lessonId}
          noteId={editingNote.id}
          onClose={() => setDialog("note")}
        />
      )}
      {sectionData && dialog === "actor-material" && (
        <MaterialForm
          student={student}
          lessons={studentLessons}
          timezone={data.settings.timezone}
          isDemo={isDemo}
          fixedRole="actor_material"
          onClose={() => setDialog(null)}
          onSave={addMaterial}
        />
      )}
      {sectionData && dialog === "note" && (
        <DeferredNoteComposer
          student={student}
          lessons={studentLessons}
          timezone={data.settings.timezone}
          note={editingNote}
          currentScript={noteContext?.scripts[0]?.title}
          latestFeedback={
            noteContext?.feedback.find((item) => item.id !== editingNote?.id)
              ?.title
          }
          attachments={data.materials.filter(
            (material) =>
              material.noteId &&
              material.noteId === editingNote?.id &&
              material.status === "active",
          )}
          initialLessonId={workflowLessonId}
          privateRecovery={!isDemo}
          onClose={() => {
            setDialog(null);
            setWorkflowLessonId(undefined);
            setEditingNote(undefined);
          }}
          onSave={saveNote}
          onAttach={(saved) => {
            setWorkflowLessonId(saved.lessonId);
            setEditingNote(saved);
            setDialog("note-resource");
          }}
        />
      )}
    </div>
  );
}

function AssignmentForm({
  student,
  lessons,
  timezone,
  initialLessonId,
  onClose,
  onSave,
}: {
  student: Student;
  lessons: Lesson[];
  timezone: string;
  initialLessonId?: string;
  onClose: () => void;
  onSave: (a: Assignment) => void;
}) {
  const [title, setTitle] = useState(""),
    [details, setDetails] = useState(""),
    [dueAt, setDueAt] = useState(""),
    [activityType, setActivityType] =
      useState<NonNullable<Assignment["activityType"]>>("instruction"),
    [activityItems, setActivityItems] = useState(""),
    [lessonId, setLessonId] = useState(initialLessonId || lessons[0]?.id || "");
  return (
    <Drawer
      title="Assign practice"
      description={student.fullName}
      onClose={onClose}
    >
      <form
        className="workflow-form"
        onSubmit={(e) => {
          e.preventDefault();
          onSave({
            id: uid("assignment"),
            studentId: student.id,
            lessonId,
            title,
            details,
            dueAt: dueAt ? new Date(dueAt).toISOString() : undefined,
            status: "assigned",
            helpRequested: false,
            activityType,
            activityConfig:
              activityType === "qa"
                ? {
                    prompts: activityItems
                      .split("\n")
                      .map((item) => item.trim())
                      .filter(Boolean),
                  }
                : activityType === "multiple_choice"
                  ? {
                      options: activityItems
                        .split("\n")
                        .map((item) => item.trim())
                        .filter(Boolean),
                    }
                  : activityType === "checklist"
                    ? {
                        items: activityItems
                          .split("\n")
                          .map((item) => item.trim())
                          .filter(Boolean),
                      }
                    : {},
            responses: {},
            version: 1,
            updatedAt: now(),
          });
        }}
      >
        <label className="full">
          Related lesson
          <select
            required
            value={lessonId}
            onChange={(event) => setLessonId(event.target.value)}
          >
            <option value="" disabled>
              Select a lesson
            </option>
            {lessons.map((lesson) => (
              <option key={lesson.id} value={lesson.id}>
                {formatStudioDateTime(lesson.startsAt, timezone)} ·{" "}
                {lesson.topic}
              </option>
            ))}
          </select>
          {!lessons.length && (
            <small>Add a lesson before assigning practice.</small>
          )}
        </label>
        <label className="full">
          Title
          <input
            required
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        </label>
        <label className="full">
          Instructions
          <WritingArea
            required
            value={details}
            onChange={(e) => setDetails(e.target.value)}
          />
        </label>
        <label>
          Activity format
          <select
            value={activityType}
            onChange={(event) =>
              setActivityType(
                event.target.value as NonNullable<Assignment["activityType"]>,
              )
            }
          >
            <option value="instruction">Action or reading</option>
            <option value="qa">Questions &amp; answers</option>
            <option value="journal">Journal prompt</option>
            <option value="multiple_choice">Multiple choice</option>
            <option value="checklist">Action checklist</option>
          </select>
        </label>
        {(["qa", "multiple_choice", "checklist"] as const).includes(
          activityType as "qa" | "multiple_choice" | "checklist",
        ) && (
          <label className="full">
            {activityType === "qa"
              ? "Questions"
              : activityType === "multiple_choice"
                ? "Choices"
                : "Checklist items"}
            <WritingArea
              required
              value={activityItems}
              onChange={(event) => setActivityItems(event.target.value)}
              placeholder="Enter one item per line"
            />
            <small>
              One per line. Students can save their progress and return later.
            </small>
          </label>
        )}
        <label>
          Due date
          <input
            type="date"
            value={dueAt}
            onChange={(e) => setDueAt(e.target.value)}
          />
        </label>
        <div className="form-actions full">
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button className="primary" disabled={!lessonId}>
            Assign
          </button>
        </div>
      </form>
    </Drawer>
  );
}
function MaterialForm({
  student,
  lessons,
  timezone,
  isDemo,
  onClose,
  onSave,
  fixedRole,
  initialLessonId,
}: {
  student: Student;
  lessons: Lesson[];
  timezone: string;
  isDemo: boolean;
  onClose: () => void;
  onSave: (m: Material) => void;
  fixedRole?: Material["role"];
  initialLessonId?: string;
}) {
  const [title, setTitle] = useState(""),
    [category, setCategory] = useState("Script"),
    [url, setUrl] = useState(""),
    [role, setRole] = useState<Material["role"]>(
      fixedRole || (initialLessonId ? "lesson_material" : "current_script"),
    ),
    [lessonId, setLessonId] = useState(initialLessonId || lessons[0]?.id || ""),
    [file, setFile] = useState<File>(),
    [uploading, setUploading] = useState(false);
  return (
    <Drawer
      title="Add material"
      description={student.fullName}
      onClose={onClose}
    >
      <form
        className="workflow-form"
        onSubmit={async (e) => {
          e.preventDefault();
          setUploading(true);
          try {
            const uploaded =
              !isDemo && file
                ? await uploadStudioFile({
                    studioId: student.studioId,
                    studentId: student.id,
                    entityType:
                      fixedRole === "actor_material" ? "material" : "lesson",
                    entityId:
                      fixedRole === "actor_material" ? undefined : lessonId,
                    file,
                    visibility: "student",
                  })
                : undefined;
            onSave({
              id: uid("material"),
              studentId: student.id,
              lessonId: fixedRole === "actor_material" ? undefined : lessonId,
              title,
              category,
              externalUrl: url || undefined,
              storagePath: uploaded?.storagePath,
              mimeType: uploaded?.mimeType,
              fileSizeBytes: uploaded?.fileSizeBytes,
              mediaKind: uploaded?.mimeType.startsWith("image/")
                ? "image"
                : uploaded?.mimeType.startsWith("video/")
                  ? "video"
                  : uploaded?.mimeType.startsWith("audio/")
                    ? "audio"
                    : uploaded
                      ? "document"
                      : "link",
              role,
              status: "active",
              approvalStatus: "not_public",
              version: 1,
              updatedAt: now(),
            });
          } finally {
            setUploading(false);
          }
        }}
      >
        {role === "lesson_material" && (
          <label className="full">
            Related lesson
            <select
              required
              value={lessonId}
              onChange={(event) => setLessonId(event.target.value)}
            >
              <option value="" disabled>
                Select a lesson
              </option>
              {lessons.map((lesson) => (
                <option key={lesson.id} value={lesson.id}>
                  {formatStudioDateTime(lesson.startsAt, timezone)} ·{" "}
                  {lesson.topic}
                </option>
              ))}
            </select>
            {!lessons.length && (
              <small>Add a lesson before attaching materials.</small>
            )}
          </label>
        )}
        <label>
          Title
          <input
            required
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        </label>
        {!fixedRole && (
          <label>
            Category
            <input
              value={category}
              onChange={(e) => setCategory(e.target.value)}
            />
          </label>
        )}
        <label>
          Role
          <select
            value={role}
            onChange={(e) => setRole(e.target.value as Material["role"])}
          >
            <option value="current_script">Current script</option>
            <option value="lesson_material">Lesson material</option>
            <option value="library">Library</option>
            <option value="actor_material">Actor material</option>
          </select>
        </label>
        <label className="full">
          Link
          <input
            type="url"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://…"
          />
        </label>
        <label className="full material-upload">
          Upload file
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp,video/mp4,audio/mpeg,audio/mp4,application/pdf,text/plain"
            onChange={(event) => setFile(event.target.files?.[0])}
          />
          <small>Files stay private unless approved for an actor page.</small>
        </label>
        <div className="form-actions full">
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button
            className="primary"
            disabled={
              uploading ||
              (role === "lesson_material" && !lessonId) ||
              (fixedRole === "actor_material" && !url && !file)
            }
          >
            {uploading ? "Uploading…" : "Add material"}
          </button>
        </div>
      </form>
    </Drawer>
  );
}
function SectionHouseholdStudent({
  student,
  onManage,
}: {
  student: Student;
  onManage: () => void;
}) {
  return (
    <section className="section">
      <h2>Student access</h2>
      <div className="table-list">
        <article>
          <div>
            <strong>{student.fullName}</strong>
            <small>
              {student.email || "No email recorded"}
              {student.phone ? ` · ${student.phone}` : ""}
            </small>
          </div>
          <span>Portal access {student.portalEnabled ? "on" : "off"}</span>
          <button onClick={onManage}>Manage student access</button>
        </article>
      </div>
    </section>
  );
}
