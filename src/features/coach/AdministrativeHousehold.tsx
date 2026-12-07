import { useQuery } from "@tanstack/react-query";
import { loadFinancialOverview } from "../../data/studentWorkspace";
import { formatMoney } from "../../domain/finance";
import { usePrivateIdentity } from "../../hooks/usePrivateIdentity";
import { ArrowLeft, ArrowRight, Users } from "lucide-react";
import { useId, useState, type FormEvent, type ReactNode } from "react";
import {
  Link,
  useLocation,
  useNavigate,
  useSearchParams,
} from "react-router-dom";
import {
  Drawer,
  EmptyState,
  Section,
  Status,
} from "../../components/Primitives";
import { RecordUnavailable } from "../../components/RecordRoute";
import {
  householdRecordPath,
  useCoachHouseholds,
  useManageHousehold,
  type HouseholdAction,
  type HouseholdEntry,
  type HouseholdImpact,
  type HouseholdRecord,
} from "../../data/coachHouseholds";
import type { Student } from "../../domain/model";
import { formatStudioDateTime } from "../../domain/presentation";
import {
  useWorkspaceNavigation,
  useWorkspaceReturnFocus,
} from "../../hooks/useWorkspaceLocation";
import type { Data } from "./StudentWorkspace.shared";

const directory = "/coach/households";
const studentPath = (id: string) => `/coach/students/${id}`;

