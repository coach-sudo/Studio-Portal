import {
  householdRecordPath,
  useCoachHouseholds,
} from "../../data/coachHouseholds";
import { ContactResponsibilities } from "./ContactResponsibilities";
import { ImpactSummary } from "./AdministrativeHousehold";
import { ContextPhoto } from "../../components/ContextPhoto";
import { invoiceBilling } from "../../domain/invoiceBilling";
import { useQueryClient, useQuery } from "@tanstack/react-query";
import { loadHouseholdAccess } from "../../data/studioOperations";
import { usePrivateIdentity } from "../../hooks/usePrivateIdentity";
import { Mail, MessageSquare, UserRound } from "lucide-react";
import { useId, useState, type FormEvent } from "react";
import { Link, Navigate, useLocation, useParams } from "react-router-dom";
import {
  Drawer,
  EmptyState,
  Section,
  Status,
  Toggle,
} from "../../components/Primitives";
import { studioCommand } from "../../data/bookingCommands";
import { uploadStudioFile } from "../../data/uploads";
import { formatMoney } from "../../domain/finance";
import type { Student } from "../../domain/model";
import { formatStudioDateTime } from "../../domain/presentation";
import { invalidateStudioDomains } from "../../hooks/useStudio";
import {
  useWorkspaceNavigation,
  useWorkspaceReturnFocus,
} from "../../hooks/useWorkspaceLocation";
import { useStudioStore } from "../../state/StudioStore";
import { StudentCommunication } from "./StudentCommunication";

import {
  now,
  portalInvitationDelivery,
  uid,
  type Data,
} from "./StudentWorkspace.shared";

function PortalInvite({
  accountType,
  email,
  identity,
  busy,
  onInvite,
}: {
  accountType: "student" | "guardian";
  email?: string;
  identity?: AccountState;
  busy: boolean;
  onInvite: (
    accountType: "student" | "guardian",
    linkedContactId?: string,
    recover?: boolean,
    expectedEmail?: string,
  ) => Promise<void>;
}) {
  const [confirm, setConfirm] = useState(false);
  return (
    <div className="credential-form">
      {!identity && !email && (
        <small>Add a contact email to invite this learner.</small>
      )}
      <div className="form-actions">
        <button
          type="button"
          disabled={
            busy ||
            (identity
              ? !identity.login_email || !identity.access_enabled
              : !email)
          }
          onClick={() => setConfirm(true)}
        >
          {busy
            ? "Sending…"
            : identity
              ? "Send secure recovery"
              : "Send student invite"}
        </button>
      </div>
      {confirm && (
        <Drawer
          className="shb-account-drawer"
          title={
            identity ? "Confirm secure recovery" : "Confirm student invitation"
          }
          onClose={() => setConfirm(false)}
        >
          <div className="workflow-content">
            <p>{identity?.login_email ?? email}</p>
            <p>
              {identity
                ? "The account owner will receive a password reset link."
                : "This address will receive a first-time sign-in invitation."}
            </p>
            <div className="form-actions">
              <button type="button" onClick={() => setConfirm(false)}>
                Cancel
              </button>
              <button
                type="button"
                className="primary"
                disabled={busy}
                onClick={() => {
                  setConfirm(false);
                  void onInvite(
                    accountType,
                    undefined,
                    !!identity,
                    identity?.login_email ?? email,
                  );
                }}
              >
                {identity ? "Send recovery link" : "Send invitation"}
              </button>
            </div>
          </div>
        </Drawer>
      )}
    </div>
  );
}

type AccountState = Awaited<
  ReturnType<typeof loadHouseholdAccess>
>["items"][number];

function useAccountStates(student: Student, isDemo: boolean) {
  const identity = usePrivateIdentity();
  return useQuery({
    queryKey: ["household-access", identity, student.id],
    queryFn: ({ signal }) => loadHouseholdAccess(student.id, signal),
    enabled: !isDemo && !!identity,
  });
}

const notificationLabels = {
  lessonReminders: "Lesson reminders",
  scheduleChanges: "Reschedules and cancellations",
  lessonContent: "Notes and lesson materials",
  assignments: "Assignments and practice",
  packageBalance: "Package balance and expiration",
  payments: "Payment updates and reminders",
  accountAccess: "Account access",
} as const;

