import {
  householdRecordPath,
  useCoachHouseholds,
} from "../../data/coachHouseholds";
import { useQuery } from "@tanstack/react-query";
import { loadStudentAvailableCredit } from "../../data/studentWorkspace";
import { usePrivateIdentity } from "../../hooks/usePrivateIdentity";
import { Link, useLocation } from "react-router-dom";
import { creditTotals } from "../../domain/credits";
import {
  formatCurrencyAmount,
  studentBalanceMinor,
} from "../../domain/finance";
import type { Student } from "../../domain/model";
import { formatStudioDateTime } from "../../domain/presentation";
import {
  useWorkspaceNavigation,
  useWorkspaceReturnFocus,
} from "../../hooks/useWorkspaceLocation";
import {
  nextDemoLesson,
  type Data,
  type useStudentWorkspaceSummary,
} from "./StudentWorkspace.shared";

export function StudentContextLinks({
  data,
  student,
  isDemo,
  summary,
}: {
  data: Data;
  student: Student;
  isDemo: boolean;
  summary: ReturnType<typeof useStudentWorkspaceSummary>["data"];
}) {
  const { pathname, state } = useLocation();
  const workspace = useWorkspaceNavigation();
  const restoreFocus = useWorkspaceReturnFocus();
  const base = `/coach/students/${student.id}`;
  const contacts = data.linkedContacts.filter(
    (contact) =>
      contact.studentId === student.id && contact.studioId === student.studioId,
  );
  const householdLinks = [
    ...new Map(
      contacts.map((contact) => [contact.userId || contact.id, contact]),
    ).values(),
  ];
  const lesson = isDemo
    ? nextDemoLesson(data, student.id)
    : summary?.nextLesson;
  const identity = usePrivateIdentity();
  const household = useCoachHouseholds(
    data.studioId,
    "student",
    student.id,
    !isDemo,
  );
  const availableCredit = useQuery({
    queryKey: ["student-workspace-credit", identity, student.id],
    queryFn: ({ signal }) => loadStudentAvailableCredit(student.id, signal),
    enabled: !isDemo && Boolean(identity && summary?.finance.activePackages),
    refetchInterval: 30_000,
  });
  const lessonCredit = isDemo
    ? creditTotals(
        data.packages,
        data.creditEntries,
        data.lessons,
        student.id,
        Date.now(),
        data.lessonParticipants,
      ).available
    : (availableCredit.data ?? 0);
  const demoBalance = isDemo
    ? studentBalanceMinor(student.id, data.payments, data.settings.currency)
    : 0;
  const balances = isDemo
    ? [
        {
          currency: data.settings.currency,
          dueMinor: -demoBalance,
          dollarCreditMinor: demoBalance,
        },
      ]
    : summary?.finance.balances || [];
  const billingPage = pathname.replace(/\/$/, "") === `${base}/payments`;
  const credit = [
    lessonCredit > 0
      ? `${lessonCredit} lesson ${lessonCredit === 1 ? "credit" : "credits"}`
      : "",
    ...balances
      .filter((item) => item.dollarCreditMinor > 0)
      .map(
        (item) =>
          `${formatCurrencyAmount(item.dollarCreditMinor, item.currency)} credit`,
      ),
  ].filter(Boolean);
  const due = balances
    .filter((item) => item.dueMinor > 0)
    .map((item) => formatCurrencyAmount(item.dueMinor, item.currency));
  const needsReview = Boolean(summary?.finance.reviewRequired);
  const nextLessonTime =
    lesson && formatStudioDateTime(lesson.startsAt, data.settings.timezone);
  if (
    !householdLinks.length &&
    !household.data &&
    !lesson &&
    !credit.length &&
    !due.length &&
    !needsReview
  )
    return null;
  return (
    <ul className="workspace-context">
      {household.data && (
        <li>
          <Link
            to={householdRecordPath(household.data.householdId)}
            state={workspace.returnState("active-household")}
            id="active-household"
            ref={restoreFocus}
          >
            {household.data.name}
          </Link>
        </li>
      )}
      {householdLinks.length === 1 && (
        <li>
          <Link
            to={`/coach/households/${householdLinks[0].id}`}
            state={workspace.returnState("student-household")}
            id="student-household"
            ref={restoreFocus}
          >
            {householdLinks[0].fullName}
          </Link>
        </li>
      )}
      {householdLinks.length > 1 && (
        <li>
          <Link to={`${base}/household`} state={state}>
            {householdLinks.length} linked relationships
          </Link>
        </li>
      )}
      {lesson && pathname !== base + "/lessons/" + lesson.id && (
        <li>
          {pathname.replace(/\/$/, "") === base ? (
            <span className="workspace-context-item">
              Next lesson <strong>{nextLessonTime}</strong>
            </span>
          ) : (
            <Link to={`${base}/lessons/${lesson.id}`} state={state}>
              Next lesson <strong>{nextLessonTime}</strong>
            </Link>
          )}
        </li>
      )}
      {!billingPage && due.length > 0 && (
        <li>
          <Link to={`${base}/payments`} state={state}>
            <strong>{due.join(", ")}</strong> due
          </Link>
        </li>
      )}
      {!billingPage && credit.length > 0 && (
        <li>
          <Link to={`${base}/payments?section=credits`} state={state}>
            {credit.join(", ")}
          </Link>
        </li>
      )}
      {!billingPage && needsReview && (
        <li>
          <Link to={`${base}/payments`} state={state}>
            Billing needs review
          </Link>
        </li>
      )}
    </ul>
  );
}
