import "./gifts.css";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { Drawer, Section, Status } from "../../components/Primitives";
import { studioCommand } from "../../data/bookingCommands";
import { useSearchIdentity } from "../../data/globalSearch";
import { formatMoney } from "../../domain/finance";
import type { Student } from "../../domain/model";
import { invalidateStudioDomains } from "../../hooks/useStudio";
import { GiftCopyLink } from "./GiftCopyLink";
import { giftDeadline, giftRequest, type GiftSummary } from "./giftApi";

const states: Record<string, string> = {
  issued: "Unclaimed",
  transfer_pending: "Awaiting recipient acceptance",
  claim_pending: "Claim submitted",
  redeemed: "Approved · credits issued",
  revoked: "Revoked",
  deadline_passed: "Claim deadline passed",
};
type RecordRow = {
  id: string;
  certificateId: string;
  title: string;
  status: string;
  claimBy: string;
  quantity: number;
};
type Contact = {
  mode: string;
  name: string;
  email: string;
  actor?: string;
  message?: string;
  experience?: string;
  consent?: boolean;
};
type Detail = GiftSummary & {
  id: string;
  certificateId: string;
  state: string;
  service: string;
  issuedOn: string;
  category: string;
  packageId?: string;
  recipient?: { id: string; name: string };
  claim?: Contact;
  transfer?: Contact;
  transferUntil?: string;
  verified: boolean;
  eligibleStudents: string[];
  approvedEmail?: string;
  issuedEmail?: string;
  emailAvailable: boolean;
  mail?: Record<string, { status: string; at: string }>;
  notes?: string;
  intendedActor?: string;
  balance: { available: number; reserved: number };
  audit: { action: string; at: string }[];
};
type Listing = {
  records: RecordRow[];
  total: number;
  overview: Record<string, number>;
  services: { id: string; name: string; duration: number }[];
};