export function LinkedContacts({
  data,
  student,
  isDemo,
  onlyContactId,
}: {
  data: Data;
  student: Student;
  isDemo: boolean;
  onlyContactId?: string;
}) {
  const labelId = useId();
  const queryClient = useQueryClient();
  const accessStates = useAccountStates(student, isDemo);
  const store = useStudioStore();
  const [editing, setEditing] = useState<Data["linkedContacts"][number]>();
  const [adding, setAdding] = useState(false);
  const [managing, setManaging] = useState(false);
  const impact = useCoachHouseholds(
    data.studioId,
    "impact",
    student.id,
    !isDemo && !!editing,
  );
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");
  const workspace = useWorkspaceNavigation();
  const restoreFocus = useWorkspaceReturnFocus();
  const contacts = data.linkedContacts.filter(
    (contact) =>
      contact.studentId === student.id &&
      (!onlyContactId || contact.id === onlyContactId),
  );
  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saving) return;
    const values = new FormData(event.currentTarget);
    const primaryPayer = values.get("isPrimaryPayer") === "on";
    const portalEnabled = values.get("portalEnabled") === "on";
    const canViewFinance = values.get("canViewFinance") === "on";
    const payerChanged =
      !!editing &&
      (editing.isPrimaryPayer !== primaryPayer ||
        (editing.isPrimaryPayer &&
          (editing.portalEnabled !== portalEnabled ||
            editing.canViewFinance !== canViewFinance)));
    if (
      !isDemo &&
      payerChanged &&
      (!impact.data ||
        (impact.data.sharedPackages.length &&
          values.get("confirmPayerImpact") !== "on"))
    ) {
      setNotice(
        "Review shared-package eligibility before changing payer responsibility.",
      );
      return;
    }
    setSaving(true);
    const preferences = Object.fromEntries(
      Object.keys(notificationLabels).map((key) => [
        key,
        values.get(`notify-${key}`) === "on",
      ]),
    );
    setNotice("Saving linked contact…");
    try {
      const payload = {
        contactId: editing?.id,
        fullName: String(values.get("fullName") || ""),
        email: String(values.get("email") || "").toLowerCase(),
        relationshipType: values.get("relationshipType"),
        relationshipLabel: values.get("relationshipLabel"),
        canViewSchedule: values.get("canViewSchedule") === "on",
        canManageLessons: values.get("canManageLessons") === "on",
        canViewWork: values.get("canViewWork") === "on",
        canManageProfile: values.get("canManageProfile") === "on",
        canViewFinance,
        canReceiveNotifications: values.get("canReceiveNotifications") === "on",
        isPrimaryPayer: primaryPayer,
        isPrimarySchedulingContact:
          values.get("isPrimarySchedulingContact") === "on",
        receivesFinancialEscalations:
          values.get("receivesFinancialEscalations") === "on",
        notificationPreferences: preferences,
        portalEnabled,
      };
      if (isDemo)
        store.transact((draft) => {
          const match = draft.linkedContacts.find(
            (item) =>
              item.id === editing?.id ||
              (item.studentId === student.id &&
                item.email.toLowerCase() === payload.email),
          );
          const mapped = {
            fullName: payload.fullName,
            email: payload.email,
            relationshipType: payload.relationshipType as
              "guardian" | "support_person" | "other",
            relationshipLabel: String(payload.relationshipLabel || ""),
            canViewSchedule: payload.canViewSchedule,
            canManageLessons: payload.canManageLessons,
            canViewWork: payload.canViewWork,
            canManageProfile: payload.canManageProfile,
            canViewFinance: payload.canViewFinance,
            canReceiveNotifications: payload.canReceiveNotifications,
            isPrimaryPayer: payload.isPrimaryPayer,
            isPrimarySchedulingContact: payload.isPrimarySchedulingContact,
            receivesFinancialEscalations: payload.receivesFinancialEscalations,
            notificationPreferences:
              preferences as unknown as Data["linkedContacts"][number]["notificationPreferences"],
            portalEnabled: payload.portalEnabled,
            updatedAt: now(),
          };
          if (match)
            Object.assign(match, mapped, { version: match.version + 1 });
          else
            draft.linkedContacts.push({
              id: uid("contact"),
              studioId: draft.studioId,
              studentId: student.id,
              userId: undefined,
              ...mapped,
              version: 1,
            });
        });
      else
        await studioCommand("students", {
          command: "save_linked_contact",
          entityId: student.id,
          expectedVersion: editing?.version || 0,
          payload,
          reason: "Coach configured linked household access",
        });
      if (!isDemo)
        await invalidateStudioDomains(queryClient, [
          "identity",
          "students",
          "households",
          "messaging",
          "finance",
        ]);
      setAdding(false);
      setEditing(undefined);
      setNotice("Linked contact saved.");
    } catch (reason) {
      setNotice(
        reason instanceof Error
          ? reason.message
          : "Linked contact could not be saved.",
      );
    } finally {
      setSaving(false);
    }
  };
  const disable = async (contact: Data["linkedContacts"][number]) => {
    setNotice("Removing access…");
    try {
      if (isDemo)
        store.transact((draft) => {
          const match = draft.linkedContacts.find(
            (item) => item.id === contact.id,
          );
          if (match)
            Object.assign(match, {
              portalEnabled: false,
              canReceiveNotifications: false,
              version: match.version + 1,
              updatedAt: now(),
            });
        });
      else {
        await studioCommand("students", {
          command: "remove_linked_contact",
          entityId: student.id,
          expectedVersion: contact.version,
          payload: { contactId: contact.id },
          reason: "Coach removed linked household access",
        });
        await invalidateStudioDomains(queryClient, [
          "identity",
          "students",
          "households",
          "messaging",
          "finance",
        ]);
      }
      setNotice(
        "Linked contact access and optional notifications were disabled.",
      );
    } catch (reason) {
      setNotice(
        reason instanceof Error
          ? reason.message
          : "Access could not be removed.",
      );
    }
  };
  const invitation = (contact: Data["linkedContacts"][number]) =>
    portalInvitationDelivery(data, student.id, contact.email);
  return (
    <Section
      title={onlyContactId ? "Manage this contact" : "Household contacts"}
      marked
      aside={
        !onlyContactId && (
          <button
            type="button"
            onClick={() => {
              setEditing(undefined);
              setManaging(false);
              setAdding(true);
            }}
          >
            Add contact
          </button>
        )
      }
    >
      {notice && (
        <p className="portal-notice" role="status">
          {notice}
        </p>
      )}
      <div className="table-list">
        {contacts.map((contact) => {
          const delivery = invitation(contact);
          const relationshipId = `relationship-${contact.id}`;
          return (
            <article
              key={contact.id}
              className={`household-contact-row${!contact.portalEnabled ? " disabled-row" : ""}`}
            >
              <UserRound />
              <div>
                <strong>{contact.fullName}</strong>
                {!onlyContactId && (
                  <Link
                    id={relationshipId}
                    ref={restoreFocus}
                    to={`/coach/households/${contact.id}`}
                    state={workspace.returnState(relationshipId)}
                  >
                    View relationship
                  </Link>
                )}
                <small>
                  {contact.relationshipLabel ||
                    contact.relationshipType.replaceAll("_", " ")}
                </small>
                <small>{contact.email}</small>
                <ContactResponsibilities contact={contact} />
              </div>
              <div className="household-contact-status">
                <Status tone={contact.portalEnabled ? "good" : "neutral"}>
                  Portal access {contact.portalEnabled ? "on" : "off"}
                </Status>
                <details className="account-contact-details">
                  <summary>Sign-in details</summary>
                  <small>
                    Invitation:{" "}
                    {delivery?.status === "sent"
                      ? "Sent to provider"
                      : delivery?.status || "None recorded"}
                  </small>
                  <small>
                    Account:{" "}
                    {accessStates.data?.items.find(
                      (item) => item.linked_contact_id === contact.id,
                    )?.activation === "signed_in"
                      ? "Has signed in"
                      : accessStates.data?.items.some(
                            (item) => item.linked_contact_id === contact.id,
                          )
                        ? "Awaiting first sign-in"
                        : accessStates.isError
                          ? "Verification unavailable"
                          : isDemo
                            ? "Demo account"
                            : "No linked sign-in"}
                  </small>
                </details>
              </div>
              <div className="household-contact-actions">
                <button
                  onClick={() => {
                    setNotice("");
                    setManaging(false);
                    setEditing(contact);
                  }}
                >
                  Edit contact
                </button>
                <button
                  onClick={() => {
                    setNotice("");
                    setManaging(true);
                    setEditing(contact);
                  }}
                >
                  Manage Access
                </button>
              </div>
            </article>
          );
        })}
      </div>
      {!contacts.length && !adding && (
        <EmptyState
          title="No linked contacts"
          detail="Add a guardian, payer, or other support contact."
        />
      )}
      {(adding || editing) && (
        <Drawer
          className="shb-account-drawer"
          title={
            editing
              ? `${managing ? "Manage Access" : "Edit contact"} · ${editing.fullName}`
              : "Add linked contact"
          }
          description={student.fullName}
          onClose={() => {
            setAdding(false);
            setEditing(undefined);
          }}
        >
          <form
            className="workflow-form household-contact-form"
            onSubmit={save}
          >
            <label>
              Name
              <input
                name="fullName"
                required
                defaultValue={editing?.fullName}
              />
            </label>
            <label>
              Contact email
              <input
                name="email"
                type="email"
                required
                defaultValue={editing?.email}
              />
            </label>
            <label>
              Relationship
              <select
                name="relationshipType"
                defaultValue={
                  editing?.relationshipType ||
                  (student.isMinor ? "guardian" : "support_person")
                }
              >
                <option value="guardian">Guardian</option>
                <option value="support_person">Support person</option>
                <option value="other">Other</option>
              </select>
            </label>
            <label>
              Custom relationship label
              <input
                name="relationshipLabel"
                defaultValue={editing?.relationshipLabel}
                placeholder="Parent, manager, spouse…"
              />
            </label>
            <details className="full disclosure-section" open={managing}>
              <summary>Portal access and permissions</summary>
              <label className="check-row full">
                <input
                  name="portalEnabled"
                  type="checkbox"
                  defaultChecked={editing?.portalEnabled ?? false}
                />
                Allow this person to use the portal
              </label>
              <fieldset className="full option-fieldset">
                <legend>Portal permissions</legend>
                {[
                  ["canViewSchedule", "View schedule", false],
                  ["canManageLessons", "Manage or reschedule lessons", false],
                  [
                    "canViewWork",
                    "View assignments, materials, and shared notes",
                    false,
                  ],
                  ["canManageProfile", "Manage profile", false],
                  ["canViewFinance", "View financial information", false],
                ].map(([name, label, fallback]) => (
                  <label className="check-row" key={String(name)}>
                    <input
                      name={String(name)}
                      type="checkbox"
                      defaultChecked={
                        editing
                          ? Boolean(editing[name as keyof typeof editing])
                          : Boolean(fallback)
                      }
                    />
                    {String(label)}
                  </label>
                ))}
              </fieldset>
            </details>
            <fieldset className="full option-fieldset">
              <legend>Responsibility</legend>
              <p>Responsibility does not grant portal access.</p>
              {(
                [
                  ["isPrimaryPayer", "Primary payer"],
                  ["isPrimarySchedulingContact", "Primary scheduling contact"],
                  [
                    "receivesFinancialEscalations",
                    "Receive financial escalations",
                  ],
                ] as const
              ).map(([key, label]) => {
                const primaryElsewhere =
                  key !== "receivesFinancialEscalations" &&
                  contacts.some(
                    (contact) => contact.id !== editing?.id && contact[key],
                  );
                return (
                  <label className="check-row" key={key}>
                    <input
                      type="checkbox"
                      name={key}
                      defaultChecked={editing?.[key] ?? false}
                      disabled={primaryElsewhere}
                    />
                    {label}
                    {primaryElsewhere && (
                      <small>
                        Another contact already has this assignment. Clear it
                        there first.
                      </small>
                    )}
                  </label>
                );
              })}
            </fieldset>
            <details className="full disclosure-section">
              <summary>Notification preferences</summary>
              <fieldset className="full option-fieldset">
                <legend>Notifications</legend>
                <p>
                  Essential account, scheduling, and payment messages still
                  apply.
                </p>
                <label className="check-row">
                  <input
                    name="canReceiveNotifications"
                    type="checkbox"
                    defaultChecked={editing?.canReceiveNotifications ?? true}
                  />
                  Receive optional notifications
                </label>
                {Object.entries(notificationLabels).map(([key, label]) => (
                  <label className="check-row" key={key}>
                    <input
                      name={`notify-${key}`}
                      type="checkbox"
                      defaultChecked={
                        editing?.notificationPreferences?.[
                          key as keyof typeof editing.notificationPreferences
                        ] ??
                        ((key !== "payments" && key !== "packageBalance") ||
                          student.isMinor)
                      }
                    />
                    {label}
                  </label>
                ))}
              </fieldset>
            </details>
            {editing && impact.data && !!impact.data.sharedPackages.length && (
              <details className="full disclosure-section">
                <summary>Review payer and shared-package impact</summary>
                <ImpactSummary impact={impact.data} />
                <label className="check-row" htmlFor={labelId}>
                  <input
                    id={labelId}
                    name="confirmPayerImpact"
                    type="checkbox"
                  />
                  I reviewed how this payer change can affect future
                  shared-package eligibility.
                </label>
              </details>
            )}
            {editing && impact.isError && (
              <button type="button" onClick={() => void impact.refetch()}>
                Retry payer impact
              </button>
            )}
            {managing && editing && (
              <div className="full stack-actions">
                <Link
                  to={`/coach/students/${student.id}/contacts/${editing.id}`}
                >
                  Contact profile and access details
                </Link>
                {editing.portalEnabled && (
                  <button
                    type="button"
                    className="danger-button"
                    onClick={() => void disable(editing)}
                  >
                    Revoke portal access
                  </button>
                )}
                <small>
                  Revocation preserves the contact and relationship. Mandatory
                  notifications remain subject to studio policy.
                </small>
              </div>
            )}
            {notice && !saving && (
              <p className="full" role="alert">
                {notice}
              </p>
            )}
            <div className="form-actions full">
              <button
                type="button"
                onClick={() => {
                  setAdding(false);
                  setEditing(undefined);
                }}
              >
                Cancel
              </button>
              <button
                className="primary"
                disabled={saving || (!isDemo && !!editing && impact.isPending)}
              >
                {saving ? "Saving…" : "Save contact"}
              </button>
            </div>
          </form>
        </Drawer>
      )}
    </Section>
  );
}

