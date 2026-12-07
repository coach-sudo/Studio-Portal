import {
  ArrowLeft,
  ArrowRight,
  CalendarDays,
  Search,
  Users,
} from "lucide-react";
import { useMemo, useState } from "react";
import { Link, NavLink, useNavigate, useParams } from "react-router-dom";
import {
  EmptyState,
  ListControls,
  PageHeader,
  Section,
  Status,
} from "../../components/Primitives";
import { RecordUnavailable } from "../../components/RecordRoute";
import type { Student } from "../../domain/model";
import { formatStudioDateTime } from "../../domain/presentation";
import { useStudioRoute } from "../../hooks/useStudio";
import {
  useUrlNumber,
  useUrlValue,
  useWorkspaceNavigation,
  useWorkspaceReturnFocus,
} from "../../hooks/useWorkspaceLocation";
import {
  connectedRelationships,
  relationshipName,
} from "./connectedRelationships";
import {
  nextDemoLesson,
  useStudentWorkspaceSummary,
  type Data,
} from "./StudentWorkspace.shared";
import {
  AdministrativeHousehold,
  CreateHousehold,
  HouseholdRecordDirectory,
} from "./AdministrativeHousehold";
import {
  householdRecordPath,
  useCoachHouseholds,
} from "../../data/coachHouseholds";
import "./StudentDirectory.css";

type Relationship = ReturnType<typeof connectedRelationships>[number];
const directory = "/coach/households";
const pageSizeDefault = 10;
const learnerPath = (id: string) => `/coach/students/${id}`;

export function HouseholdWorkspace() {
  const { contactId, householdId } = useParams();
  const { data, isDemo, isError, refetch } = useStudioRoute(
    "coach",
    undefined,
    ["identity", "students", "households"],
    { scoped: true },
  );
  const groups = useMemo(
    () =>
      data ? connectedRelationships(data.students, data.linkedContacts) : [],
    [data],
  );
  if (!data)
    return (
      <div className="page">
        <p role={isError ? "alert" : "status"}>
          {isError
            ? "Household relationships could not be loaded."
            : "Opening households…"}
        </p>
        {isError && <button onClick={() => void refetch()}>Retry</button>}
      </div>
    );
  if (householdId)
    return isDemo ? (
      <RecordUnavailable fallback={directory} />
    ) : (
      <AdministrativeHousehold
        key={householdId}
        data={data}
        householdId={householdId}
      />
    );
  if (!contactId)
    return <HouseholdDirectory groups={groups} data={data} isDemo={isDemo} />;
  const relation = groups.find((group) =>
    group.some(({ contact }) => contact.id === contactId),
  );
  if (!relation) return <RecordUnavailable fallback={directory} />;
  return (
    <HouseholdDetail
      key={contactId}
      group={relation}
      contactId={contactId}
      data={data}
      isDemo={isDemo}
    />
  );
}

