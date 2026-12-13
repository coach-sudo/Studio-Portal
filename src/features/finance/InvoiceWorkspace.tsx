import { InvoiceCorrection, InvoiceHistory } from "./InvoiceCorrection";
import { invoiceCorrection } from "../../domain/invoices";
import { currencyMinorDigits } from "../../domain/displayCurrency";
import { DisplayMoney } from "./PreferredMoney";
import { WritingArea } from "../../components/WritingArea";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, FileText, Plus } from "lucide-react";
import { useId, useRef, useState, type FormEvent } from "react";
import { supabase } from "../../lib/supabase";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import {
  packageCoverageSchema,
  packageCoverageReasons,
} from "./packageInvoiceCoverage";
import {
  Dialog,
  Drawer,
  EmptyState,
  Section,
  Status,
  ListControls,
  usePagedList,
} from "../../components/Primitives";
import { studioCommand } from "../../data/bookingCommands";
import { useSearchIdentity } from "../../data/globalSearch";
import { useInvoices } from "../../data/invoices";
import { lessonCreditDebit, reserveDemoCredits } from "../../domain/credits";
import { packageOffer } from "../../domain/packagePricing";
import {
  formatCurrencyAmount,
  formatMoney,
  studentBalanceMinor,
} from "../../domain/finance";
import {
  lessonInvoiceFor,
  verifiedInvoiceLesson,
  invoiceDue,
  invoiceLineTotal,
  type Invoice,
  type InvoiceLine,
  type PackageInvoiceSelection,
} from "../../domain/invoices";
import type { StudioSnapshot } from "../../domain/model";
import {
  formatStudioDate,
  formatStudioDateTime,
  studioDateKey,
} from "../../domain/presentation";
import { invalidateStudioDomains } from "../../hooks/useStudio";
import { useStudioStore } from "../../state/StudioStore";
import { InvoiceDocument } from "./InvoiceDocument";
import { invoiceBilling } from "../../domain/invoiceBilling";
import { LessonInvoiceComposer } from "./LessonInvoiceComposer";
import { InvoicePayerSetup } from "./InvoicePayerSetup";
import { InvoicePackageAllocations } from "./InvoicePackageAllocations";
import {
  PrivatePackageOption,
  type PreparedPackageOption,
} from "./PrivatePackageOption";
import "./InvoiceWorkspace.css";