function HouseholdForm({
  title,
  onClose,
  submit,
  children,
  blocked = false,
  onSubmit,
}: {
  title: string;
  onClose: () => void;
  submit: string;
  children: ReactNode;
  blocked?: boolean;
  onSubmit: (event: FormEvent<HTMLFormElement>) => Promise<void>;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const close = () => {
    if (!pending) onClose();
  };
  return (
    <Drawer title={title} onClose={close}>
      <form
        className="workflow-content household-form"
        aria-busy={pending}
        onSubmit={async (event) => {
          event.preventDefault();
          if (pending || blocked) return;
          setPending(true);
          setError("");
          try {
            await onSubmit(event);
          } catch (reason) {
            setError(
              reason instanceof Error
                ? reason.message
                : "The household change could not be saved.",
            );
          } finally {
            setPending(false);
          }
        }}
      >
        {children}
        {error && <p role="alert">{error}</p>}
        <div className="form-actions">
          <button type="button" onClick={close} disabled={pending}>
            Cancel
          </button>
          <button className="primary" disabled={blocked || pending}>
            {pending ? "Saving…" : submit}
          </button>
        </div>
      </form>
    </Drawer>
  );
}

export function ImpactSummary({ impact }: { impact: HouseholdImpact }) {
  return (
    <div className="household-impact">
      <h3>Existing responsibilities and commitments</h3>
      {impact.affiliations.length > 0 && (
        <ul>
          {impact.affiliations.map((contact) => (
            <li key={contact.id}>
              {contact.full_name}
              {contact.relationship_type === "guardian" && " · Guardian"}
              {contact.is_primary_payer && " · Primary payer"}
              {contact.is_primary_scheduling_contact && " · Scheduling contact"}
            </li>
          ))}
        </ul>
      )}
      <p>
        {impact.openInvoices} open invoices · {impact.creditReservations}{" "}
        scheduled credit reservations
      </p>
      {impact.sharedPackages.length > 0 && (
        <ul>
          {impact.sharedPackages.map((pack) => (
            <li key={`${pack.package_id}-${pack.student_id}`}>
              {pack.beneficiary} ·{" "}
              {pack.eligible
                ? "Eligible shared-package beneficiary"
                : "Shared-package eligibility needs review"}
            </li>
          ))}
        </ul>
      )}
      <p>
        Existing permissions, payer assignments, lessons, and credits stay with
        their current records.
      </p>
    </div>
  );
}

function OutstandingBalance({ studentId }: { studentId: string }) {
  const identity = usePrivateIdentity();
  const finance = useQuery({
    queryKey: ["household-impact-balance", identity, studentId],
    queryFn: ({ signal }) => loadFinancialOverview(studentId, signal),
    enabled: !!identity,
  });
  if (finance.isPending)
    return <p role="status">Checking outstanding balance…</p>;
  if (finance.isError)
    return (
      <p>
        Outstanding balance is unavailable.{" "}
        <Link to={studentPath(studentId) + "/payments"}>
          Review learner billing
        </Link>
      </p>
    );
  const balances = finance.data.balances.filter((item) => item.dueMinor > 0);
  return (
    <p>
      {balances.length
        ? "Outstanding balance " +
          balances
            .map((item) => formatMoney(item.dueMinor, item.currency))
            .join(", ")
        : "No outstanding balance recorded"}
    </p>
  );
}

function CreationImpact({ data, student }: { data: Data; student: Student }) {
  const review = useCoachHouseholds(data.studioId, "impact", student.id, true);
  return (
    <details>
      <summary>Review {student.fullName}</summary>
      {review.isError && (
        <button type="button" onClick={() => void review.refetch()}>
          Retry impact review
        </button>
      )}
      {review.data ? (
        <>
          <p>{review.data.membership?.name ?? "No current household"}</p>
          <ImpactSummary impact={review.data} />
          <OutstandingBalance studentId={student.id} />
        </>
      ) : (
        !review.isError && <p role="status">Loading responsibilities…</p>
      )}
    </details>
  );
}

export function CreateHousehold({
  data,
  group,
  suggestedName,
  initialStudent,
  onClose,
  onCreated,
}: {
  data: Data;
  group?: Student[];
  suggestedName?: string;
  initialStudent?: string;
  onClose: () => void;
  onCreated: (id: string) => void;
}) {
  const idPrefix = useId();
  const manage = useManageHousehold(data.studioId);
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<Set<string>>(
    () =>
      new Set(
        initialStudent &&
          data.students.some((item) => item.id === initialStudent)
          ? [initialStudent]
          : [],
      ),
  );
  const [review, setReview] = useState(false);
  const candidates = group ?? data.students;
  const chosen = candidates.filter((student) => selected.has(student.id));
  return (
    <HouseholdForm
      title={group ? "Create household from relationships" : "Create household"}
      onClose={onClose}
      submit={review ? "Create household" : "Review household"}
      onSubmit={async (event) => {
        if (!review) {
          setReview(true);
          return;
        }
        const values = new FormData(event.currentTarget);
        const result = await manage("create", {
          name: values.get("name"),
          students: [...selected],
        });
        onCreated(result.id);
      }}
    >
      <label htmlFor={idPrefix + "-name"}>
        Household name
        <input
          id={idPrefix + "-name"}
          name="name"
          minLength={2}
          maxLength={120}
          required
          defaultValue={suggestedName}
          readOnly={review}
        />
      </label>
      {review ? (
        <>
          <p>
            {chosen.length
              ? `${chosen.length} selected learners. Membership starts when you save.`
              : "You can add learners after creating this household."}
          </p>
          {chosen.map((student) => (
            <CreationImpact key={student.id} data={data} student={student} />
          ))}
          <button
            className="text-button"
            type="button"
            onClick={() => setReview(false)}
          >
            Edit selection
          </button>
        </>
      ) : (
        <fieldset className="household-picker">
          <legend>Select existing learners</legend>
          <label htmlFor={idPrefix + "-find"}>
            Find a student
            <input
              id={idPrefix + "-find"}
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </label>
          {candidates
            .filter((student) =>
              student.fullName
                .toLowerCase()
                .includes(search.trim().toLowerCase()),
            )
            .slice(0, 30)
            .map((student) => (
              <label
                className="household-choice"
                key={student.id}
                htmlFor={idPrefix + student.id}
              >
                <input
                  id={idPrefix + student.id}
                  type="checkbox"
                  checked={selected.has(student.id)}
                  onChange={(event) => {
                    const next = new Set(selected);
                    if (event.target.checked) next.add(student.id);
                    else next.delete(student.id);
                    setSelected(next);
                  }}
                />{" "}
                {student.fullName}
              </label>
            ))}
          <small>{selected.size} selected</small>
        </fieldset>
      )}
    </HouseholdForm>
  );
}

function ChangeMembership({
  data,
  entry,
  choices,
  target,
  onClose,
  onChanged,
}: {
  data: Data;
  entry?: HouseholdRecord["members"][number];
  choices: HouseholdEntry[];
  target?: HouseholdEntry | HouseholdRecord;
  onClose: () => void;
  onChanged: () => void;
}) {
  const idPrefix = useId();
  const [params] = useSearchParams();
  const requested = params.get("student");
  const preferred = data.students.find((item) => item.id === requested)?.id;
  const [student, setStudent] = useState(entry?.student_id ?? preferred ?? "");
  const [search, setSearch] = useState("");
  const [destination, setDestination] = useState(target?.id ?? "");
  const review = useCoachHouseholds(
    data.studioId,
    "impact",
    student,
    !!student,
  );
  const manage = useManageHousehold(data.studioId);
  const activeMembership = review.data?.membership;
  const action: HouseholdAction =
    destination === "end" ? "end" : activeMembership ? "move" : "add";
  const valid =
    !!review.data &&
    !review.isFetching &&
    !!destination &&
    (destination === "end"
      ? !!entry && !!activeMembership
      : destination !== activeMembership?.householdId) &&
    (!entry || activeMembership?.membershipId === entry.id);
  const studentName =
    entry?.full_name ??
    data.students.find((item) => item.id === student)?.fullName;
  return (
    <HouseholdForm
      title={
        entry ? `Manage membership for ${entry.full_name}` : "Assign a learner"
      }
      onClose={onClose}
      blocked={!valid}
      submit={
        action === "end"
          ? "End membership"
          : action === "move"
            ? "Move learner"
            : "Add learner"
      }
      onSubmit={async () => {
        await manage(action, {
          studentId: student,
          householdId:
            action === "end" ? activeMembership?.householdId : destination,
          membershipId: activeMembership?.membershipId,
        });
        onChanged();
      }}
    >
      {!entry && !preferred && (
        <>
          <label htmlFor={idPrefix + "-find"}>
            Find an existing student
            <input
              id={idPrefix + "-find"}
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </label>
          <label htmlFor={idPrefix + "-student"}>
            Student
            <select
              id={idPrefix + "-student"}
              value={student}
              onChange={(event) => setStudent(event.target.value)}
            >
              <option value="">Choose a student</option>
              {data.students
                .filter(
                  (item) =>
                    item.id === student ||
                    item.fullName
                      .toLowerCase()
                      .includes(search.trim().toLowerCase()),
                )
                .slice(0, 40)
                .map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.fullName}
                  </option>
                ))}
            </select>
          </label>
        </>
      )}
      {!target && (
        <label htmlFor={idPrefix + "-destination"}>
          {entry ? "Change to" : "Household"}
          <select
            id={idPrefix + "-destination"}
            value={destination}
            onChange={(event) => setDestination(event.target.value)}
          >
            <option value="">
              {entry
                ? "Choose a membership change"
                : "Choose an active household"}
            </option>
            {entry && <option value="end">End membership</option>}
            {choices
              .filter(
                (item) =>
                  !item.archived_at &&
                  item.id !== activeMembership?.householdId,
              )
              .map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
          </select>
        </label>
      )}
      {review.isError && (
        <button type="button" onClick={() => void review.refetch()}>
          Retry impact review
        </button>
      )}
      {student && review.isPending && (
        <p role="status">Reviewing current membership…</p>
      )}
      {review.data && (
        <>
          <dl className="household-record-facts">
            <dt>Learner</dt>
            <dd>{studentName}</dd>
            <dt>Current household</dt>
            <dd>{activeMembership?.name ?? "None"}</dd>
            <dt>Proposed household</dt>
            <dd>
              {target?.name ??
                choices.find((item) => item.id === destination)?.name ??
                "None"}
            </dd>
            <dt>Effective</dt>
            <dd>
              On confirmation ·{" "}
              {formatStudioDateTime(
                new Date().toISOString(),
                data.settings.timezone,
              )}
            </dd>
          </dl>
          <ImpactSummary impact={review.data} />
          <OutstandingBalance studentId={student} />
        </>
      )}
    </HouseholdForm>
  );
}

