import { ContextPhoto } from "../../components/ContextPhoto";
import { CoachBillingContact } from "../finance/CoachBillingContact";
import { CoachBillingSummary } from "../finance/CoachBillingSummary";
import { useQueryClient, useQuery } from "@tanstack/react-query";
import { loadHouseholdAccess } from "../../data/studioOperations";
import { usePrivateIdentity } from "../../hooks/usePrivateIdentity";
import { Mail, MessageSquare, UserRound } from "lucide-react";
import { useState, type FormEvent } from "react";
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
  label,
  email,
  username,
  busy,
  onInvite,
}: {
  accountType: "student" | "guardian";
  label: string;
  email?: string;
  username?: string;
  busy: boolean;
  onInvite: (
    accountType: "student" | "guardian",
    linkedContactId?: string,
  ) => Promise<void>;
}) {
  return (
    <div className="credential-form">
      <div>
        <strong>{label}</strong>
        <small>
          {email || `Add a ${accountType} email in Student information first.`}{" "}
          {username ? `Current username: ${username}. ` : ""}
          Sending an invite generates the username and one-time password
          automatically. The recipient creates a private password at first
          sign-in.
        </small>
      </div>
      <div className="form-actions">
        <button
          type="button"
          className="primary"
          disabled={busy || !email}
          onClick={() => void onInvite(accountType)}
        >
          {busy
            ? "Sending…"
            : username
              ? `Send new ${accountType} invite`
              : `Send ${accountType} invite`}
        </button>
      </div>
    </div>
  );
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
  busy,
  onInvite,
  isDemo,
  onlyContactId,
}: {
  data: Data;
  student: Student;
  busy: boolean;
  isDemo: boolean;
  onlyContactId?: string;
  onInvite: (
    accountType: "student" | "guardian",
    linkedContactId?: string,
  ) => Promise<void>;
}) {
  const queryClient = useQueryClient();
  const identity = usePrivateIdentity();
  const accessStates = useQuery({
    queryKey: ["household-access", identity, student.id],
    queryFn: ({ signal }) => loadHouseholdAccess(student.id, signal),
    enabled: !isDemo && !!identity,
  });
  const store = useStudioStore();
  const [editing, setEditing] = useState<Data["linkedContacts"][number]>();
  const [adding, setAdding] = useState(false);
  const [managing, setManaging] = useState(false);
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
    const values = new FormData(event.currentTarget);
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
        canViewFinance: values.get("canViewFinance") === "on",
        canReceiveNotifications: values.get("canReceiveNotifications") === "on",
        isPrimaryPayer: values.get("isPrimaryPayer") === "on",
        isPrimarySchedulingContact:
          values.get("isPrimarySchedulingContact") === "on",
        receivesFinancialEscalations:
          values.get("receivesFinancialEscalations") === "on",
        notificationPreferences: preferences,
        portalEnabled: values.get("portalEnabled") === "on",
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
        await invalidateStudioDomains(queryClient, ["students", "households"]);
      setAdding(false);
      setEditing(undefined);
      setNotice("Linked contact saved.");
    } catch (reason) {
      setNotice(
        reason instanceof Error
          ? reason.message
          : "Linked contact could not be saved.",
      );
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
        await invalidateStudioDomains(queryClient, ["students", "households"]);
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
      <p className="section-intro">
        Guardians and support people receive only the access you choose.
      </p>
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
                    Connected relationship
                  </Link>
                )}
                <small>
                  {contact.relationshipLabel ||
                    contact.relationshipType.replaceAll("_", " ")}{" "}
                  · {contact.email}
                  {contact.isPrimaryPayer ? " · Primary payer" : ""}
                  {contact.isPrimarySchedulingContact
                    ? " · Scheduling contact"
                    : ""}
                </small>
              </div>
              <div className="household-contact-status">
                <Status tone={contact.portalEnabled ? "good" : "neutral"}>
                  Portal access {contact.portalEnabled ? "on" : "off"}
                </Status>
                <small>
                  Invitation:{" "}
                  {delivery?.status === "sent"
                    ? "sent to delivery provider"
                    : delivery?.status || "not created"}
                </small>
                <small>
                  Account:{" "}
                  {accessStates.data?.items.find(
                    (a) => a.linked_contact_id === contact.id,
                  )?.activation === "signed_in"
                    ? "has signed in"
                    : accessStates.data?.items.some(
                          (a) => a.linked_contact_id === contact.id,
                        )
                      ? "provisioned; sign-in not yet recorded"
                      : accessStates.isError
                        ? "verification unavailable"
                        : isDemo
                          ? "demo account"
                          : "not provisioned"}
                </small>
              </div>
              <div className="household-contact-actions">
                <button
                  onClick={() => {
                    setManaging(false);
                    setEditing(contact);
                  }}
                >
                  Edit contact
                </button>
                <button
                  onClick={() => {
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
          detail="Adult students can have support people too; access is never limited to minor guardians."
        />
      )}
      {(adding || editing) && (
        <Drawer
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
              Email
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
                  defaultChecked={editing?.portalEnabled ?? true}
                />
                Allow this person to use the portal
              </label>
              <fieldset className="full option-fieldset">
                <legend>Portal permissions</legend>
                {[
                  ["canViewSchedule", "View schedule", true],
                  ["canManageLessons", "Manage or reschedule lessons", false],
                  ["canViewWork", "View work and notes", true],
                  ["canManageProfile", "Manage profile", false],
                  ["canViewFinance", "View payments", student.isMinor],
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
            <details className="full disclosure-section" open={managing}>
              <summary>Notification preferences</summary>
              <fieldset className="full option-fieldset">
                <legend>Notifications</legend>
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
                    {["accountAccess", "scheduleChanges", "payments"].includes(
                      key,
                    ) && (
                      <small>
                        Critical messages cannot be disabled when applicable.
                      </small>
                    )}
                  </label>
                ))}
              </fieldset>
            </details>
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
                    disabled={busy}
                    onClick={() => void onInvite("guardian", editing.id)}
                  >
                    Send invitation or reset credentials
                  </button>
                )}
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
              <button className="primary">Save contact</button>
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
  ) => Promise<void>;
}) {
  const { state } = useLocation();
  const { contactId = "" } = useParams();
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
  const delivery = portalInvitationDelivery(data, student.id, contact.email);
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
            <dt>Email</dt>
            <dd>{contact.email}</dd>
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
              disabled={busy}
              onClick={() => void onInvite("guardian", contact.id)}
            >
              {busy
                ? "Sending…"
                : delivery?.status === "failed"
                  ? "Retry portal invite"
                  : delivery?.status === "sent"
                    ? "Send new portal invite"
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
        <p className="section-intro">
          {!contact.portalEnabled
            ? "Turn on portal access before inviting this person."
            : delivery?.status === "sent"
              ? `Last invitation sent ${formatStudioDateTime(delivery.updatedAt, data.settings.timezone)}.`
              : delivery
                ? "The invitation is queued with automatic retry protection."
                : "They can sign in with this Google email now, or you can send a username and temporary-password invitation."}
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
        busy={busy}
        onInvite={onInvite}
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
  ) => Promise<void>;
  settingCredentials: boolean;
}) {
  const { state } = useLocation();
  const [profileBusy, setProfileBusy] = useState(false);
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
  return (
    <div className="student-account-layout">
      <Section title="Access & visibility" marked>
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
            title="Student workspace"
            detail="Allow this student or guardian to access shared lessons, practice, and materials."
            checked={student.portalEnabled}
            onChange={() => toggle("portalEnabled")}
          />
          <SettingToggle
            title="Actor page eligible"
            detail="Allow an approved public actor page for this student."
            checked={student.actorPageEligible}
            onChange={() => toggle("actorPageEligible")}
          />
          <PortalInvite
            accountType="student"
            label="Student login"
            email={student.email}
            username={student.portalUsername}
            busy={settingCredentials}
            onInvite={onInvite}
          />
        </div>
      </Section>
      <LinkedContacts
        data={data}
        student={student}
        busy={settingCredentials}
        onInvite={onInvite}
        isDemo={isDemo}
      />
      <div className="coach-account-billing">
        <CoachBillingSummary
          data={data}
          studentId={student.id}
          isDemo={isDemo}
        />
        <CoachBillingContact data={data} student={student} isDemo={isDemo} />
        <Link
          className="button-link"
          to={`/coach/students/${student.id}/payments`}
          state={state}
        >
          Open billing, invoices and payment history
        </Link>
      </div>
      <StudentCommunication
        data={data}
        studentId={student.id}
        isDemo={isDemo}
      />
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