export function InvoiceWorkspace({
  data,
  isDemo,
  studentId,
  readOnly = false,
  canViewSchedule = false,
  lessonId,
  openComposer,
  openPackageComposer,
  onComposerDismiss,
}: {
  data: StudioSnapshot;
  isDemo: boolean;
  studentId?: string;
  readOnly?: boolean;
  canViewSchedule?: boolean;
  lessonId?: string;
  openComposer?: boolean;
  openPackageComposer?: boolean;
  onComposerDismiss?: () => void;
}) {
  const fields = useId();
  const { state } = useLocation();
  const query = useInvoices(isDemo, data.invoices, readOnly),
    client = useQueryClient(),
    store = useStudioStore();
  const [params, setParams] = useSearchParams(),
    [internalEditor, setEditing] = useState<Invoice | "new" | "lessons">(),
    [contextInvoice, setContextInvoice] = useState<string>(),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState(""),
    [payment, setPayment] = useState(""),
    [method, setMethod] = useState<"cash" | "bank">("cash"),
    [review, setReview] = useState<{
      recipients: string[];
      issueError?: string;
    }>(),
    [search, setSearch] = useState(""),
    [statusFilter, setStatusFilter] = useState(""),
    [deliveryFilter, setDeliveryFilter] = useState(""),
    [sort, setSort] = useState("newest");
  const [correcting, setCorrecting] = useState<Invoice>();
  const editing =
    internalEditor ??
    (!query.isLoading && !query.error
      ? openPackageComposer
        ? "new"
        : openComposer
          ? "lessons"
          : undefined
      : undefined);
  function dismissEditor() {
    setEditing(undefined);
    if (openComposer || openPackageComposer) onComposerDismiss?.();
  }
  const invoices = (query.data ?? []).filter(
    (i) =>
      (!studentId || i.student_id === studentId) &&
      (!readOnly || i.status !== "draft"),
  );
  const visibleInvoices = readOnly
    ? invoices
    : invoices
        .filter(
          (invoice) =>
            (!statusFilter || invoice.status === statusFilter) &&
            (!deliveryFilter ||
              (invoice.delivery?.status ?? "not_sent") === deliveryFilter) &&
            [
              invoice.number,
              invoice.recipient.name,
              invoice.recipient.studentName,
            ].some((value) =>
              value?.toLowerCase().includes(search.trim().toLowerCase()),
            ),
        )
        .sort((a, b) =>
          sort === "due"
            ? a.due_date.localeCompare(b.due_date)
            : b.created_at.localeCompare(a.created_at),
        );
  const invoicePage = usePagedList(visibleInvoices);
  const record = invoices.find(
    (i) => i.id === (lessonId ? contextInvoice : params.get("invoice")),
  );
  const identity = useSearchIdentity();
  const details = useQuery({
    queryKey: ["invoice-billing-details", identity, record?.id],
    enabled: !!identity && !!record && record.status !== "draft" && !isDemo,
    queryFn: async () => {
      const result = await supabase!.rpc("invoice_billing_details", {
        p_invoice: record!.id,
      });
      if (result.error) throw result.error;
      return result.data as Invoice["billingDetails"] | null;
    },
    gcTime: 0,
    retry: false,
  });
  const selected =
    record && details.data && !details.isError
      ? { ...record, billingDetails: details.data }
      : record;
  const selectedStudent = selected?.student_id;
  const paymentUnit =
    10 ** currencyMinorDigits(selected?.currency ?? data.settings.currency);
  const paymentDue = selected ? invoiceDue(selected) : 0;
  const paymentMinor = payment
    ? Math.round(Number(payment) * paymentUnit)
    : paymentDue;
  const payer = useQuery({
    queryKey: ["training-payment-payers", identity, selectedStudent],
    enabled: !isDemo && readOnly && !!identity && !!selectedStudent,
    queryFn: async () => {
      const { resource } = await studioCommand(
        "invoices",
        {
          command: "training_payers",
          expectedVersion: 0,
          payload: { studentIds: [selectedStudent] },
          reason: "Check invoice payment authority",
        },
        identity ?? undefined,
      );
      return (resource.studentIds as string[]).includes(selectedStudent ?? "");
    },
  });
  const canPayInvoice = !readOnly || isDemo || payer.data === true;
  const canSettleInvoice =
    canPayInvoice && !!selected && invoiceDue(selected) > 0;
  const requestedLesson =
    !readOnly && studentId
      ? data.lessons.find(
          (lesson) =>
            lesson.id === (lessonId ?? params.get("billLesson")) &&
            lesson.studentId === studentId,
        )
      : undefined;
  const canPrepare =
    !!requestedLesson &&
    verifiedInvoiceLesson(data, requestedLesson, requestedLesson.studentId);
  const existingLessonInvoice =
    requestedLesson &&
    (invoices.find(
      (invoice) =>
        invoice.id === requestedLesson.invoiceId && invoice.status !== "void",
    ) ??
      lessonInvoiceFor(invoices, requestedLesson.id));
  const initial = typeof editing === "object" ? editing : undefined;
  const exactLessons =
    editing === "lessons" ||
    (!!initial?.items.length &&
      initial.items.every((line) => line.verifiedLesson));
  function deliveryLabel(invoice: Invoice) {
    const delivery = invoice.delivery!;
    return (
      (delivery.version != null && delivery.version < invoice.version
        ? "Earlier version · "
        : "") + deliveryLabels[delivery.status]
    );
  }
  const deliveryLabels = {
    not_sent: "Email not sent yet",
    queued: "Email queued",
    sending: "Email sending",
    sent: "Accepted by Gmail",
    failed: "Email delivery failed",
    suppressed: "Email stopped; review invoice or payer settings",
    cancelled: "Email cancelled",
    unknown: "Email status unavailable",
  };
  const logo = useQuery({
    queryKey: [
      "invoice-logo",
      readOnly,
      selected?.id,
      selected?.branding.logoStoragePath,
    ],
    enabled: !!selected?.branding.logoStoragePath && !isDemo,
    staleTime: 30 * 60000,
    queryFn: async () =>
      (await import("./downloadInvoice")).invoiceLogoUrl(selected!.id),
  });
  const logoUrl = selected?.branding.logoStoragePath
    ? isDemo
      ? data.settings.branding.logoUrl
      : logo.data
    : selected?.branding.logoUrl;
  function open(id: string) {
    setNotice("");
    setPayment("");
    setReview(undefined);
    if (lessonId) {
      setContextInvoice(id);
      return;
    }
    setParams(
      (p) => {
        p.set("invoice", id);
        return p;
      },
      { state },
    );
  }
  function close() {
    setNotice("");
    if (lessonId) {
      setContextInvoice(undefined);
      setReview(undefined);
      return;
    }
    setParams(
      (p) => {
        p.delete("invoice");
        return p;
      },
      { state },
    );
    setReview(undefined);
  }
  async function refresh() {
    await client.invalidateQueries({ queryKey: ["invoices"] });
    await invalidateStudioDomains(client, [
      "finance",
      "lessons",
      "booking",
      "messaging",
    ]);
    await client.invalidateQueries({ queryKey: ["credit-account"] });
  }
  function storeDemo(invoice: Invoice) {
    store.transact((draft) => {
      draft.invoices = [
        ...(draft.invoices ?? []).filter((i) => i.id !== invoice.id),
        invoice,
      ];
    });
  }
  async function command(
    action: string,
    payload: Record<string, unknown> = {},
  ) {
    if (!selected || busy) return;
    setBusy(true);
    setNotice("");
    let sendNotice = "Invoice approved and queued for sending.";
    try {
      if (isDemo) {
        if (action === "checkout")
          throw new Error(
            "Online payment is available on live invoices. No demo payment was created.",
          );
        if (action === "preview_recipients") {
          const student = data.students.find(
            (entry) => entry.id === selected.student_id,
          );
          const billing =
            student && invoiceBilling(student, data.linkedContacts);
          setReview({
            recipients: billing?.recipients ?? [],
            issueError: billing?.deliveryError,
          });
          return;
        }
        if (action === "send") {
          setReview(undefined);
          setNotice("Demo approval recorded. No email was sent.");
          return;
        }
        const inv = structuredClone(selected);
        if (action === "void") {
          if (inv.paid_minor || inv.credit_minor)
            throw new Error("A settled invoice cannot be voided.");
          inv.status = "void";
          store.transact((draft) => {
            for (const line of inv.items)
              for (const id of line.lessonIds) {
                const lesson = draft.lessons.find(
                  (l) => l.id === id && l.invoiceId === inv.id,
                );
                if (
                  lesson &&
                  !lesson.paidMinor &&
                  ["due", "waived"].includes(lesson.paymentStatus ?? "")
                ) {
                  lesson.priceMinor = line.originalLesson?.priceMinor;
                  lesson.paymentStatus = line.originalLesson
                    ?.paymentStatus as typeof lesson.paymentStatus;
                  lesson.serviceId = line.originalLesson?.serviceId;
                  lesson.invoiceId = undefined;
                }
              }
          });
        } else if (action === "apply_lesson_credit") {
          const line = inv.items.find((l) => l.id === payload.lineId);
          if (
            !line ||
            line.lessonIds.length !== 1 ||
            line.cancelled ||
            line.waivedMinor ||
            line.unitMinor <= 0 ||
            line.paidMinor ||
            line.creditMinor
          )
            throw new Error("Choose one unpaid linked lesson.");
          store.transact((draft) => {
            const lesson = draft.lessons.find(
              (l) => l.id === line.lessonIds[0],
            );
            if (!lesson) throw new Error("Lesson not found.");
            const pkg = draft.packages
              .filter(
                (p) =>
                  p.studentId === inv.student_id &&
                  (!p.expiresAt ||
                    Date.parse(p.expiresAt) >
                      Math.max(Date.now(), Date.parse(lesson.startsAt))) &&
                  draft.creditEntries
                    .filter((e) => e.packageId === p.id)
                    .reduce((n, e) => n + e.quantity, 0) > 0,
              )
              .sort((a, b) =>
                (a.expiresAt ?? "9999").localeCompare(b.expiresAt ?? "9999"),
              )[0];
            if (
              !draft.packages.some(
                (p) =>
                  p.studentId === inv.student_id &&
                  lessonCreditDebit(draft.creditEntries, lesson.id, p.id) > 0,
              )
            ) {
              if (!pkg) throw new Error("No valid credit available.");
              draft.creditEntries.push({
                id: crypto.randomUUID(),
                packageId: pkg.id,
                lessonId: lesson.id,
                kind: "reservation",
                quantity: -1,
                reason: `Invoice ${inv.number}`,
                createdAt: new Date().toISOString(),
              });
              lesson.packageId = pkg.id;
              lesson.paymentStatus = "paid_by_credit";
            }
          });
          line.creditMinor = line.quantity * line.unitMinor;
          inv.credit_minor += line.creditMinor;
        } else {
          const amount = Number(payload.amountMinor);
          if (
            !Number.isInteger(amount) ||
            amount <= 0 ||
            amount > invoiceDue(inv)
          )
            throw new Error("Enter an amount within the outstanding balance.");
          let remaining = amount;
          store.transact((draft) => {
            if (
              action === "apply_account_credit" &&
              amount >
                studentBalanceMinor(
                  inv.student_id,
                  draft.payments,
                  inv.currency,
                )
            )
              throw new Error("Insufficient dollar balance.");
            draft.payments.push({
              id: crypto.randomUUID(),
              studentId: inv.student_id,
              kind:
                action === "apply_account_credit" ? "adjustment" : "payment",
              accountCredit: action === "apply_account_credit",
              amountMinor: amount,
              currency: inv.currency,
              reason: `Invoice ${inv.number}`,
              createdAt: new Date().toISOString(),
            });
            for (const line of inv.items) {
              const take = Math.min(
                remaining,
                line.quantity * line.unitMinor -
                  line.paidMinor -
                  line.creditMinor,
              );
              line.paidMinor += take;
              remaining -= take;
              if (
                take &&
                line.kind === "package" &&
                !line.packageId &&
                line.paidMinor === line.quantity * line.unitMinor
              ) {
                const def = draft.packageDefinitions.find(
                  (d) => d.id === line.referenceId,
                );
                if (!def) throw new Error("Package not found.");
                const id = crypto.randomUUID();
                line.packageId = id;
                draft.packages.push({
                  id,
                  definitionId: def.id,
                  studentId: inv.student_id,
                  name: line.description,
                  priceMinor: line.quantity * line.unitMinor,
                  currency: inv.currency,
                  expiresAt: line.expirationDays
                    ? new Date(
                        Date.now() + line.expirationDays * 86400000,
                      ).toISOString()
                    : undefined,
                  autoApply:
                    draft.packages
                      .filter((p) => p.studentId === inv.student_id)
                      .every((p) => p.autoApply) &&
                    draft.packages.some((p) => p.studentId === inv.student_id),
                  version: 1,
                  updatedAt: new Date().toISOString(),
                });
                draft.creditEntries.push({
                  id: crypto.randomUUID(),
                  packageId: id,
                  quantity:
                    line.creditQuantity ?? line.quantity * def.sessionCount,
                  kind: "purchase",
                  reason: `Invoice ${inv.number}`,
                  createdAt: new Date().toISOString(),
                });
              }
              if (take && line.lessonIds.length) {
                const l = draft.lessons.find((l) => l.id === line.lessonIds[0]);
                if (l) {
                  l.paidMinor = line.paidMinor;
                  l.paymentStatus =
                    line.paidMinor === line.quantity * line.unitMinor
                      ? "paid"
                      : "partially_paid";
                  l.version++;
                  for (const b of draft.bookings.filter(
                    (b) =>
                      b.studentId === inv.student_id &&
                      draft.lessonParticipants.some(
                        (p) => p.bookingId === b.id && p.lessonId === l.id,
                      ),
                  )) {
                    b.paidMinor = draft.lessonParticipants
                      .filter((p) => p.bookingId === b.id)
                      .reduce(
                        (n, p) =>
                          n +
                          (draft.lessons.find((l) => l.id === p.lessonId)
                            ?.paidMinor ?? 0),
                        0,
                      );
                    b.paymentStatus = draft.lessonParticipants
                      .filter((p) => p.bookingId === b.id)
                      .every((p) =>
                        ["paid", "paid_by_credit", "waived"].includes(
                          draft.lessons.find((l) => l.id === p.lessonId)
                            ?.paymentStatus ?? "",
                        ),
                      )
                      ? "paid"
                      : "partially_paid";
                    b.version++;
                  }
                }
              }
            }
            reserveDemoCredits(draft, inv.student_id);
          });
          inv.paid_minor += amount;
        }
        if (inv.status !== "void")
          inv.status = invoiceDue(inv) === 0 ? "paid" : "partially_paid";
        inv.version++;
        storeDemo(inv);
      } else {
        const result = await studioCommand("invoices", {
          command: action,
          entityId: selected.id,
          expectedVersion: selected.version,
          payload: { ...payload, returnTo: readOnly ? "student" : "coach" },
          reason: `Reviewed invoice ${selected.number}`,
        });
        if (action === "checkout" && result.resource.url) {
          window.location.assign(result.resource.url);
          return;
        }
        if (action === "preview_recipients") {
          setReview(result.resource);
          return;
        }
        if (action === "send" && result.resource.status === "already_approved")
          sendNotice =
            "Email already approved for this invoice version. Check its delivery status.";
        await refresh();
      }
      setPayment("");
      setReview(undefined);
      setNotice(action === "send" ? sendNotice : "Invoice updated.");
    } catch (error) {
      setNotice(
        error instanceof Error
          ? error.message
          : "Invoice could not be updated.",
      );
    } finally {
      setBusy(false);
    }
  }
  async function saveInvoice(
    value: Invoice,
    status: "draft" | "open",
    idempotencyKey: string,
  ) {
    if (isDemo) {
      const existing = initial;
      const now = new Date().toISOString();
      for (const line of value.items) {
        if (line.kind === "package") {
          const def = data.packageDefinitions.find(
            (p) => p.id === line.referenceId,
          );
          if (!def) throw new Error("Package not found.");
          line.creditQuantity = line.quantity * def.sessionCount;
          line.expirationDays = def.expirationDays ?? null;
        }
        if (line.lessonIds.length) {
          const lesson = data.lessons.find((l) => l.id === line.lessonIds[0]);
          if (!lesson) throw new Error("Lesson not found.");
          if (
            status !== "draft" &&
            (data.invoices ?? []).some(
              (i) =>
                !["draft", "void"].includes(i.status) &&
                i.items.some((l) => l.lessonIds.includes(lesson.id)),
            )
          )
            throw new Error("This lesson is already invoiced.");
          line.originalLesson = {
            priceMinor: lesson.priceMinor,
            paymentStatus: lesson.paymentStatus,
            serviceId: lesson.serviceId,
          };
        }
      }
      const invoice = {
        ...value,
        id: existing?.id ?? crypto.randomUUID(),
        number:
          existing?.number ??
          `INV-${new Date().getFullYear()}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
        studio_id: data.studioId,
        status:
          status === "draft"
            ? "draft"
            : value.total_minor === 0
              ? "paid"
              : "open",
        version: (existing?.version ?? 0) + 1,
        created_at: existing?.created_at ?? now,
      } as Invoice;
      storeDemo(invoice);
      store.transact((draft) => {
        if (status !== "draft")
          for (const line of invoice.items)
            for (const id of line.lessonIds) {
              const l = draft.lessons.find((l) => l.id === id);
              if (l) {
                l.invoiceId = invoice.id;
                l.priceMinor = line.unitMinor;
                if (l.paymentStatus !== "paid_by_credit")
                  l.paymentStatus = line.unitMinor === 0 ? "waived" : "due";
              }
            }
      });
      dismissEditor();
      open(invoice.id);
      setNotice(
        status === "draft"
          ? "Draft saved. No email was sent."
          : `Demo invoice issued for ${invoice.recipient.name}. No email was sent.`,
      );
    } else {
      const result = await studioCommand("invoices", {
        command: "save",
        entityId: initial?.id,
        expectedVersion: initial?.version ?? 0,
        payload: {
          ...value,
          status,
          exactLessons,
          emailOnIssue: false,
          ...((exactLessons ||
            value.items.some((line) => line.packageCoverage)) && {
            reviewedRecipient: value.recipient,
          }),
        },
        reason: "Coach saved invoice",
        idempotencyKey,
      });
      await refresh();
      dismissEditor();
      open(result.resource.id);
      setNotice(
        result.delivery?.message
          ? result.delivery.message
          : status === "draft"
            ? "Draft saved. No email was sent."
            : "Invoice issued. You can review and send it from the invoice.",
      );
    }
  }
  const accountMinor = selected
    ? Math.max(
        0,
        studentBalanceMinor(
          selected.student_id,
          data.payments,
          selected.currency,
        ),
      )
    : 0;
  return (
    <div className="invoice-workspace">
      {!lessonId && (
        <Section
          title="Invoices"
          aside={
            !readOnly && (
              <div className="header-actions">
                {!onComposerDismiss && (
                  <button
                    className="primary"
                    disabled={query.isLoading || !!query.error}
                    onClick={() => setEditing("lessons")}
                  >
                    <Plus size={16} />{" "}
                    {studentId ? "Send invoice" : "Create invoice"}
                  </button>
                )}
                <button onClick={() => setEditing("new")}>
                  Invoice services or packages
                </button>
              </div>
            )
          }
        >
          {requestedLesson && (
            <div className="portal-notice">
              <p>
                <strong>{requestedLesson.topic}</strong> ·{" "}
                {studioDateKey(
                  requestedLesson.startsAt,
                  data.settings.timezone,
                )}
              </p>
              {existingLessonInvoice ? (
                <button
                  type="button"
                  onClick={() => open(existingLessonInvoice.id)}
                >
                  View linked invoice
                </button>
              ) : canPrepare ? (
                <button
                  type="button"
                  onClick={() => setEditing("lessons")}
                  disabled={query.isLoading || !!query.error}
                >
                  Prepare lesson invoice
                </button>
              ) : (
                <p>Review this lesson’s payment history before billing.</p>
              )}
            </div>
          )}
          {query.isLoading && <p role="status">Loading invoices…</p>}
          {query.error && (
            <div role="alert">
              <p>{query.error.message}</p>
              <button onClick={() => void query.refetch()}>
                Retry loading invoices
              </button>
            </div>
          )}
          {!readOnly && invoices.length > 0 && (
            <div className="header-actions student-billing-controls">
              <label htmlFor={`${fields}-invoice-search`}>
                Search invoices
                <input
                  id={`${fields}-invoice-search`}
                  type="search"
                  value={search}
                  onChange={(event) => {
                    setSearch(event.target.value);
                    invoicePage.setPage(1);
                  }}
                />
              </label>
              <label htmlFor={`${fields}-invoice-status`}>
                Status
                <select
                  id={`${fields}-invoice-status`}
                  value={statusFilter}
                  onChange={(event) => {
                    setStatusFilter(event.target.value);
                    invoicePage.setPage(1);
                  }}
                >
                  <option value="">All statuses</option>
                  <option value="draft">Draft</option>
                  <option value="open">Issued</option>
                  <option value="partially_paid">Partially paid</option>
                  <option value="paid">Paid</option>
                  <option value="void">Void</option>
                </select>
              </label>
              <label htmlFor={`${fields}-invoice-delivery`}>
                Delivery
                <select
                  id={`${fields}-invoice-delivery`}
                  value={deliveryFilter}
                  onChange={(event) => {
                    setDeliveryFilter(event.target.value);
                    invoicePage.setPage(1);
                  }}
                >
                  <option value="">All delivery statuses</option>
                  {Object.entries(deliveryLabels).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <label htmlFor={`${fields}-invoice-sort`}>
                Sort by
                <select
                  id={`${fields}-invoice-sort`}
                  value={sort}
                  onChange={(event) => {
                    setSort(event.target.value);
                    invoicePage.setPage(1);
                  }}
                >
                  <option value="newest">Newest first</option>
                  <option value="due">Due date</option>
                </select>
              </label>
            </div>
          )}
          <div className="table-list">
            {(readOnly ? invoices : invoicePage.visible).map((inv) => (
              <article key={inv.id}>
                <FileText />
                <div>
                  <strong>
                    {inv.number} · {inv.recipient.name}
                  </strong>
                  <small>
                    Due {inv.due_date} · {inv.items.length} item(s)
                  </small>
                  {!isDemo && inv.delivery && (
                    <small>{deliveryLabel(inv)}</small>
                  )}
                </div>
                <Status
                  tone={
                    inv.status === "paid"
                      ? "good"
                      : inv.status === "void"
                        ? "neutral"
                        : "warn"
                  }
                >
                  {readOnly && inv.status !== "void"
                    ? invoiceDue(inv)
                      ? "Unpaid"
                      : "Paid"
                    : inv.status === "open"
                      ? "Issued"
                      : inv.status.replaceAll("_", " ")}
                </Status>
                <strong>
                  <DisplayMoney
                    minor={invoiceDue(inv)}
                    currency={inv.currency}
                  />
                </strong>
                <button onClick={() => open(inv.id)}>View invoice</button>
              </article>
            ))}
          </div>
          {!readOnly && (
            <ListControls
              page={invoicePage.page}
              pageCount={invoicePage.pageCount}
              pageSize={invoicePage.pageSize}
              total={invoicePage.total}
              onPage={invoicePage.setPage}
              onPageSize={invoicePage.setPageSize}
              label="invoices"
            />
          )}
          {invoices.length > 0 && !visibleInvoices.length && (
            <EmptyState
              title="No matching invoices"
              detail="Change or clear the invoice filters."
            />
          )}
          {!query.isLoading && !query.error && !invoices.length && (
            <EmptyState
              title="No invoices yet"
              detail={
                readOnly
                  ? "Your studio’s invoices will appear here."
                  : "Choose a student and services or packages to create your first invoice."
              }
            />
          )}
          {notice && (
            <p className="portal-notice" role="status">
              {notice}
            </p>
          )}
        </Section>
      )}
      {lessonId && existingLessonInvoice && (
        <button onClick={() => open(existingLessonInvoice.id)}>
          {existingLessonInvoice.status === "draft"
            ? "Open draft invoice"
            : "View linked invoice"}
        </button>
      )}
      {lessonId && canPrepare && !existingLessonInvoice && (
        <button
          className="primary"
          disabled={query.isLoading || !!query.error}
          onClick={() => setEditing("lessons")}
        >
          Send invoice
        </button>
      )}
      {lessonId && query.error && (
        <button onClick={() => void query.refetch()}>
          Retry loading invoices
        </button>
      )}
      {editing &&
        (exactLessons ? (
          <LessonInvoiceComposer
            data={data}
            isDemo={isDemo}
            invoices={invoices}
            studentId={studentId}
            lessonId={
              canPrepare && !existingLessonInvoice
                ? requestedLesson?.id
                : undefined
            }
            initial={initial}
            onClose={dismissEditor}
            onSave={saveInvoice}
            onOpen={(invoice) => {
              dismissEditor();
              open(invoice.id);
            }}
          />
        ) : (
          <InvoiceEditor
            data={data}
            isDemo={isDemo}
            studentId={studentId}
            initial={initial}
            packageOnly={Boolean(openPackageComposer)}
            preferredOfferingId={params.get("offering") ?? undefined}
            onClose={dismissEditor}
            onSave={saveInvoice}
          />
        ))}
      {correcting && !readOnly && !isDemo && selected?.id === correcting.id && (
        <InvoiceCorrection
          key={correcting.id}
          invoice={correcting}
          services={data.bookingServices}
          onClose={() => {
            setCorrecting(undefined);
            void query.refetch();
          }}
          onSaved={async () => {
            setCorrecting(undefined);
            setNotice("Invoice corrected. No email sent.");
            setPayment("");
            await refresh();
          }}
        />
      )}
      {selected && !editing && !review && correcting?.id !== selected.id && (
        <Drawer
          title={selected.number}
          description={`${selected.recipient.name} · ${selected.status === "open" ? "Issued" : selected.status.replaceAll("_", " ")}`}
          onClose={() => !busy && close()}
        >
          {details.isError && (
            <p role="alert">
              Billing details unavailable.{" "}
              <button onClick={() => void details.refetch()}>
                Retry details
              </button>
            </p>
          )}
          <div className="header-actions invoice-record-actions">
            <button
              disabled={
                details.isLoading ||
                details.isError ||
                busy ||
                (isDemo && !!selected.branding.logoStoragePath && !logoUrl)
              }
              onClick={async () => {
                setBusy(true);
                try {
                  const pdf = await import("./downloadInvoice");
                  await pdf.downloadInvoice(selected, isDemo, logoUrl);
                } catch (e) {
                  setNotice(
                    e instanceof Error
                      ? e.message
                      : "PDF could not be downloaded.",
                  );
                } finally {
                  setBusy(false);
                }
              }}
            >
              <Download size={16} /> Download PDF
            </button>
            {!readOnly &&
              !isDemo &&
              invoiceCorrection(selected) !== "locked" && (
                <button
                  disabled={busy || details.isLoading || details.isError}
                  onClick={() => setCorrecting(selected)}
                >
                  Edit invoice
                </button>
              )}
            {!readOnly && selected.status === "draft" && (
              <button onClick={() => setEditing(selected)}>
                Edit / issue draft
              </button>
            )}
            {!readOnly && !["draft", "void"].includes(selected.status) && (
              <button
                disabled={busy}
                onClick={() => void command("preview_recipients")}
              >
                Review and send
              </button>
            )}
            {!readOnly &&
              !selected.paid_minor &&
              !selected.credit_minor &&
              !selected.checkout_key &&
              selected.status !== "void" && (
                <button
                  disabled={busy}
                  onClick={() => {
                    if (
                      window.confirm(
                        "Void this invoice? Linked unpaid charges will be removed.",
                      )
                    )
                      void command("void");
                  }}
                >
                  Void invoice
                </button>
              )}
          </div>
          {logo.error && (
            <p role="alert">
              The saved studio logo could not be loaded. Refresh before
              downloading the PDF.
            </p>
          )}
          {!readOnly &&
            !isDemo &&
            !details.isLoading &&
            !details.isError &&
            selected.status !== "draft" && (
              <InvoiceHistory
                key={selected.id + ":" + selected.version}
                invoice={selected}
              />
            )}
          <InvoiceLinks
            invoice={selected}
            data={data}
            coach={!readOnly}
            schedule={canViewSchedule}
          />
          <InvoiceDocument
            invoice={selected}
            logoUrl={logoUrl}
            paymentBusy={busy || Boolean(selected.checkout_key)}
            learnerView={readOnly}
            onPay={
              canPayInvoice
                ? () =>
                    void command("checkout", {
                      amountMinor: invoiceDue(selected),
                    })
                : undefined
            }
          />
          {!readOnly &&
            !isDemo &&
            (selected.items.some(
              (line) => line.packageCoverageCount !== undefined,
            ) ||
              (["open", "partially_paid"].includes(selected.status) &&
                selected.items.length === 1 &&
                selected.items[0].kind === "package" &&
                !selected.items[0].packageId)) && (
              <InvoicePackageAllocations
                key={selected.id}
                invoice={selected}
                timezone={data.settings.timezone}
              />
            )}
          {!isDemo && !readOnly && selected.delivery && (
            <p role="status" className="portal-notice">
              {selected.delivery.error === "delivery_outcome_unverified"
                ? readOnly
                  ? "Email delivery could not be confirmed."
                  : "Gmail acceptance is uncertain. Check Gmail Sent before sending another email."
                : deliveryLabel(selected)}
              {selected.delivery.error &&
              selected.delivery.error !== "delivery_outcome_unverified"
                ? `. ${selected.delivery.error}`
                : ""}
            </p>
          )}
          {readOnly && invoiceDue(selected) > 0 && payer.data === false && (
            <p className="portal-notice">
              The designated payer can pay this invoice.
            </p>
          )}
          {canPayInvoice && selected.checkout_key && (
            <Section title="Online payment pending">
              <p>
                {readOnly
                  ? "This payment is processing. You can check its status here."
                  : "This payment is reserved while checkout is open or processing. Check its status before recording another payment or applying credits."}
              </p>
              <div className="header-actions">
                <button
                  disabled={busy}
                  onClick={() => void command("check_checkout")}
                >
                  Check payment status
                </button>
                <button
                  disabled={busy}
                  onClick={() => void command("cancel_checkout")}
                >
                  Cancel open checkout
                </button>
              </div>
            </Section>
          )}
          {canSettleInvoice && !selected.checkout_key && (
            <Section title="Settle this invoice">
              {readOnly && (
                <p className="invoice-payable">
                  <small>Amount charged</small>{" "}
                  <strong>
                    <DisplayMoney
                      minor={paymentMinor}
                      currency={selected.currency}
                      payable
                    />
                  </strong>
                </p>
              )}
              <form
                className="invoice-payment-form"
                onSubmit={(e: FormEvent) => {
                  e.preventDefault();
                  void command(readOnly ? "checkout" : "record_payment", {
                    amountMinor: paymentMinor,
                    method,
                  });
                }}
              >
                <label>
                  Amount ({selected.currency})
                  <input
                    type="number"
                    min={1 / paymentUnit}
                    max={paymentDue / paymentUnit}
                    step={1 / paymentUnit}
                    required
                    value={payment || String(paymentDue / paymentUnit)}
                    onChange={(e) => setPayment(e.target.value)}
                  />
                </label>
                {!readOnly && (
                  <label>
                    Received by
                    <select
                      value={method}
                      onChange={(e) =>
                        setMethod(e.target.value as "cash" | "bank")
                      }
                    >
                      <option value="cash">Cash</option>
                      <option value="bank">Bank transfer</option>
                    </select>
                  </label>
                )}
                <button className="primary" disabled={busy}>
                  {readOnly ? "Pay online" : "Record payment"}
                </button>
                {!readOnly && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void command("checkout", {
                        amountMinor: paymentMinor,
                      })
                    }
                  >
                    Pay online
                  </button>
                )}
              </form>
              {accountMinor > 0 && (
                <button
                  disabled={busy}
                  onClick={() =>
                    void command("apply_account_credit", {
                      amountMinor: Math.min(accountMinor, invoiceDue(selected)),
                    })
                  }
                >
                  Apply{" "}
                  {formatMoney(
                    Math.min(accountMinor, invoiceDue(selected)),
                    selected.currency,
                  )}{" "}
                  account credit
                </button>
              )}
              {selected.items
                .filter(
                  (l) =>
                    l.kind === "service" &&
                    l.lessonIds.length === 1 &&
                    !l.cancelled &&
                    !l.waivedMinor &&
                    l.unitMinor > 0 &&
                    !l.paidMinor &&
                    !l.creditMinor,
                )
                .map((l) => (
                  <div className="header-actions" key={l.id}>
                    <span>{l.description}</span>
                    <button
                      disabled={busy}
                      onClick={() =>
                        void command("apply_lesson_credit", { lineId: l.id })
                      }
                    >
                      Apply one lesson credit
                    </button>
                  </div>
                ))}
            </Section>
          )}
          {notice && (
            <p className="portal-notice" role="status">
              {notice}
            </p>
          )}
          <div className="form-actions">
            <button className="primary" disabled={busy} onClick={close}>
              {readOnly
                ? "Done"
                : lessonId
                  ? "Return to lesson"
                  : studentId
                    ? "Return to billing"
                    : "Return to invoices"}
            </button>
          </div>
        </Drawer>
      )}
      {review && (
        <Dialog
          title="Review invoice email"
          description="Review the authorized recipients before sending the invoice link."
          onClose={() => !busy && setReview(undefined)}
        >
          <p>
            Invoice {selected?.number} ·{" "}
            {selected && formatMoney(invoiceDue(selected), selected.currency)}{" "}
            due
          </p>
          <ul>
            {review.recipients.map((email) => (
              <li key={email}>{email}</li>
            ))}
          </ul>
          {!review.recipients.length && (
            <p>
              {review.issueError ??
                "There are no permitted invoice email recipients."}
            </p>
          )}
          {notice && (
            <p className="inline-error" role="alert">
              {notice}
            </p>
          )}
          <div className="form-actions">
            <button disabled={busy} onClick={() => setReview(undefined)}>
              Cancel
            </button>
            <button
              className="primary"
              disabled={busy || !review.recipients.length}
              onClick={() =>
                void command("send", { recipients: review.recipients })
              }
            >
              Approve and send
            </button>
          </div>
        </Dialog>
      )}
    </div>
  );
}

function InvoiceEditor({
  data,
  isDemo,
  studentId,
  initial,
  packageOnly = false,
  preferredOfferingId,
  onClose,
  onSave,
}: {
  data: StudioSnapshot;
  isDemo: boolean;
  studentId?: string;
  initial?: Invoice;
  packageOnly?: boolean;
  preferredOfferingId?: string;
  onClose: () => void;
  onSave: (
    invoice: Invoice,
    status: "draft" | "open",
    idempotencyKey: string,
  ) => Promise<void>;
}) {
  const saveAttempt = useRef<{ signature: string; key: string } | null>(null);
  const client = useQueryClient();
  const [preparingOption, setPreparingOption] = useState(false);
  const [preparedOption, setPreparedOption] = useState<PreparedPackageOption>();
  const [student, setStudent] = useState(
      initial?.student_id ?? studentId ?? "",
    ),
    [issue, setIssue] = useState(
      initial?.issue_date ?? studioDateKey(new Date(), data.settings.timezone),
    ),
    [due, setDue] = useState(
      initial?.due_date ??
        studioDateKey(
          new Date(Date.now() + 14 * 86400000),
          data.settings.timezone,
        ),
    ),
    [intro, setIntro] = useState(
      initial?.introduction ??
        "Thank you for choosing our studio. Here are the details of your upcoming services.",
    ),
    [notes, setNotes] = useState(
      initial?.notes ??
        "Pay securely through your student portal, or contact the studio to arrange payment.",
    ),
    [footer, setFooter] = useState(
      initial?.footer ?? "We look forward to working with you.",
    ),
    [items, setItems] = useState<InvoiceLine[]>(() => {
      if (initial) return initial.items;
      if (!packageOnly) return [];
      const definition = data.packageDefinitions.find(
        (item) =>
          item.active &&
          (!preferredOfferingId || item.id === preferredOfferingId) &&
          (!item.contextualStudentId || item.contextualStudentId === studentId),
      );
      const learner = data.students.find((item) => item.id === studentId);
      const offer = definition && packageOffer(definition, data, learner);
      return offer
        ? [
            {
              id: crypto.randomUUID(),
              kind: "package",
              referenceId: offer.id,
              description: offer.name,
              quantity: 1,
              unitMinor: offer.priceMinor,
              startsOn: issue,
              endsOn: issue,
              lessonIds: [],
              creditMinor: 0,
              paidMinor: 0,
            },
          ]
        : [];
    }),
    [preview, setPreview] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const recipient = data.students.find((s) => s.id === student);
  const packageDefinitions = data.packageDefinitions.filter(
    (item) => !item.contextualStudentId || item.contextualStudentId === student,
  );
  const billing = recipient
    ? invoiceBilling(recipient, data.linkedContacts)
    : undefined;
  const identity = useSearchIdentity();
  const coverageLine =
    items.length === 1 && items[0].kind === "package" && items[0].quantity === 1
      ? items[0]
      : undefined;
  const coverageKey =
    coverageLine && student
      ? `${student}:${coverageLine.referenceId}:${coverageLine.id}`
      : undefined;
  const coverage = useQuery({
    queryKey: ["package-invoice-coverage", identity, coverageKey],
    enabled: !isDemo && Boolean(coverageKey && identity),
    retry: false,
    queryFn: async () => {
      const result = await studioCommand("invoices", {
        command: "review_package_coverage",
        expectedVersion: 0,
        payload: {
          studentId: student,
          definitionId: coverageLine?.referenceId,
        },
        reason: "Review upcoming package invoice coverage",
      });
      return packageCoverageSchema.parse(result.resource);
    },
  });
  const [coverageChoice, setCoverageChoice] = useState<{
    key: string;
    ids: string[];
    excluded: string[];
  }>();
  const eligibleLessons =
    coverage.data?.lessons.filter(({ reason }) => !reason) ?? [];
  const savedChoice = initial?.items.find(
    (line) =>
      line.id === coverageLine?.id &&
      line.referenceId === coverageLine?.referenceId,
  )?.packageCoverage;
  const choice =
    coverageChoice?.key === coverageKey ? coverageChoice : undefined;
  const selectedIds =
    choice?.ids ??
    savedChoice?.selected.map(({ id }) => id) ??
    eligibleLessons.slice(0, coverage.data?.credits ?? 0).map(({ id }) => id);
  const excludedIds = choice?.excluded ?? savedChoice?.excluded ?? [];
  const packageSelection: PackageInvoiceSelection | undefined = coverage.data
    ? {
        definitionVersion: coverage.data.definitionVersion,
        selected: eligibleLessons
          .filter(({ id }) => selectedIds.includes(id))
          .map(({ id, version }) => ({ id, version })),
        excluded: excludedIds,
      }
    : undefined;
  const invoiceItems = items.map(({ packageCoverage: _, ...line }) => ({
    ...line,
    ...(line.id === coverageLine?.id &&
      packageSelection && { packageCoverage: packageSelection }),
  }));
  const document: Invoice = {
    id: initial?.id ?? "",
    studio_id: data.studioId,
    student_id: student,
    number: initial?.number ?? "DRAFT",
    status: "draft",
    currency: initial?.currency ?? data.settings.currency,
    issue_date: issue,
    due_date: due,
    introduction: intro,
    notes,
    footer,
    branding: initial?.branding ?? {
      studioName: data.settings.studioName,
      email: data.settings.contactEmail,
      logoStoragePath: data.settings.branding.logoStoragePath,
      logoUrl: data.settings.branding.logoUrl,
    },
    recipient: billing?.recipient ?? { name: "Choose a student" },
    items: invoiceItems,
    total_minor: items.reduce((n, l) => n + l.quantity * l.unitMinor, 0),
    paid_minor: 0,
    credit_minor: 0,
    version: initial?.version ?? 0,
    created_at: initial?.created_at ?? new Date().toISOString(),
  };
  function change(id: string, values: Partial<InvoiceLine>) {
    setItems((rows) =>
      rows.map((l) => (l.id === id ? { ...l, ...values } : l)),
    );
  }
  function add(kind: "service" | "package") {
    const source =
      kind === "service"
        ? data.bookingServices[0]
        : (() => {
            const definition = packageDefinitions.find((p) => p.active);
            return definition
              ? packageOffer(definition, data, recipient)
              : undefined;
          })();
    if (!source) {
      setError(`Add a ${kind} before invoicing it.`);
      return;
    }
    setItems((rows) => [
      ...rows,
      {
        id: crypto.randomUUID(),
        kind,
        referenceId: source.id,
        description: source.name,
        quantity: 1,
        unitMinor: source.priceMinor,
        startsOn: issue,
        endsOn: issue,
        lessonIds: [],
        creditMinor: 0,
        paidMinor: 0,
      },
    ]);
  }
  async function save(status: "draft" | "open") {
    setError("");
    try {
      if (!recipient || !items.length)
        throw new Error("Choose a student and add at least one item.");
      if (status === "open" && billing?.issueError)
        throw new Error(billing.issueError);
      if (
        status === "open" &&
        coverageLine &&
        !isDemo &&
        (!packageSelection || coverage.isFetching || coverage.isError)
      )
        throw new Error("Review the upcoming package coverage before issuing.");
      if (
        status === "open" &&
        packageSelection &&
        packageSelection.selected.length !== selectedIds.length
      )
        throw new Error(
          "An earlier selection is no longer eligible. Review the current lessons before issuing.",
        );
      if (!issue || !due) throw new Error("Choose issue and due dates.");
      if (due < issue)
        throw new Error("The due date must follow the issue date.");
      const linked = items.flatMap((l) => l.lessonIds);
      if (new Set(linked).size !== linked.length)
        throw new Error("Each lesson can appear only once.");
      for (const l of items) {
        invoiceLineTotal(l);
        if (l.kind === "package" && l.unitMinor === 0)
          throw new Error(
            "Package invoices need a positive price. Use Set remaining credits to give complimentary credits.",
          );
        if (!l.description.trim() || !l.startsOn || !l.endsOn)
          throw new Error("Complete each description and coverage date.");
        if (l.endsOn < l.startsOn) throw new Error("Check the coverage dates.");
        if (l.lessonIds.length && l.quantity !== 1)
          throw new Error("Use one line for each linked lesson.");
      }
      setBusy(true);
      const signature = JSON.stringify([
        student,
        status,
        issue,
        due,
        intro,
        notes,
        footer,
        invoiceItems,
        initial?.id,
        initial?.version,
      ]);
      if (saveAttempt.current?.signature !== signature)
        saveAttempt.current = { signature, key: crypto.randomUUID() };
      await onSave(document, status, saveAttempt.current.key);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Invoice could not be saved.");
    } finally {
      setBusy(false);
    }
  }
  if (preparingOption) {
    return (
      <Drawer
        title="Create a private package"
        onClose={() => setPreparingOption(false)}
      >
        <div className="invoice-editor">
          <PrivatePackageOption
            key={student}
            studentId={student}
            currency={document.currency}
            services={data.bookingServices}
            onClose={() => setPreparingOption(false)}
            onPrepare={(option) => {
              setPreparedOption(option);
              setItems([
                {
                  id: crypto.randomUUID(),
                  kind: "package",
                  referenceId: option.id,
                  description: option.name,
                  quantity: 1,
                  unitMinor: option.price_minor,
                  startsOn: issue,
                  endsOn: issue,
                  lessonIds: [],
                  creditMinor: 0,
                  paidMinor: 0,
                },
              ]);
              setPreparingOption(false);
              void invalidateStudioDomains(client, ["finance"]);
            }}
          />
        </div>
      </Drawer>
    );
  }
  return (
    <Drawer
      title={
        initial
          ? "Edit draft invoice"
          : packageOnly
            ? "Invoice a package"
            : "Create invoice"
      }
      description="Save a draft or issue the invoice to the authorized payer."
      onClose={() => !busy && onClose()}
    >
      <div className="invoice-editor">
        {billing && (
          <div className="portal-notice">
            <strong>Bill to: {billing.recipient.name}</strong>
            {billing.recipient.email && <p>{billing.recipient.email}</p>}
            {billing.issueError && recipient ? (
              <>
                <p>{billing.issueError}</p>
                <InvoicePayerSetup
                  key={recipient.id}
                  student={recipient}
                  contacts={data.linkedContacts}
                  isDemo={isDemo}
                />
              </>
            ) : (
              <p>
                {billing.deliveryError ??
                  "Email delivery is available after issuance."}
              </p>
            )}
          </div>
        )}
        <div className="header-actions">
          <button onClick={() => setPreview(!preview)}>
            {preview ? "Back to editing" : "Preview invoice"}
          </button>
        </div>
        {packageOnly && preferredOfferingId && !items.length && (
          <p role="status">
            The previous offering is unavailable. Choose current terms for a new
            purchase.
          </p>
        )}
        {preview ? (
          <InvoiceDocument
            invoice={document}
            logoUrl={data.settings.branding.logoUrl}
          />
        ) : (
          <>
            <div className="workflow-form">
              <label className="full">
                Student
                <select
                  value={student}
                  required
                  disabled={!!studentId || !!initial}
                  onChange={(e) => {
                    setStudent(e.target.value);
                    setItems((rows) =>
                      rows.map((l) => {
                        const definition =
                          l.kind === "package" && !initial
                            ? data.packageDefinitions.find(
                                (item) => item.id === l.referenceId,
                              )
                            : undefined;
                        const offer = definition
                          ? packageOffer(
                              definition,
                              data,
                              data.students.find(
                                (item) => item.id === e.target.value,
                              ),
                            )
                          : undefined;
                        return {
                          ...l,
                          ...(offer ? { unitMinor: offer.priceMinor } : {}),
                          lessonIds: [],
                        };
                      }),
                    );
                  }}
                >
                  <option value="">Choose student</option>
                  {data.students.map((s) => (
                    <option value={s.id} key={s.id}>
                      {s.fullName}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Issue date
                <input
                  type="date"
                  required
                  value={issue}
                  onChange={(e) => setIssue(e.target.value)}
                />
              </label>
              <label>
                Due date
                <input
                  type="date"
                  required
                  min={issue}
                  value={due}
                  onChange={(e) => setDue(e.target.value)}
                />
              </label>
            </div>
            {items.map((l, index) => (
              <div className="invoice-line-editor" key={l.id}>
                <div className="header-actions">
                  <strong>
                    Item {index + 1} · {l.kind}
                  </strong>
                  {!packageOnly && (
                    <button
                      onClick={() =>
                        setItems((rows) => rows.filter((r) => r.id !== l.id))
                      }
                    >
                      Remove item
                    </button>
                  )}
                </div>
                <div className="workflow-form">
                  <label className="full">
                    {l.kind === "service" ? "Service" : "Package"}
                    <select
                      value={l.referenceId}
                      onChange={(e) => {
                        const source = (
                          l.kind === "service"
                            ? data.bookingServices
                            : packageDefinitions
                        ).find((s) => s.id === e.target.value);
                        const priced =
                          source && l.kind === "package"
                            ? packageOffer(
                                source as StudioSnapshot["packageDefinitions"][number],
                                data,
                                recipient,
                              )
                            : source;
                        if (priced)
                          change(l.id, {
                            referenceId: priced.id,
                            description: priced.name,
                            unitMinor: priced.priceMinor,
                            lessonIds: [],
                          });
                      }}
                    >
                      {(l.kind === "service"
                        ? data.bookingServices
                        : packageDefinitions.filter(
                            (p) => p.active || p.id === l.referenceId,
                          )
                      ).map((s) => (
                        <option value={s.id} key={s.id}>
                          {s.name}
                        </option>
                      ))}
                      {l.kind === "package" &&
                        preparedOption &&
                        !packageDefinitions.some(
                          (item) => item.id === preparedOption.id,
                        ) && (
                          <option value={preparedOption.id}>
                            {preparedOption.name}
                          </option>
                        )}
                    </select>
                  </label>
                  <label className="full">
                    Description
                    <input
                      required
                      maxLength={500}
                      value={l.description}
                      onChange={(e) =>
                        change(l.id, { description: e.target.value })
                      }
                    />
                  </label>
                  {!packageOnly && (
                    <label>
                      Quantity
                      <input
                        type="number"
                        min={1}
                        max={500}
                        step={1}
                        value={l.quantity}
                        onChange={(e) =>
                          change(l.id, { quantity: Number(e.target.value) })
                        }
                      />
                    </label>
                  )}
                  <label>
                    Unit price ({document.currency})
                    <input
                      type="number"
                      min={0}
                      step={1 / 10 ** currencyMinorDigits(document.currency)}
                      value={
                        l.unitMinor /
                        10 ** currencyMinorDigits(document.currency)
                      }
                      onChange={(e) =>
                        change(l.id, {
                          unitMinor: Math.round(
                            Number(e.target.value) *
                              10 ** currencyMinorDigits(document.currency),
                          ),
                        })
                      }
                    />
                  </label>
                  <label>
                    Coverage starts
                    <input
                      type="date"
                      required
                      value={l.startsOn}
                      onChange={(e) =>
                        change(l.id, { startsOn: e.target.value })
                      }
                    />
                  </label>
                  <label>
                    Coverage ends
                    <input
                      type="date"
                      required
                      min={l.startsOn}
                      value={l.endsOn}
                      onChange={(e) => change(l.id, { endsOn: e.target.value })}
                    />
                  </label>
                  {l.kind === "service" && (
                    <label className="full">
                      Link an existing lesson (optional)
                      <select
                        value={l.lessonIds[0] ?? ""}
                        onChange={(e) =>
                          change(l.id, {
                            lessonIds: e.target.value ? [e.target.value] : [],
                            quantity: e.target.value ? 1 : l.quantity,
                          })
                        }
                      >
                        <option value="">Dates only · no lesson created</option>
                        {data.lessons
                          .filter(
                            (x) =>
                              x.studentId === student &&
                              (!x.serviceId || x.serviceId === l.referenceId) &&
                              !["cancelled", "late_cancelled"].includes(
                                x.status,
                              ) &&
                              !(x.paidMinor ?? 0) &&
                              !["paid", "waived", "refunded"].includes(
                                x.paymentStatus ?? "",
                              ),
                          )
                          .map((x) => (
                            <option value={x.id} key={x.id}>
                              {new Date(x.startsAt).toLocaleDateString()} ·{" "}
                              {x.topic}
                            </option>
                          ))}
                      </select>
                    </label>
                  )}
                </div>
                <strong>
                  {formatMoney(l.quantity * l.unitMinor, document.currency)}
                </strong>
                {!isDemo && coverageKey && coverageLine?.id === l.id && (
                  <fieldset className="package-invoice-coverage">
                    <legend>Upcoming package coverage</legend>
                    {coverage.isPending && (
                      <p role="status">Checking lessons…</p>
                    )}
                    {coverage.isError && (
                      <p role="alert">
                        Coverage could not load.{" "}
                        <button
                          type="button"
                          onClick={() => void coverage.refetch()}
                        >
                          Refresh coverage
                        </button>
                      </p>
                    )}
                    {coverage.data && packageSelection && (
                      <>
                        <p className="full">
                          {packageSelection.selected.length} pending on issue ·{" "}
                          {coverage.data.credits -
                            packageSelection.selected.length}{" "}
                          package credits unassigned
                        </p>
                        {!coverage.data.lessons.length && (
                          <p className="full">No upcoming unpaid lessons.</p>
                        )}
                        {packageSelection.selected.length !==
                          selectedIds.length && (
                          <p className="full" role="status">
                            A previous selection changed.{" "}
                            <button
                              type="button"
                              onClick={() =>
                                setCoverageChoice({
                                  key: coverageKey,
                                  ids: packageSelection.selected.map(
                                    ({ id }) => id,
                                  ),
                                  excluded: excludedIds,
                                })
                              }
                            >
                              Keep current eligible selections
                            </button>
                          </p>
                        )}
                        <div className="package-invoice-selection full">
                          {coverage.data.lessons.map((lesson) => (
                            <label
                              className="full"
                              key={lesson.id}
                              htmlFor={`package-invoice-${l.id}-${lesson.id}`}
                            >
                              <span>
                                <input
                                  id={`package-invoice-${l.id}-${lesson.id}`}
                                  type="checkbox"
                                  checked={
                                    !lesson.reason &&
                                    selectedIds.includes(lesson.id)
                                  }
                                  disabled={
                                    busy ||
                                    !!lesson.reason ||
                                    (!selectedIds.includes(lesson.id) &&
                                      packageSelection.selected.length >=
                                        (coverage.data?.credits ?? 0))
                                  }
                                  onChange={(event) =>
                                    setCoverageChoice({
                                      key: coverageKey,
                                      ids: event.target.checked
                                        ? [...selectedIds, lesson.id]
                                        : selectedIds.filter(
                                            (id) => id !== lesson.id,
                                          ),
                                      excluded: event.target.checked
                                        ? excludedIds.filter(
                                            (id) => id !== lesson.id,
                                          )
                                        : [
                                            ...new Set([
                                              ...excludedIds,
                                              lesson.id,
                                            ]),
                                          ],
                                    })
                                  }
                                />{" "}
                                {lesson.topic}
                              </span>
                              <small>
                                {formatStudioDateTime(
                                  lesson.startsAt,
                                  data.settings.timezone,
                                )}
                                {lesson.amountMinor != null &&
                                  " · " +
                                    formatCurrencyAmount(
                                      lesson.amountMinor,
                                      document.currency,
                                    )}
                                {lesson.reason
                                  ? " · " +
                                    (packageCoverageReasons[lesson.reason] ??
                                      "Needs review")
                                  : !selectedIds.includes(lesson.id)
                                    ? " · Still separately due"
                                    : ""}
                              </small>
                            </label>
                          ))}
                        </div>
                      </>
                    )}
                  </fieldset>
                )}
              </div>
            ))}
            <div className="header-actions">
              {packageOnly && !isDemo && student && (
                <button type="button" onClick={() => setPreparingOption(true)}>
                  Create a private package
                </button>
              )}
              {!packageOnly && (
                <button onClick={() => add("service")}>Add service</button>
              )}
              {(!packageOnly || !items.length) && (
                <button onClick={() => add("package")}>Add package</button>
              )}
              <strong>
                Total {formatMoney(document.total_minor, document.currency)}
              </strong>
            </div>
            <div className="workflow-form">
              <label className="full">
                Introduction
                <WritingArea
                  maxLength={3000}
                  value={intro}
                  onChange={(e) => setIntro(e.target.value)}
                />
              </label>
              <label className="full">
                Notes / payment instructions
                <WritingArea
                  maxLength={5000}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                />
              </label>
              <label className="full">
                Footer
                <WritingArea
                  maxLength={2000}
                  value={footer}
                  onChange={(e) => setFooter(e.target.value)}
                />
              </label>
            </div>
          </>
        )}
        {error && (
          <p role="alert" className="inline-error">
            {error}
          </p>
        )}
        <div className="form-actions">
          <button disabled={busy} onClick={onClose}>
            Cancel
          </button>
          <button disabled={busy} onClick={() => void save("draft")}>
            Save draft
          </button>
          <button
            className="primary"
            disabled={busy || Boolean(billing?.issueError)}
            onClick={() => void save("open")}
          >
            {busy ? "Saving…" : "Issue invoice"}
          </button>
        </div>
      </div>
    </Drawer>
  );
}

function InvoiceLinks({
  invoice,
  data,
  coach,
  schedule,
}: {
  invoice: Invoice;
  data: StudioSnapshot;
  coach: boolean;
  schedule: boolean;
}) {
  const studentId = invoice.student_id;
  const base = "/coach/students/" + encodeURIComponent(studentId);
  const learner = data.students.find(
    (s) => s.id === studentId && s.studioId === invoice.studio_id,
  );
  const linked = new Set(
    invoice.items
      .filter((line) => !line.cancelled)
      .flatMap((line) => line.lessonIds),
  );
  const lessons =
    coach || schedule
      ? data.lessons.filter(
          (l) =>
            l.studentId === studentId &&
            l.studioId === invoice.studio_id &&
            linked.has(l.id),
        )
      : [];
  const packages = data.packages.filter(
    (p) =>
      p.studentId === studentId &&
      invoice.items.some((line) => !line.cancelled && line.packageId === p.id),
  );
  if (!learner || (!coach && !lessons.length && !packages.length)) return null;
  return (
    <nav className="connected-row invoice-links" aria-label="Related records">
      {coach && <Link to={base}>{learner.fullName}</Link>}
      {lessons.map((l) => (
        <Link
          key={l.id}
          to={
            coach
              ? base + "/lessons/" + l.id
              : "/portal/lessons/" + l.id + "?student=" + studentId
          }
        >
          {l.topic} · {formatStudioDate(l.startsAt, data.settings.timezone)}
        </Link>
      ))}
      {coach
        ? packages.map((pkg) => (
            <Link
              key={pkg.id}
              to={base + "/payments?section=credits&package=" + pkg.id}
            >
              {pkg.name}
            </Link>
          ))
        : packages.length > 0 && (
            <Link to={"/portal/payments?student=" + studentId + "#my-packages"}>
              My packages
            </Link>
          )}
    </nav>
  );
}