export function HouseholdRecordDirectory({
  data,
  search,
}: {
  data: Data;
  search: string;
}) {
  const idPrefix = useId();
  const records = useCoachHouseholds(
    data.studioId,
    "directory",
    undefined,
    true,
  );
  const navigate = useNavigate();
  const workspace = useWorkspaceNavigation(directory);
  const restoreFocus = useWorkspaceReturnFocus();
  const [params] = useSearchParams();
  const initialStudent = params.get("student") ?? undefined;
  const [creating, setCreating] = useState(false);
  const [assigning, setAssigning] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const [limit, setLimit] = useState(20);
  const matching = (records.data ?? []).filter(
    (item) =>
      (showArchived || !item.archived_at) &&
      [item.name, ...item.learners].some((term) =>
        term.toLowerCase().includes(search.trim().toLowerCase()),
      ),
  );
  return (
    <Section
      title="Household records"
      marked
      aside={
        <button onClick={() => setCreating(true)}>Create household</button>
      }
    >
      {initialStudent && (
        <button
          onClick={() => setAssigning(true)}
          disabled={!records.data?.length}
        >
          Assign student to an existing household
        </button>
      )}
      <label className="household-choice" htmlFor={idPrefix + "-archive"}>
        <input
          id={idPrefix + "-archive"}
          type="checkbox"
          checked={showArchived}
          onChange={(event) => setShowArchived(event.target.checked)}
        />{" "}
        Show archived households
      </label>
      {records.isPending && <p role="status">Opening household records…</p>}
      {records.isError && (
        <p role="alert">
          Household records could not be loaded.{" "}
          <button onClick={() => void records.refetch()}>Retry</button>
        </p>
      )}
      {records.data && !matching.length && (
        <p>
          {search
            ? "No household records match that search."
            : "No household records yet."}
        </p>
      )}
      <div className="household-result-list">
        {matching.slice(0, limit).map((item) => {
          const id = `household-record-${item.id}`;
          return (
            <Link
              className="workspace-focus-row household-result"
              key={item.id}
              id={id}
              ref={restoreFocus}
              to={householdRecordPath(item.id)}
              state={workspace.returnState(id)}
            >
              <Users aria-hidden="true" />
              <div>
                <strong>{item.name}</strong>
                <small>
                  {item.learners.join(", ") || "No active learners"}
                </small>
              </div>
              {item.archived_at ? (
                <Status>Archived</Status>
              ) : (
                <ArrowRight aria-hidden="true" />
              )}
            </Link>
          );
        })}
        {matching.length > limit && (
          <button onClick={() => setLimit(limit + 20)}>
            Show more households
          </button>
        )}
      </div>
      {creating && (
        <CreateHousehold
          data={data}
          initialStudent={initialStudent}
          onClose={() => setCreating(false)}
          onCreated={(id) =>
            navigate(householdRecordPath(id), {
              state: workspace.returnState(),
            })
          }
        />
      )}
      {assigning && (
        <ChangeMembership
          data={data}
          choices={records.data ?? []}
          onClose={() => setAssigning(false)}
          onChanged={() => setAssigning(false)}
        />
      )}
    </Section>
  );
}