export function HouseholdContactProfile({
  data,
  student,
  busy,
  onInvite,
  isDemo,
}: {
  data: Data;
  student: Student;
  busy: boolean;
  isDemo: boolean;
  onInvite: (
    accountType: "student" | "guardian",
    linkedContactId?: string,
    recover?: boolean,
    expectedEmail?: string,
  ) => Promise<void>;
}) {
  const { state } = useLocation();
  const { contactId = "" } = useParams();
  const accounts = useAccountStates(student, isDemo);
  const [confirm, setConfirm] = useState(false);
  const contact = data.linkedContacts.find(
    (item) => item.id === contactId && item.studentId === student.id,
  );
  if (!contact)
    return (
      <Navigate
        to={`/coach/students/${student.id}/account`}
        state={state}
        replace
      />
    );
  const access = [
    ["Schedule", contact.canViewSchedule],
    ["Manage lessons", contact.canManageLessons],
    ["Work and notes", contact.canViewWork],
    ["Manage profile", contact.canManageProfile],
    ["Payments", contact.canViewFinance],
  ] as const;
  const identity = accounts.data?.items.find(
    (item) => item.linked_contact_id === contact.id,
  );
  const existing = !!(identity || contact.userId);
  const delivery = portalInvitationDelivery(
    data,
    student.id,
    identity?.login_email || contact.email,
  );
  return (
    <div className="two-section-grid household-profile">
      <Section title={contact.fullName} marked>
        <p className="section-intro">
          {contact.relationshipLabel ||
            contact.relationshipType.replaceAll("_", " ")}{" "}
          for {student.preferredName || student.fullName}
        </p>
        <dl className="profile-grid">
          <div>
            <dt>Contact email</dt>
            <dd>{contact.email}</dd>
          </div>
          <div>
            <dt>Login email</dt>
            <dd>
              {identity?.login_email ??
                (existing ? "Verification unavailable" : "No linked sign-in")}
            </dd>
          </div>
          <div>
            <dt>Activation</dt>
            <dd>
              {identity?.activation === "signed_in"
                ? "Has signed in"
                : existing
                  ? "Sign-in not recorded"
                  : "No linked sign-in"}
            </dd>
          </div>
          <div>
            <dt>Timezone</dt>
            <dd>{contact.timezone || "Uses device timezone"}</dd>
          </div>
          <div>
            <dt>Portal access</dt>
            <dd>{contact.portalEnabled ? "Enabled" : "Disabled"}</dd>
          </div>
          <div>
            <dt>Notifications</dt>
            <dd>
              {contact.canReceiveNotifications
                ? "Enabled"
                : "Optional messages off"}
            </dd>
          </div>
        </dl>
        <div className="form-actions">
          {contact.portalEnabled && (
            <button
              type="button"
              className="primary-button"
              disabled={busy || (existing && !identity?.login_email)}
              onClick={() => setConfirm(true)}
            >
              {busy
                ? "Sending…"
                : existing
                  ? "Send secure recovery"
                  : "Send portal invite"}
            </button>
          )}
          <Link
            className="button-link"
            to={`/coach/inbox?student=${encodeURIComponent(student.id)}`}
          >
            <MessageSquare />
            Message household
          </Link>
          <Link
            className="button-link"
            to={`/coach/inbox?student=${encodeURIComponent(student.id)}&recipient=${encodeURIComponent(contact.email)}&email=1`}
          >
            <Mail />
            Email {contact.fullName.split(" ")[0]}
          </Link>
          <Link
            className="button-link"
            to={`/coach/students/${student.id}/account`}
            state={state}
          >
            Student account
          </Link>
        </div>
        {confirm && (
          <Drawer
            title={
              existing
                ? "Confirm secure recovery"
                : "Confirm contact invitation"
            }
            onClose={() => setConfirm(false)}
          >
            <div className="workflow-content">
              <p>
                {contact.fullName} · {student.fullName}
              </p>
              <p>{identity?.login_email || contact.email}</p>
              <div className="form-actions">
                <button type="button" onClick={() => setConfirm(false)}>
                  Cancel
                </button>
                <button
                  className="primary"
                  type="button"
                  onClick={() => {
                    setConfirm(false);
                    void onInvite(
                      "guardian",
                      contact.id,
                      existing,
                      identity?.login_email ?? contact.email,
                    );
                  }}
                >
                  {existing ? "Send recovery link" : "Send invitation"}
                </button>
              </div>
            </div>
          </Drawer>
        )}
        <p className="section-intro">
          {!contact.portalEnabled
            ? "Turn on portal access before inviting this person."
            : delivery?.status === "sent"
              ? `Last invitation sent ${formatStudioDateTime(delivery.updatedAt, data.settings.timezone)}.`
              : delivery
                ? "The invitation is queued with automatic retry protection."
                : "No invitation delivery recorded."}
        </p>
      </Section>
      <Section title="Access & notifications">
        <div className="permission-summary">
          {access.map(([label, enabled]) => (
            <div key={label}>
              <span>{label}</span>
              <Status tone={enabled ? "good" : "neutral"}>
                {enabled ? "Allowed" : "Hidden"}
              </Status>
            </div>
          ))}
        </div>
        <h3>Receives</h3>
        <div className="policy-chips">
          {Object.entries(notificationLabels)
            .filter(
              ([key]) =>
                contact.notificationPreferences?.[
                  key as keyof typeof contact.notificationPreferences
                ],
            )
            .map(([key, label]) => (
              <span key={key}>{label}</span>
            ))}
        </div>
      </Section>
      <LinkedContacts
        data={data}
        student={student}
        isDemo={isDemo}
        onlyContactId={contact.id}
      />
    </div>
  );
}

