import { WorkspaceReturn } from "../../components/WorkspaceReturn";
import { usePracticeTargetId } from "../../hooks/usePracticeTarget";
import { ScriptWorkspace } from "../../components/ScriptWorkspace";
import { WorkViews } from "../../components/WorkViews";
import { useWorkView } from "../../hooks/useWorkView";
import { StudentNotes } from "./StudentPortalLessonHub";
import { type Snapshot } from "./StudentPortal.shared";
import { Practice } from "./StudentPortalWorkContent";
import "./StudentWorkPage.css";

export function Work({ data, isDemo }: { data: Snapshot; isDemo: boolean }) {
  const view = useWorkView();
  const target = usePracticeTargetId();
  const student = data.students[0];
  if (!student) return null;
  const preferences =
    data.role === "guardian"
      ? data.linkedContacts.find(
          (contact) => contact.id === data.currentLinkedContactId,
        )?.portalPreferences
      : student.portalPreferences;
  const practice = data.assignments.filter(
    (item) => item.studentId === student.id,
  );
  const completed = practice.filter(
    (item) => item.status === "completed",
  ).length;
  const showProgress =
    view === "homework" &&
    !target &&
    (preferences?.showProgress ?? data.settings.portalDefaults.showProgress) &&
    practice.length > 0;
  return (
    <div className="student-page student-work-page">
      <header className="student-header">
        <div>
          <WorkspaceReturn
            from={/^\/portal\/lessons\//}
            label="Back to lesson"
          />
          <h1>{data.role === "guardian" ? "Student Work" : "My Work"}</h1>
        </div>
      </header>
      <div className="student-work-tools">
        <WorkViews />
        {showProgress && (
          <div className="portal-practice-progress">
            <span>Practice progress</span>
            <progress
              aria-label="Practice progress"
              value={completed}
              max={practice.length}
            />
            <p>
              {completed} of {practice.length} assignments completed
            </p>
          </div>
        )}
      </div>
      {view === "notes" && <StudentNotes data={data} isDemo={isDemo} />}
      {view === "scripts" && (
        <ScriptWorkspace data={data} studentId={student.id} isDemo={isDemo} />
      )}
      {view === "homework" && <Practice data={data} isDemo={isDemo} compact />}
    </div>
  );
}