export function AdministrativeHousehold({
  data,
  householdId,
}: {
  data: Data;
  householdId: string;
}) {
  const record = useCoachHouseholds(
    data.studioId,
    "profile",
    householdId,
    true,
  );
  const workspace = useWorkspaceNavigation(directory);
  const restoreFocus = useWorkspaceReturnFocus();
  const [params, setParams] = useSearchParams();
  const { state } = useLocation();
  const idPrefix = useId();
  const tab = params.get("view");
  const history = useCoachHouseholds(
    data.studioId,
    "history",
    householdId,
    tab === "history",
  );
  const [editing, setEditing] = useState<"rename" | "archive" | "restore">();
  const [assignment, setAssignment] = useState<
    true | HouseholdRecord["members"][number]
  >();
  const [notice, setNotice] = useState("");
  const records = useCoachHouseholds(
    data.studioId,
    "directory",
    undefined,
    !!assignment,
  );
  const manage = useManageHousehold(data.studioId);
  const household = record.data;
  if (record.isPending) return <p role="status">Opening household…</p>;
  if (record.isError)
    return (
      <p role="alert">
        Household could not be loaded.{" "}
        <button onClick={() => void record.refetch()}>Retry</button>
      </p>
    );
  if (!household) return <RecordUnavailable fallback={directory} />;

  const link = (to: string, id: string, label: string) => (
    <Link to={to} id={id} ref={restoreFocus} state={workspace.returnState(id)}>
      {label}
    </Link>
  );
  const view = (value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set("view", value);
    else next.delete("view");
    setParams(next, { state });
  };
  return (
    <div className="page student-record-page household-record-page">
      <header className="student-record-header">
        <button className="back-button" onClick={workspace.back}>
          <ArrowLeft aria-hidden="true" />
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
            <h1>{household.name}</h1>
            <p>
              {household.members.length}{" "}
              {household.members.length === 1 ? "learner" : "learners"}
            </p>
          </div>
          <Status tone={household.archived_at ? "neutral" : "good"}>
            {household.archived_at ? "Archived" : "Active"}
          </Status>
        </div>
        <div className="form-actions">
          <button onClick={() => setEditing("rename")}>Edit name</button>
          <button
            onClick={() =>
              setEditing(household.archived_at ? "restore" : "archive")
            }
          >
            {household.archived_at ? "Restore household" : "Archive household"}
          </button>
        </div>
      </header>
      <nav className="workspace-subnav" aria-label="Household record">
        <button
          aria-current={!tab ? "page" : undefined}
          onClick={() => view("")}
        >
          Members
        </button>
        <button
          aria-current={tab === "access" ? "page" : undefined}
          onClick={() => view("access")}
        >
          Accounts &amp; access
        </button>
        <button
          aria-current={tab === "history" ? "page" : undefined}
          onClick={() => view("history")}
        >
          History
        </button>
      </nav>
      {notice && <p role="status">{notice}</p>}
      {tab === "history" ? (
        <Section title="Membership and activity" marked>
          {history.isPending && <p role="status">Loading history…</p>}
          {history.isError && (
            <button onClick={() => void history.refetch()}>
              Retry history
            </button>
          )}
          {history.data && (
            <>
              <h3>Recent memberships</h3>
              {history.data.memberships.length ? (
                <ul className="household-history">
                  {history.data.memberships.map((item) => (
                    <li key={item.id}>
                      <strong>{item.full_name}</strong>
                      <small>
                        {formatStudioDateTime(
                          item.started_at,
                          data.settings.timezone,
                        )}
                        {item.ended_at
                          ? ` to ${formatStudioDateTime(item.ended_at, data.settings.timezone)}`
                          : " · Active"}
                      </small>
                    </li>
                  ))}
                </ul>
              ) : (
                <p>No membership changes yet.</p>
              )}
              <h3>Recent administrative activity</h3>
              <ul className="household-history">
                {history.data.activity.map((item) => (
                  <li key={item.id}>
                    <strong>
                      {(
                        {
                          create: "Household created",
                          rename: "Household renamed",
                          archive: "Household archived",
                          restore: "Household restored",
                          add: "Learner added",
                          move: "Learner moved here",
                          move_out: "Learner moved out",
                          end: "Membership ended",
                        } as Record<string, string>
                      )[item.action.split(".").pop() ?? ""] ??
                        "Household updated"}
                    </strong>
                    <small>
                      {formatStudioDateTime(
                        item.created_at,
                        data.settings.timezone,
                      )}
                    </small>
                  </li>
                ))}
              </ul>
            </>
          )}
        </Section>
      ) : tab === "access" ? (
        <HouseholdAccessSection data={data} household={household} link={link} />
      ) : (
        <Section
          title="Learners"
          marked
          aside={
            !household.archived_at && (
              <button onClick={() => setAssignment(true)}>
                Add existing student
              </button>
            )
          }
        >
          <div className="household-learners">
            {household.members.map((member) => (
              <article key={member.id} className="household-learner">
                <header>
                  <h3>
                    {member.removed
                      ? member.full_name
                      : link(
                          studentPath(member.student_id),
                          `member-${member.id}`,
                          member.full_name,
                        )}
                  </h3>
                  <Status>
                    {member.removed
                      ? "Removed from studio"
                      : member.status === "lead"
                        ? "Interested"
                        : member.status}
                  </Status>
                </header>
                <small>
                  Joined{" "}
                  {formatStudioDateTime(
                    member.started_at,
                    data.settings.timezone,
                  )}
                </small>
                <button
                  className="text-button"
                  onClick={() => setAssignment(member)}
                >
                  Manage membership for {member.full_name}
                </button>
              </article>
            ))}
          </div>
          {!household.members.length && (
            <EmptyState
              title="No active members"
              detail="Add an existing student when ready."
            />
          )}
          {!household.archived_at &&
            link(
              "/coach/students?new=1",
              "household-create-student",
              "Create a student record",
            )}
        </Section>
      )}
      {assignment && (
        <ChangeMembership
          data={data}
          entry={assignment === true ? undefined : assignment}
          target={assignment === true ? household : undefined}
          choices={records.data ?? []}
          onClose={() => setAssignment(undefined)}
          onChanged={() => {
            setAssignment(undefined);
            setNotice("Membership updated.");
          }}
        />
      )}
      {editing && (
        <HouseholdForm
          title={
            editing === "rename"
              ? "Edit household name"
              : editing === "archive"
                ? "Archive household"
                : "Restore household"
          }
          onClose={() => setEditing(undefined)}
          submit={
            editing === "rename"
              ? "Save name"
              : editing === "archive"
                ? "Archive household"
                : "Restore household"
          }
          blocked={editing === "archive" && !!household.members.length}
          onSubmit={async (event) => {
            const name = new FormData(event.currentTarget).get("name");
            await manage(editing, {
              householdId,
              version: household.version,
              name,
            });
            setEditing(undefined);
            setNotice("Household updated.");
          }}
        >
          {editing === "rename" ? (
            <label htmlFor={idPrefix + "-name"}>
              Household name
              <input
                id={idPrefix + "-name"}
                name="name"
                required
                minLength={2}
                maxLength={120}
                defaultValue={household.name}
              />
            </label>
          ) : editing === "restore" ? (
            <p>
              Restore {household.name} as an active household. Add learners when
              you are ready.
            </p>
          ) : (
            <p>
              {household.members.length
                ? "Move or end active memberships before archiving this household."
                : `Archive ${household.name} and retain its history?`}
            </p>
          )}
        </HouseholdForm>
      )}
    </div>
  );
}