function SettingToggle({
  title,
  detail,
  checked,
  onChange,
}: {
  title: string;
  detail: string;
  checked: boolean;
  onChange: () => void;
}) {
  return (
    <Toggle
      checked={checked}
      label={title}
      detail={detail}
      onChange={onChange}
    />
  );
}

export function Account({
  data,
  student,
  isDemo,
  onSave,
  onInvite,
  settingCredentials,
}: {
  data: Data;
  student: Student;
  isDemo: boolean;
  onSave: (updates: Partial<Student>) => Promise<void> | void;
  onInvite: (
    accountType: "student" | "guardian",
    linkedContactId?: string,
    recover?: boolean,
    expectedEmail?: string,
  ) => Promise<void>;
  settingCredentials: boolean;
}) {
  const { state } = useLocation();
  const [profileBusy, setProfileBusy] = useState(false);
  const workspace = useWorkspaceNavigation();
  const restoreFocus = useWorkspaceReturnFocus();
  const household = useCoachHouseholds(
    data.studioId,
    "student",
    student.id,
    !isDemo,
  );
  const accounts = useAccountStates(student, isDemo);
  const identity = accounts.data?.items.find(
    (item) => item.account_type === "student",
  );
  const invitation = portalInvitationDelivery(
    data,
    student.id,
    identity?.login_email || student.email || "",
  );
  const accountState =
    identity?.activation === "signed_in"
      ? identity.must_change_password
        ? "Password setup pending"
        : "Has signed in"
      : identity
        ? "Awaiting first sign-in"
        : accounts.isError
          ? "Verification unavailable"
          : !isDemo && accounts.isPending
            ? "Checking account…"
            : student.portalUsername
              ? "Linked sign-in"
              : "No linked sign-in";
  const [photoNotice, setPhotoNotice] = useState("");
  const toggle = (field: "portalEnabled" | "actorPageEligible") =>
    onSave({ [field]: !student[field] });
  const updateProfilePhoto = async (file?: File) => {
    if (!file || profileBusy) return;
    setProfileBusy(true);
    setPhotoNotice("Uploading profile photo…");
    try {
      if (!file.type.startsWith("image/") || file.size > 5 * 1024 * 1024)
        throw new Error("Choose a JPG, PNG, or WebP image smaller than 5 MB.");
      if (isDemo)
        setPhotoNotice("Profile-photo upload is available in production mode.");
      else {
        const uploaded = await uploadStudioFile({
          studioId: data.studioId,
          studentId: student.id,
          entityType: "student",
          entityId: student.id,
          file,
          visibility: "private",
        });
        await onSave({
          profilePhotoAssetId: uploaded.id,
          profilePhotoPosition: { x: 50, y: 50 },
        });
        setPhotoNotice("Student profile photo saved.");
      }
    } catch (reason) {
      setPhotoNotice(
        reason instanceof Error
          ? reason.message
          : "Profile photo could not be saved.",
      );
    } finally {
      setProfileBusy(false);
    }
  };
  const billing = invoiceBilling(student, data.linkedContacts);
  return (
    <div className="student-account-layout">
      <Section title="Student account" marked>
        <dl className="household-account-facts">
          <dt>Account activation</dt>
          <dd>{accountState}</dd>
          <dt>Login email</dt>
          <dd>
            {identity?.login_email ??
              (student.portalUsername
                ? "Verification unavailable"
                : "No linked login email")}
          </dd>
          <dt>Portal access</dt>
          <dd>{student.portalEnabled ? "Enabled" : "Off"}</dd>
          <dt>Booking</dt>
          <dd>
            {student.portalEnabled
              ? "Uses studio booking rules"
              : "Portal booking unavailable"}
          </dd>
        </dl>
        <div className="account-action-row">
          {(accounts.isSuccess || isDemo) && (
            <PortalInvite
              accountType="student"
              email={student.email}
              identity={identity}
              busy={settingCredentials}
              onInvite={onInvite}
            />
          )}
          <SettingToggle
            title="Student workspace"
            detail="Portal access for this learner"
            checked={student.portalEnabled}
            onChange={() => toggle("portalEnabled")}
          />
        </div>
        <details className="account-contact-details">
          <summary>Account details</summary>
          <dl className="household-account-facts">
            <dt>Contact email</dt>
            <dd>{student.email || "No contact email"}</dd>
            <dt>Username</dt>
            <dd>
              {identity?.login_username ||
                student.portalUsername ||
                "No username"}
            </dd>
            <dt>Invitation delivery</dt>
            <dd>
              {invitation?.status === "sent"
                ? "Sent to provider"
                : (invitation?.status ?? "None recorded")}
            </dd>
            <dt>Studio relationship</dt>
            <dd>{student.status === "lead" ? "Interested" : student.status}</dd>
          </dl>
          {!isDemo && (
            <Link to="?setup=1" state={state}>
              Review and reuse an existing contact
            </Link>
          )}
        </details>
      </Section>
      <Section title="Responsibilities" marked>
        <dl className="household-account-facts">
          <dt>Authorized payer</dt>
          <dd>{billing.issueError ? "Needs setup" : billing.recipient.name}</dd>
          <dt>Primary scheduling contact</dt>
          <dd>
            {data.linkedContacts.find(
              (contact) =>
                contact.studentId === student.id &&
                contact.isPrimarySchedulingContact,
            )?.fullName ?? "None assigned"}
          </dd>
          {!isDemo && (
            <>
              <dt>Household</dt>
              <dd>
                <Link
                  id="account-household"
                  ref={restoreFocus}
                  state={workspace.returnState("account-household")}
                  to={
                    household.data
                      ? householdRecordPath(household.data.householdId)
                      : "/coach/households?student=" +
                        encodeURIComponent(student.id)
                  }
                >
                  {household.data?.name ?? "Find or create a household"}
                </Link>
              </dd>
            </>
          )}
        </dl>
        <Link
          className="button-link"
          to={`/coach/students/${student.id}/payments`}
          state={state}
        >
          Open billing, invoices and payment history
        </Link>
      </Section>
      <LinkedContacts data={data} student={student} isDemo={isDemo} />
      <details className="disclosure-section">
        <summary>Profile and visibility</summary>
        <div className="settings-list">
          <div className="account-photo-setting">
            {student.profilePhotoUrl && (
              <ContextPhoto
                src={student.profilePhotoUrl}
                position={student.profilePhotoPosition}
              />
            )}
            <div>
              <strong>Portal profile photo</strong>
              <small>
                Private identity photo. Actor-page headshots stay separate.
              </small>
              <label className="button-link">
                {profileBusy ? "Uploading…" : "Upload photo"}
                <input
                  hidden
                  disabled={profileBusy}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={(event) =>
                    void updateProfilePhoto(event.target.files?.[0])
                  }
                />
              </label>
              {student.profilePhotoAssetId && (
                <button
                  type="button"
                  className="text-button"
                  onClick={() =>
                    void onSave({ profilePhotoAssetId: undefined })
                  }
                >
                  Remove photo
                </button>
              )}
            </div>
          </div>
          {photoNotice && (
            <p className="portal-notice" role="status">
              {photoNotice}
            </p>
          )}
          <SettingToggle
            title="Actor page eligible"
            detail="Allow an approved public actor page for this student."
            checked={student.actorPageEligible}
            onChange={() => toggle("actorPageEligible")}
          />
        </div>
      </details>
      <details className="disclosure-section">
        <summary>Communication</summary>
        <StudentCommunication
          data={data}
          studentId={student.id}
          isDemo={isDemo}
        />
      </details>
    </div>
  );
}