function HouseholdDirectory({
  groups,
  data,
  isDemo,
}: {
  groups: Relationship[];
  data: Data;
  isDemo: boolean;
}) {
  const [search, setSearch] = useUrlValue("q");
  const [wantedPage, setPage] = useUrlNumber("page", 1);
  const [pageSize, setPageSize] = useUrlNumber("pageSize", pageSizeDefault, 50);
  const workspace = useWorkspaceNavigation(directory);
  const restoreFocus = useWorkspaceReturnFocus();
  const needle = search.trim().toLowerCase();
  const filtered = groups.filter(
    (group) =>
      !needle ||
      group.some(({ contact, student }) =>
        [
          contact.fullName,
          contact.email,
          student.fullName,
          student.preferredName,
        ].some((term) => term?.toLowerCase().includes(needle)),
      ),
  );
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const page = Math.min(wantedPage, pages);
  return (
    <div className="page household-directory-page">
      <PageHeader title="Households" />
      <nav className="workspace-subnav" aria-label="Studio directory">
        <NavLink to="/coach/students" end>
          Students
        </NavLink>
        <NavLink to={directory} end>
          Households
        </NavLink>
      </nav>
      <section
        className="roster-directory"
        aria-label="Connected relationships"
      >
        <p className="section-intro">
          Search household records, linked contacts, or learners.
        </p>
        <label className="roster-search" htmlFor="household-search">
          <Search aria-hidden="true" />
          <input
            id="household-search"
            aria-label="Search households"
            placeholder="Search contact or student…"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </label>
        {!isDemo && <HouseholdRecordDirectory data={data} search={search} />}
        {!isDemo && <h2>Connected relationships</h2>}
        {filtered.length > pageSizeDefault && (
          <ListControls
            page={page}
            pageCount={pages}
            pageSize={pageSize}
            total={filtered.length}
            onPage={setPage}
            onPageSize={setPageSize}
            label="relationships"
          />
        )}
        <div className="household-result-list">
          {filtered
            .slice((page - 1) * pageSize, page * pageSize)
            .map((group) => {
              const { contact } = group[0];
              const learners = [
                ...new Set(group.map(({ student }) => student.fullName)),
              ];
              const count = new Set(group.map(({ student }) => student.id))
                .size;
              const id = `household-${contact.id}`;
              return (
                <Link
                  className="workspace-focus-row household-result"
                  key={contact.id}
                  id={id}
                  ref={restoreFocus}
                  to={`${directory}/${contact.id}`}
                  state={workspace.returnState(id)}
                >
                  <Users aria-hidden="true" />
                  <div>
                    <strong>{contact.fullName}</strong>
                    <small>
                      {learners.slice(0, 3).join(", ")}
                      {learners.length > 3 &&
                        ` and ${learners.length - 3} more`}
                    </small>
                    <small>
                      {count} {count === 1 ? "learner" : "learners"} ·{" "}
                      {contact.userId
                        ? "Linked identity"
                        : "Unverified identity"}
                    </small>
                  </div>
                  <ArrowRight aria-hidden="true" />
                </Link>
              );
            })}
        </div>
        {!filtered.length && (
          <EmptyState
            title={needle ? "No matching relationships" : "No linked contacts"}
            detail={
              needle
                ? "Search by a student name, contact name, or contact email."
                : "Contacts added to a student’s account appear here."
            }
          />
        )}
      </section>
    </div>
  );
}