export function GiftManagement({
  students,
  isDemo,
}: {
  students: Student[];
  isDemo: boolean;
}) {
  const client = useQueryClient();
  const identity = useSearchIdentity();
  const [filter, setFilter] = useState({ search: "", status: "", page: 0 });
  const [record, setRecord] = useState<string>();
  const [create, setCreate] = useState(false);
  const [issueRecipient, setIssueRecipient] = useState({ name: "", email: "" });
  const [code, setCode] = useState("");
  const [link, setLink] = useState("");
  const [linkKind, setLinkKind] = useState("");
  const [correcting, setCorrecting] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const draftKey = useRef<string>(undefined);
  const [student, setStudent] = useState("");
  const [confirmAction, setConfirmAction] = useState<
    "revoke" | "reopen" | "rotate"
  >();
  const listing = useQuery({
    queryKey: ["gift-management", identity, filter],
    enabled: Boolean(identity) && !isDemo,
    queryFn: ({ signal }) => giftRequest<Listing>("list", filter, signal),
  });
  const detail = useQuery({
    queryKey: ["gift-detail", identity, record],
    enabled: Boolean(identity && record),
    queryFn: ({ signal }) =>
      giftRequest<Detail>("detail", { id: record }, signal),
  });
  const gift = detail.data;
  const contact = gift?.claim;
  const matchingStudents = contact
    ? students.filter(
        (option) =>
          gift?.eligibleStudents?.includes(option.id) ||
          (contact.mode === "guardian"
            ? option.isMinor &&
              option.fullName.trim().toLowerCase() ===
                contact.actor?.trim().toLowerCase() &&
              option.guardianEmail?.toLowerCase() === contact.email
            : !option.isMinor && option.email?.toLowerCase() === contact.email),
      )
    : [];
  const selected =
    student || (matchingStudents.length === 1 ? matchingStudents[0].id : "");
  const ready = Boolean(gift?.eligibleStudents?.includes(selected));
  const reviewLabel =
    gift?.state === "claim_pending"
      ? gift.verified
        ? gift.eligibleStudents?.length
          ? "Ready for review"
          : "Needs account setup"
        : gift.claim?.mode === "guardian"
          ? "Awaiting guardian email verification"
          : "Awaiting email verification"
      : gift
        ? states[gift.state]
        : "";
  const deliveryLabel = (value?: string) =>
    value === "accepted"
      ? "Submitted to email provider"
      : value === "sending"
        ? "Preparing email"
        : value === "uncertain"
          ? "Email submission could not be confirmed"
          : value === "failed"
            ? "Email could not be sent"
            : "No automated email sent";

  if (isDemo) return null;

  function reset() {
    setCode("");
    setLink("");
    setLinkKind("");
    setCorrecting(false);
    setIssueRecipient({ name: "", email: "" });
    setError("");
    setNotice("");
    setStudent("");
    setConfirmAction(undefined);
  }

  async function act(action: string, values: Record<string, unknown> = {}) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await giftRequest<{
        id?: string;
        privateCode?: string;
        link?: string;
        delivery?: string;
      }>(
        action,
        { id: record, ...values },
        undefined,
        action === "create" ? draftKey.current : undefined,
      );
      setLink(response.link || "");
      setLinkKind(response.link ? action : "");
      if (action === "correct_claim_email") setCorrecting(false);
      if (action !== "send_certificate") setCode(response.privateCode || "");
      if (action === "create") {
        setCreate(false);
        setRecord(response.id);
      }
      setConfirmAction(undefined);
      setNotice(
        action === "approve"
          ? `Gift approved. Lesson credits were issued. ${deliveryLabel(response.delivery)}.`
          : action === "onboarding"
            ? "Verified booking identity prepared. You can approve the gift now."
            : response.link
            ? "Private link ready to share."
            : response.delivery
              ? deliveryLabel(response.delivery)
              : "Gift updated.",
      );
      await Promise.all([
        client.invalidateQueries({ queryKey: ["gift-management", identity] }),
        client.invalidateQueries({ queryKey: ["gift-detail", identity] }),
      ]);
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "The gift could not be updated.",
      );
    } finally {
      setBusy(false);
      pending.current = false;
    }
  }

  function createGift(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = Object.fromEntries(new FormData(event.currentTarget));
    void act("create", {
      ...form,
      quantity: Number(form.quantity),
      retailMinor: Math.round(Number(form.retail) * 100),
      transferable: form.transferable === "on",
      intendedActor: form.intendedActor || undefined,
      recipientEmail: form.recipientEmail || undefined,
    });
  }

  async function createLearner() {
    if (
      !gift?.claim ||
      !gift.verified ||
      matchingStudents.length ||
      pending.current
    )
      return;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      const claimant = gift.claim;
      const guardian = claimant.mode === "guardian";
      const result = await studioCommand("students", {
        command: "create",
        expectedVersion: 0,
        idempotencyKey: `gift-learner:${gift.id}`,
        reason: "Coach reviewed a verified gift claim",
        payload: {
          fullName: guardian ? claimant.actor : claimant.name,
          email: guardian ? undefined : claimant.email,
          isMinor: guardian,
          guardianName: guardian ? claimant.name : undefined,
          guardianEmail: guardian ? claimant.email : undefined,
          leadSource: "Gift certificate",
        },
      });
      setStudent(result.resource.id);
      setNotice(
        "Learner created. Open the record or prepare the verified booking identity.",
      );
      await invalidateStudioDomains(client, ["students"]);
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "The learner could not be created.",
      );
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return (
    <Section
      title="Gift certificates"
      aside={
        <button
          type="button"
          onClick={() => {
            reset();
            draftKey.current = crypto.randomUUID();
            setCreate(true);
          }}
        >
          Create complimentary gift
        </button>
      }
    >
      {listing.data && (
        <div className="account-metrics">
          {Object.entries({
            issued: "Certificates issued",
            awaiting: "Awaiting review",
            unclaimed: "Unclaimed",
            redeemed: "Redeemed",
            lessons: "Lessons awarded",
            remaining: "Lessons still owed",
            retailMinor: "Retail value gifted",
            collectedMinor: "Revenue collected",
          }).map(([key, label]) => (
            <div key={key}>
              <small>{label}</small>
              <strong>
                {key.endsWith("Minor")
                  ? formatMoney(listing.data.overview[key], "USD")
                  : listing.data.overview[key]}
              </strong>
            </div>
          ))}
        </div>
      )}
      <form
        className="raffle-form"
        onSubmit={(event) => {
          event.preventDefault();
          const fields = new FormData(event.currentTarget);
          setFilter({
            search: String(fields.get("search")),
            status: String(fields.get("status")),
            page: 0,
          });
        }}
      >
        <label htmlFor="gift-manage-search">
          Search gifts
          <input
            id="gift-manage-search"
            name="search"
            type="search"
            maxLength={100}
          />
        </label>
        <label htmlFor="gift-manage-status">
          Status
          <select id="gift-manage-status" name="status">
            <option value="">All statuses</option>
            {Object.entries(states).map(([value, label]) => (
              <option value={value} key={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <div>
          <button type="submit">Apply filters</button>
        </div>
      </form>
      {listing.isError && (
        <p role="alert">
          Gift certificates could not load.{" "}
          <button type="button" onClick={() => void listing.refetch()}>
            Retry
          </button>
        </p>
      )}
      {listing.isFetching && <p role="status">Loading gifts…</p>}
      {listing.data?.records.length === 0 && (
        <p>No matching gift certificates.</p>
      )}
      <div className="table-list">
        {listing.data?.records.map((item) => (
          <article key={item.id}>
            <div>
              <strong>{item.title}</strong>
              <small>
                {item.certificateId} · {item.quantity}{" "}
                {item.quantity === 1 ? "lesson" : "lessons"}
              </small>
            </div>
            <Status tone={item.status === "claim_pending" ? "warn" : "neutral"}>
              {states[item.status]}
            </Status>
            <button
              type="button"
              onClick={() => {
                reset();
                setRecord(item.id);
              }}
            >
              Review <span className="sr-only">{item.certificateId}</span>
            </button>
          </article>
        ))}
      </div>
      {listing.data && listing.data.total > 20 && (
        <div className="inline-actions">
          <button
            type="button"
            disabled={filter.page === 0}
            onClick={() => setFilter({ ...filter, page: filter.page - 1 })}
          >
            Previous
          </button>
          <span>
            Page {filter.page + 1} of {Math.ceil(listing.data.total / 20)}
          </span>
          <button
            type="button"
            disabled={(filter.page + 1) * 20 >= listing.data.total}
            onClick={() => setFilter({ ...filter, page: filter.page + 1 })}
          >
            Next
          </button>
        </div>
      )}

      {create && (
        <Drawer
          title="Create complimentary gift"
          onClose={() => {
            if (!busy) setCreate(false);
          }}
        >
          <form className="raffle-form" onSubmit={createGift} aria-busy={busy}>
            <label htmlFor="gift-manage-title">
              Gift title
              <input
                id="gift-manage-title"
                name="title"
                required
                minLength={2}
                maxLength={120}
              />
            </label>
            <label htmlFor="gift-manage-serviceId">
              Virtual lesson service
              <select id="gift-manage-serviceId" name="serviceId" required>
                <option value="">Choose a service</option>
                {listing.data?.services.map((service) => (
                  <option key={service.id} value={service.id}>
                    {service.name} · {service.duration} min
                  </option>
                ))}
              </select>
            </label>
            <label htmlFor="gift-manage-quantity">
              Lesson quantity
              <input
                id="gift-manage-quantity"
                name="quantity"
                required
                type="number"
                min={1}
                max={100}
                defaultValue={1}
              />
            </label>
            <label htmlFor="gift-manage-retail">
              Retail value (USD)
              <input
                id="gift-manage-retail"
                name="retail"
                required
                type="number"
                min={0}
                max={100000}
                step="0.01"
              />
            </label>
            <label htmlFor="gift-manage-occasion">
              Occasion
              <input
                id="gift-manage-occasion"
                name="occasion"
                required
                minLength={2}
                maxLength={120}
              />
            </label>
            <label htmlFor="gift-manage-category">
              Category
              <select id="gift-manage-category" name="category">
                <option>Complimentary gift</option>
                <option>Raffle</option>
                <option>Community promotion</option>
              </select>
            </label>
            <label htmlFor="gift-manage-claimBy">
              Claim deadline (Eastern Time)
              <input
                id="gift-manage-claimBy"
                name="claimBy"
                required
                type="date"
              />
            </label>
            <label htmlFor="gift-manage-recipient">
              Existing learner (optional)
              <select
                id="gift-manage-recipient"
                defaultValue=""
                onChange={(event) => {
                  const learner = students.find(
                    (option) => option.id === event.target.value,
                  );
                  setIssueRecipient({
                    name: learner?.fullName ?? "",
                    email:
                      (learner?.isMinor
                        ? learner.guardianEmail
                        : learner?.email) ?? "",
                  });
                }}
              >
                <option value="">
                  Choose a learner or enter a recipient below
                </option>
                {students
                  .filter((option) =>
                    option.isMinor ? option.guardianEmail : option.email,
                  )
                  .map((option) => (
                    <option key={option.id} value={option.id}>
                      {option.fullName}
                    </option>
                  ))}
              </select>
            </label>
            <label htmlFor="gift-manage-intendedActor">
              Intended actor (optional)
              <input
                id="gift-manage-intendedActor"
                name="intendedActor"
                maxLength={120}
                value={issueRecipient.name}
                onChange={(event) =>
                  setIssueRecipient({
                    ...issueRecipient,
                    name: event.target.value,
                  })
                }
              />
            </label>
            <label htmlFor="gift-manage-recipientEmail">
              Send certificate to (optional)
              <input
                id="gift-manage-recipientEmail"
                name="recipientEmail"
                type="email"
                maxLength={254}
                value={issueRecipient.email}
                onChange={(event) =>
                  setIssueRecipient({
                    ...issueRecipient,
                    email: event.target.value,
                  })
                }
              />
              <small>
                Enter the recipient’s email to send their certificate and
                private code. Leave blank for a raffle or printed gift.
              </small>
            </label>
            <label htmlFor="gift-manage-message">
              Personal message (optional)
              <textarea
                id="gift-manage-message"
                name="message"
                maxLength={500}
              />
            </label>
            <label htmlFor="gift-manage-notes">
              Private notes (optional)
              <textarea id="gift-manage-notes" name="notes" maxLength={500} />
            </label>
            <label className="raffle-choice" htmlFor="gift-manage-transferable">
              <input
                id="gift-manage-transferable"
                name="transferable"
                type="checkbox"
                defaultChecked
              />{" "}
              Transferable before redemption
            </label>
            {error && <p role="alert">{error}</p>}
            <button type="submit" className="primary" disabled={busy}>
              {busy ? "Creating…" : "Create gift"}
            </button>
          </form>
        </Drawer>
      )}

      {record && (
        <Drawer
          title={gift?.title ?? "Gift certificate"}
          onClose={() => {
            if (!busy) {
              setRecord(undefined);
              reset();
            }
          }}
        >
          {detail.isError && (
            <p role="alert">
              The certificate could not load.{" "}
              <button type="button" onClick={() => void detail.refetch()}>
                Retry
              </button>
            </p>
          )}
          {detail.isPending && <p role="status">Loading certificate…</p>}
          {gift && (
            <>
              <p>
                {gift.certificateId} · {reviewLabel} · {gift.category}
              </p>
              <p>
                {gift.service} · {gift.quantity} × {gift.duration} minutes ·
                Virtual
              </p>
              <p>
                {gift.occasion} · Issued {giftDeadline(gift.issuedOn)} · Claim
                by {giftDeadline(gift.claimBy)} ET
              </p>
              <p>
                {formatMoney(gift.retailMinor, gift.currency)} retail · $0.00
                collected
              </p>
              {gift.intendedActor && <p>Intended actor {gift.intendedActor}</p>}
              {gift.issuedEmail && (
                <p>
                  Certificate email · {gift.issuedEmail} ·{" "}
                  {deliveryLabel(gift.mail?.certificate?.status)}.
                </p>
              )}
              {gift.notes && <p>Private notes: {gift.notes}</p>}
              {gift.packageId && (
                <p>
                  Credits issued · {gift.balance.available} available ·{" "}
                  {gift.balance.reserved} reserved
                </p>
              )}
              {gift.recipient && (
                <Link to={`/coach/students/${gift.recipient.id}/payments`}>
                  {gift.recipient.name}’s credits
                </Link>
              )}
              {gift.transfer && (
                <p>
                  Transfer from {gift.transfer.name} ({gift.transfer.email}) to{" "}
                  {gift.transfer.actor}.
                </p>
              )}
              {gift.transferUntil && (
                <p>
                  Current transfer token expires{" "}
                  {new Date(gift.transferUntil).toLocaleString("en-US", {
                    timeZone: "America/New_York",
                  })}{" "}
                  ET.
                </p>
              )}
              {gift.claim && (
                <>
                  <h3>Claim details</h3>
                  <p>
                    {gift.claim.name} · {gift.claim.email} ·{" "}
                    {gift.verified
                      ? "Email verified"
                      : "Email verification pending"}
                  </p>
                  <p>
                    {deliveryLabel(gift.mail?.verification?.status)}.{" "}
                    {gift.emailAvailable
                      ? ""
                      : "Share a private verification link directly when needed."}
                  </p>
                  {gift.claim.actor && (
                    <p>Actor {gift.claim.actor} · Guardian consent recorded</p>
                  )}
                  {gift.claim.experience && <p>{gift.claim.experience}</p>}
                  {gift.claim.message && <p>{gift.claim.message}</p>}
                </>
              )}
              {notice && <p role="status">{notice}</p>}
              {error && <p role="alert">{error}</p>}
              <fieldset className="raffle-form" disabled={busy}>
                <legend>Gift actions</legend>
                {gift.state === "claim_pending" && !gift.verified && (
                  <>
                    <p>
                      The recipient must open their verification link and
                      confirm their email before you can approve the gift.
                    </p>
                    {gift.emailAvailable && (
                      <button
                        className="primary"
                        type="button"
                        onClick={() => void act("send_verification")}
                      >
                        {gift.mail?.verification?.status === "accepted"
                          ? "Resend verification email"
                          : "Send verification email"}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void act("verification_link")}
                    >
                      Create private verification link
                    </button>
                    {correcting ? (
                      <form
                        className="raffle-form"
                        onSubmit={(event) => {
                          event.preventDefault();
                          void act("correct_claim_email", {
                            email: new FormData(event.currentTarget).get(
                              "email",
                            ),
                          });
                        }}
                      >
                        <label htmlFor="gift-coach-email">
                          Corrected email
                          <input
                            id="gift-coach-email"
                            name="email"
                            type="email"
                            maxLength={254}
                            defaultValue={gift.claim?.email}
                            required
                          />
                        </label>
                        <button type="submit">
                          Save and invalidate previous verification link
                        </button>
                      </form>
                    ) : (
                      <button type="button" onClick={() => setCorrecting(true)}>
                        Correct recipient email
                      </button>
                    )}
                  </>
                )}
                {gift.state === "claim_pending" && gift.verified && (
                  <>
                    <label htmlFor="gift-manage-learner">
                      Learner record
                      <select
                        id="gift-manage-learner"
                        value={selected}
                        onChange={(event) => setStudent(event.target.value)}
                      >
                        <option value="">Choose the verified learner</option>
                        {student &&
                          !students.some((option) => option.id === student) && (
                            <option value={student}>New linked learner</option>
                          )}
                        {matchingStudents.map((option) => (
                          <option value={option.id} key={option.id}>
                            {option.fullName}
                          </option>
                        ))}
                      </select>
                    </label>
                    {selected && (
                      <Link to={`/coach/students/${selected}`}>
                        Review learner and guardian access
                      </Link>
                    )}
                    <p>
                      {ready
                        ? `${gift.quantity} × ${gift.duration}-minute virtual ${gift.quantity === 1 ? "lesson will be added" : "lessons will be added"} to the selected learner’s account.`
                        : "Set up or link learner access for the verified email before issuing the gift."}
                    </p>
                    <button
                      className="primary"
                      type="button"
                      disabled={!ready}
                      onClick={() =>
                        void act("approve", { studentId: selected })
                      }
                    >
                      Approve & issue gifted lessons
                    </button>
                    {selected && !ready && (
                      <button
                        type="button"
                        onClick={() =>
                          void act("onboarding", { studentId: selected })
                        }
                      >
                        Prepare verified booking identity
                      </button>
                    )}
                    {!matchingStudents.length && !selected && (
                      <button
                        type="button"
                        onClick={() => void createLearner()}
                      >
                        Create learner from verified claim
                      </button>
                    )}
                  </>
                )}
                {gift.state === "redeemed" && gift.approvedEmail && (
                  <>
                    <p>
                      Approval email · {gift.approvedEmail} ·{" "}
                      {deliveryLabel(gift.mail?.approval?.status)}.
                    </p>
                    {gift.emailAvailable && (
                      <button
                        type="button"
                        onClick={() => void act("send_approval")}
                      >
                        Send or resend approval email
                      </button>
                    )}
                    <button type="button" onClick={() => void act("personal_booking_link")}>
                      Create a private booking link
                    </button>
                    {linkKind === "personal_booking_link" && link && (
                      <GiftCopyLink
                        multiline
                        label="Copy approval and booking message"
                        link={`Your gift is ready to book! Choose a time for your gifted lesson using this personal link: ${link}\nYour gift covers the full cost. No account or credit card is required. Keep this link private and ask your coach for a new one if it expires.`}
                      />
                    )}
                  </>
                )}
                {gift.state === "transfer_pending" && (
                  <button
                    type="button"
                    onClick={() => void act("transfer_link")}
                  >
                    Replace transfer link
                  </button>
                )}
                {["issued", "claim_pending", "transfer_pending"].includes(
                  gift.state,
                ) && (
                  <>
                    <form
                      className="raffle-form"
                      onSubmit={(event) => {
                        event.preventDefault();
                        void act("extend", {
                          claimBy: new FormData(event.currentTarget).get(
                            "claimBy",
                          ),
                        });
                      }}
                    >
                      <label htmlFor="gift-manage-claimBy">
                        New claim deadline (Eastern Time)
                        <input
                          id="gift-manage-claimBy"
                          name="claimBy"
                          type="date"
                          required
                        />
                      </label>
                      <button type="submit">Extend deadline</button>
                    </form>
                    {gift.state === "issued" ? (
                      !gift.certificateId.startsWith("HPAC-2026-") && (
                        <button
                          type="button"
                          onClick={() => setConfirmAction("rotate")}
                        >
                          Rotate private code
                        </button>
                      )
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmAction("reopen")}
                      >
                        Return gift to unclaimed
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setConfirmAction("revoke")}
                    >
                      Revoke unredeemed gift
                    </button>
                  </>
                )}
                {confirmAction && (
                  <>
                    <p>
                      {confirmAction === "rotate"
                        ? "The existing printed code and any open claim sessions will stop working."
                        : "This closes the current claim or transfer and invalidates its links."}
                    </p>
                    <button
                      type="button"
                      onClick={() => void act(confirmAction)}
                    >
                      Confirm {confirmAction}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmAction(undefined)}
                    >
                      Cancel
                    </button>
                  </>
                )}
              </fieldset>
              {link && (
                <>
                  <p>
                    Share this link privately with the intended recipient.
                    Creating a replacement invalidates the preceding gift
                    verification or transfer link.
                  </p>
                  {linkKind === "verification_link" && gift.claim && (
                    <GiftCopyLink
                      multiline
                      label="Copy verification message"
                      link={`Hi ${gift.claim.name}! Please confirm ${gift.claim.email} so I can approve your gift. Open this private link and choose Verify my email: ${link}`}
                    />
                  )}
                  <GiftCopyLink
                    key={link}
                    link={link}
                    label="Copy private link"
                  />
                </>
              )}
              {code && gift.issuedEmail && gift.emailAvailable && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void act("send_certificate", { code })}
                >
                  Send certificate again
                </button>
              )}
              {code && gift.issuedEmail && (
                <GiftCopyLink
                  multiline
                  label="Copy certificate message"
                  link={`Your Coach’D gift: ${gift.title}. Claim it at ${window.location.origin}/gift/claim with this private redemption code: ${code}. You have ${gift.quantity} × ${gift.duration}-minute virtual ${gift.quantity === 1 ? "lesson" : "lessons"}, with $0.00 due for eligible bookings. Keep your code private.`}
                />
              )}
              {code && (
                <>
                  <article className="gift-print-ticket">
                    <p>Coach’D gift certificate · {gift.certificateId}</p>
                    <h2>{gift.title}</h2>
                    <p>
                      {gift.quantity}{" "}
                      {gift.quantity === 1 ? "lesson" : "lessons"} ·{" "}
                      {gift.duration} minutes each · Virtual
                    </p>
                    <p>
                      {gift.occasion} ·{" "}
                      {formatMoney(gift.retailMinor, gift.currency)} retail
                      value · Complimentary
                    </p>
                    <p>
                      Claim by {giftDeadline(gift.claimBy)} ET at{" "}
                      {window.location.origin}/gift/claim
                    </p>
                    <p>
                      All lessons are for one actor. Scheduling depends on coach
                      availability. No cash redemption.
                    </p>
                    <div className="gift-print-code">
                      <strong>Detachable private redemption code</strong>
                      <p>{code}</p>
                    </div>
                  </article>
                  <p>
                    Print or save this code now. It disappears when this panel
                    closes.
                  </p>
                  <button type="button" onClick={() => window.print()}>
                    Print certificate and private code
                  </button>
                </>
              )}
              <details>
                <summary>Audit history</summary>
                <ul>
                  {gift.audit.map((event, index) => (
                    <li key={`${event.at}-${index}`}>
                      {states[event.action.slice(5)] ||
                        event.action.slice(5).replaceAll("_", " ")}{" "}
                      · {new Date(event.at).toLocaleString()}
                    </li>
                  ))}
                </ul>
              </details>
            </>
          )}
        </Drawer>
      )}
    </Section>
  );
}