function HouseholdAccessSection({
  household,
  data,
  link,
}: {
  household: HouseholdRecord;
  data: Data;
  link: (to: string, id: string, label: string) => ReactNode;
}) {
  return (
    <Section title="Accounts & access" marked>
      <div className="household-learners">
        {household.members
          .filter((item) => !item.removed)
          .map((member) => {
            const contacts = data.linkedContacts.filter(
              (item) => item.studentId === member.student_id,
            );
            const base = studentPath(member.student_id);
            return (
              <article key={member.id} className="household-learner">
                <header>
                  <h3>{member.full_name}</h3>
                  {link(
                    `${base}/account`,
                    `member-account-${member.id}`,
                    "Manage learner account",
                  )}
                </header>
                {!contacts.length && (
                  <p>No related contacts on this learner’s record.</p>
                )}
                <div className="household-contact-details">
                  {contacts.map((contact) => (
                    <div key={contact.id}>
                      <strong>{contact.fullName}</strong>
                      <span>{contact.email}</span>
                      <small>
                        {[
                          contact.userId
                            ? "Linked sign-in"
                            : "No linked sign-in",
                          contact.relationshipType === "guardian"
                            ? "Guardian"
                            : "",
                          contact.isPrimaryPayer ? "Primary payer" : "",
                          contact.isPrimarySchedulingContact
                            ? "Scheduling contact"
                            : "",
                          contact.canReceiveNotifications
                            ? "Communication recipient"
                            : "",
                          contact.portalEnabled
                            ? "Portal enabled"
                            : "Portal off",
                          contact.portalEnabled && contact.canViewSchedule
                            ? "Schedule"
                            : "",
                          contact.portalEnabled && contact.canManageLessons
                            ? "Manage lessons"
                            : "",
                          contact.portalEnabled && contact.canViewWork
                            ? "Training & materials"
                            : "",
                          contact.portalEnabled && contact.canManageProfile
                            ? "Profile"
                            : "",
                          contact.portalEnabled && contact.canViewFinance
                            ? "Financial information"
                            : "",
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </small>
                      {link(
                        `${base}/contacts/${contact.id}`,
                        `member-contact-${contact.id}`,
                        `Manage ${contact.fullName} for ${member.full_name}`,
                      )}
                    </div>
                  ))}
                </div>
              </article>
            );
          })}
        {!household.members.some((item) => !item.removed) && (
          <p>Add a learner to review their accounts and contacts.</p>
        )}
      </div>
    </Section>
  );
}