function HouseholdDetail({
  group,
  contactId,
  data,
  isDemo,
}: {
  group: Relationship;
  contactId: string;
  data: Data;
  isDemo: boolean;
}) {
  const workspace = useWorkspaceNavigation(directory);
  const restoreFocus = useWorkspaceReturnFocus();
  const [wantedPage, setPage] = useUrlNumber("page", 1);
  const [pageSize, setPageSize] = useUrlNumber("pageSize", pageSizeDefault, 20);
  const contact = group.find((row) => row.contact.id === contactId)!.contact;
  const navigate = useNavigate();
  const [creating, setCreating] = useState(false);
  const records = useCoachHouseholds(
    data.studioId,
    "directory",
    undefined,
    !isDemo,
  );
  const learners = new Map<
    string,
    { student: Student; contacts: Relationship[number]["contact"][] }
  >();
  for (const record of group) {
    const existing = learners.get(record.student.id);
    if (existing) existing.contacts.push(record.contact);
    else
      learners.set(record.student.id, {
        student: record.student,
        contacts: [record.contact],
      });
  }
  const pages = Math.max(1, Math.ceil(learners.size / pageSize));
  const page = Math.min(wantedPage, pages);
  return (
    <div className="page student-record-page household-record-page">
      <header className="student-record-header">
        <button className="back-button" onClick={workspace.back}>
          <ArrowLeft />
          Households
        </button>
        <div className="student-record-identity">
          <span
            className="student-record-photo workspace-avatar"
            aria-hidden="true"
          >
            <Users />
          </span>
          <div>
            <h1>{contact.fullName}</h1>
            <p>Connected relationship view</p>
          </div>
          <Status tone={contact.userId ? "good" : "neutral"}>
            {contact.userId ? "Linked identity" : "Unverified identity"}
          </Status>
        </div>
      </header>
      {!isDemo && (
        <Section title="Household administration" marked>
          <p>
            Review the linked learners and choose who belongs to the household.
          </p>
          <button onClick={() => setCreating(true)}>
            Create household from this group
          </button>
          {records.data?.length ? (
            <Link className="button-link" to={directory}>
              Find an existing household
            </Link>
          ) : null}
          {creating && (
            <CreateHousehold
              data={data}
              group={[...learners.values()].map((item) => item.student)}
              suggestedName={contact.fullName}
              onClose={() => setCreating(false)}
              onCreated={(id) =>
                navigate(householdRecordPath(id), {
                  state: workspace.returnState(),
                })
              }
            />
          )}
        </Section>
      )}
      <Section title="Learners" marked>
        {learners.size > pageSizeDefault && (
          <ListControls
            page={page}
            pageCount={pages}
            pageSize={pageSize}
            total={learners.size}
            onPage={setPage}
            onPageSize={setPageSize}
            label="learners"
          />
        )}
        <div className="household-learners">
          {[...learners.values()]
            .slice((page - 1) * pageSize, page * pageSize)
            .map(({ student, contacts }) => {
              const base = learnerPath(student.id);
              const recordLink = (path: string, id: string, label: string) => (
                <Link
                  to={path}
                  ref={restoreFocus}
                  id={id}
                  state={workspace.returnState(id)}
                >
                  {label}
                </Link>
              );
              return (
                <article key={student.id} className="household-learner">
                  <header>
                    <h3>
                      {recordLink(
                        base,
                        `learner-${student.id}`,
                        student.fullName,
                      )}
                    </h3>
                    <Status>
                      {student.status === "lead"
                        ? "Interested"
                        : student.status}
                    </Status>
                  </header>
                  <LearnerNextLesson
                    data={data}
                    isDemo={isDemo}
                    student={student}
                  />
                  <div className="household-contact-details">
                    {contacts.map((record) => (
                      <div key={record.id}>
                        <strong>{record.fullName}</strong>
                        <span>{record.email}</span>
                        <small>
                          {[
                            relationshipName(record),
                            record.isPrimaryPayer && "Primary payer",
                            record.isPrimarySchedulingContact &&
                              "Scheduling contact",
                            record.portalEnabled
                              ? "Portal access enabled"
                              : "Portal access off",
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </small>
                        {recordLink(
                          `${base}/contacts/${record.id}`,
                          `contact-${record.id}`,
                          `Open contact for ${student.fullName}`,
                        )}
                      </div>
                    ))}
                  </div>
                  <nav
                    className="workspace-subnav"
                    aria-label={`${student.fullName} records`}
                  >
                    {recordLink(
                      `${base}/information`,
                      `info-${student.id}`,
                      "Information",
                    )}
                    {recordLink(
                      `${base}/account`,
                      `access-${student.id}`,
                      "Account",
                    )}
                    {recordLink(
                      `${base}/payments`,
                      `billing-${student.id}`,
                      "Billing",
                    )}
                  </nav>
                </article>
              );
            })}
        </div>
      </Section>
    </div>
  );
}

function LearnerNextLesson({
  student,
  data,
  isDemo,
}: {
  student: Student;
  data: Data;
  isDemo: boolean;
}) {
  const query = useStudentWorkspaceSummary(student.id, isDemo);
  const lesson = isDemo
    ? nextDemoLesson(data, student.id)
    : query.data?.nextLesson;
  const workspace = useWorkspaceNavigation(directory);
  const restoreFocus = useWorkspaceReturnFocus();
  const id = `next-lesson-${student.id}`;
  return (
    <div className="household-lesson">
      <CalendarDays aria-hidden="true" />
      {lesson ? (
        <Link
          id={id}
          ref={restoreFocus}
          to={`${learnerPath(student.id)}/lessons/${lesson.id}`}
          state={workspace.returnState(id)}
        >
          {formatStudioDateTime(lesson.startsAt, data.settings.timezone)} ·{" "}
          {lesson.topic}
        </Link>
      ) : query.isError ? (
        <button onClick={() => void query.refetch()}>Retry next lesson</button>
      ) : (
        <span>
          {!isDemo && query.isPending
            ? "Checking next lesson…"
            : "No upcoming lesson"}
        </span>
      )}
    </div>
  );
}