export function StudentPricing({
  data,
  student,
  isDemo,
  onSave,
}: {
  data: Data;
  student: Student;
  isDemo: boolean;
  onSave: (updates: Partial<Student>) => void;
}) {
  const store = useStudioStore();
  const queryClient = useQueryClient();
  const [savingRate, setSavingRate] = useState("");
  const [rateNotice, setRateNotice] = useState("");
  const saveRate = async (
    serviceId: string,
    rule: Data["studentPricingRules"][number] | undefined,
    form: HTMLFormElement,
  ) => {
    const values = new FormData(form),
      service = data.bookingServices.find((item) => item.id === serviceId);
    if (!service) return;
    const priceMinor = Math.round(Number(values.get("price")) * 100),
      depositMinor = Math.round(Number(values.get("deposit") || 0) * 100);
    const locationPriceAdjustments = Object.fromEntries(
      service.locationOptions.map((location) => [
        location,
        Math.round(Number(values.get(`location-${location}`) || 0) * 100),
      ]),
    );
    const reason = String(values.get("privateReason") ?? "");
    const reasonChange =
      reason === (rule?.reason ?? "") ? {} : { reason: reason.trim() };
    setSavingRate(serviceId);
    setRateNotice("");
    try {
      if (isDemo)
        store.transact((draft) => {
          const existing = draft.studentPricingRules.find(
            (row) =>
              row.studentId === student.id && row.serviceId === serviceId,
          );
          if (existing)
            Object.assign(existing, {
              priceMinor,
              depositMinor,
              locationPriceAdjustments,
              ...reasonChange,
              version: existing.version + 1,
              updatedAt: now(),
            });
          else
            draft.studentPricingRules.push({
              id: uid("rate"),
              studioId: draft.studioId,
              studentId: student.id,
              serviceId,
              priceMinor,
              depositMinor,
              locationPriceAdjustments,
              reason: reasonChange.reason ?? "",
              startsAt: now(),
              active: true,
              version: 1,
              updatedAt: now(),
            });
        });
      else {
        await studioCommand("pricing", {
          command: "upsert_student_rate",
          entityId: rule?.id,
          expectedVersion: rule?.version ?? 0,
          payload: {
            studentId: student.id,
            serviceId,
            priceMinor,
            depositMinor,
            locationPriceAdjustments,
            ...reasonChange,
          },
          reason: "Coach saved student-specific pricing",
        });
        await invalidateStudioDomains(queryClient, ["finance"]);
      }
      setRateNotice(`${service.name} pricing saved.`);
    } catch (reason) {
      setRateNotice(
        reason instanceof Error
          ? reason.message
          : "Special pricing could not be saved.",
      );
    } finally {
      setSavingRate("");
    }
  };
  return (
    <details className="disclosure-section" id="student-pricing">
      <summary>Student pricing</summary>
      <SettingToggle
        title="Special pricing"
        detail="Use this student’s rates for new bookings and packages. Existing purchases and renewals keep their price."
        checked={Boolean(student.specialPricingEnabled)}
        onChange={() =>
          void onSave({
            specialPricingEnabled: !student.specialPricingEnabled,
          })
        }
      />
      {student.specialPricingEnabled && (
        <Section title="Student-specific pricing" marked>
          <p className="section-intro">
            Uncustomized services use studio pricing.
          </p>
          {rateNotice && (
            <p className="portal-notice" role="status">
              {rateNotice}
            </p>
          )}
          <div className="special-pricing-list">
            {data.bookingServices.map((service) => {
              const [rule] = data.studentPricingRules
                .filter(
                  (item) =>
                    item.studentId === student.id &&
                    item.serviceId === service.id &&
                    item.active,
                )
                .sort(
                  (left, right) =>
                    right.updatedAt.localeCompare(left.updatedAt) ||
                    left.id.localeCompare(right.id),
                );
              return (
                <details key={service.id}>
                  <summary>
                    <span>
                      <strong>{service.name}</strong>
                      <small>
                        {rule
                          ? `${formatMoney(rule.priceMinor)} custom base price`
                          : `${formatMoney(service.priceMinor)} studio price`}
                      </small>
                    </span>
                    <span>{rule ? "Customized" : "Use studio price"}</span>
                  </summary>
                  <form
                    key={`${student.id}:${rule?.id ?? "new"}:${rule?.version ?? 0}`}
                    onSubmit={(event) => {
                      event.preventDefault();
                      void saveRate(service.id, rule, event.currentTarget);
                    }}
                    className="pricing-rule-form"
                  >
                    <label>
                      Base price (USD)
                      <input
                        name="price"
                        type="number"
                        min="0"
                        step="0.01"
                        defaultValue={
                          (rule?.priceMinor ?? service.priceMinor) / 100
                        }
                      />
                    </label>
                    <label>
                      Deposit (USD)
                      <input
                        name="deposit"
                        type="number"
                        min="0"
                        step="0.01"
                        defaultValue={
                          (rule?.depositMinor ?? service.depositMinor) / 100
                        }
                      />
                    </label>
                    {service.locationOptions.map((location) => (
                      <label key={location}>
                        {location.replaceAll("_", " ")} add-on (USD)
                        <input
                          name={`location-${location}`}
                          type="number"
                          step="0.01"
                          defaultValue={
                            Number(
                              rule?.locationPriceAdjustments?.[location] ??
                                service.locationPriceAdjustments[location] ??
                                0,
                            ) / 100
                          }
                        />
                      </label>
                    ))}
                    <label
                      htmlFor={`student-rate-reason-${student.id}-${service.id}`}
                    >
                      Private pricing reason
                      <textarea
                        id={`student-rate-reason-${student.id}-${service.id}`}
                        name="privateReason"
                        rows={3}
                        defaultValue={rule?.reason ?? ""}
                      />
                    </label>
                    <button
                      className="primary-button"
                      disabled={Boolean(savingRate)}
                    >
                      {savingRate === service.id
                        ? "Saving…"
                        : `Save ${service.name} pricing`}
                    </button>
                  </form>
                </details>
              );
            })}
          </div>
        </Section>
      )}
      <Section title="Studio details">
        <dl className="detail-list">
          <div>
            <dt>Status</dt>
            <dd>{student.status}</dd>
          </div>
          <div>
            <dt>Default lesson rate</dt>
            <dd>
              {student.defaultRateMinor
                ? formatMoney(student.defaultRateMinor)
                : "Studio default"}
            </dd>
          </div>
          <div>
            <dt>Drive folder</dt>
            <dd>
              {student.driveFolderUrl ? (
                <a
                  href={student.driveFolderUrl}
                  target="_blank"
                  rel="noreferrer"
                >
                  Open folder
                </a>
              ) : (
                "Not connected"
              )}
            </dd>
          </div>
          <div>
            <dt>Tags</dt>
            <dd>{student.tags?.join(", ") || "—"}</dd>
          </div>
        </dl>
      </Section>
    </details>
  );
}
