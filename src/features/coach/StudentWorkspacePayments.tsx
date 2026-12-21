import { WorkspaceReturn } from "../../components/WorkspaceReturn";
import { directLessonReceipt } from "../../domain/directLessonReceipt";
import { currencyMinorDigits } from "../../domain/displayCurrency";
import { DisplayMoney } from "../finance/PreferredMoney";
import { useQueryClient } from "@tanstack/react-query";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import { CircleDollarSign } from "lucide-react";
import { useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  Dialog,
  ListControls,
  usePagedList,
  EmptyState,
  Section,
  Status,
} from "../../components/Primitives";
import { studioCommand } from "../../data/bookingCommands";
import { useInvoices } from "../../data/invoices";
import {
  formatMoney,
  packageSummary,
  studentBalanceMinor,
} from "../../domain/finance";
import type { Lesson, Student } from "../../domain/model";
import { invoiceDue, isCoveredByPackageInvoice } from "../../domain/invoices";
import {
  recentLessonDuration,
  sortPackageDefinitions,
} from "../../domain/packageSelection";
import { bookingForLesson } from "../../domain/packageForecast";
import { formatStudioDate, studioDateKey } from "../../domain/presentation";
import { invalidateStudioDomains } from "../../hooks/useStudio";
import { useStudioStore } from "../../state/StudioStore";

import { now, uid, type Data } from "./StudentWorkspace.shared";
import { StudentFinancialSetup } from "./StudentFinancialSetup";
import { PaymentReminderSteps } from "./PaymentReminderSteps";
import { CreditAccount } from "./CreditAccount";
import { InvoiceWorkspace } from "../finance/InvoiceWorkspace";
import { CoachLessonPaymentDialog } from "../finance/CoachLessonBilling";
import {
  canRecordDirectLessonPayment,
  lessonBillingStatus,
} from "../../domain/lessonPayment";
import { CoachBillingContact } from "../finance/CoachBillingContact";
import { creditApplicationResultSchema } from "../../domain/creditCoverage";
import { creditApplicationMessage } from "../../domain/creditCoveragePresentation";
import { CoachBillingSummary } from "../finance/CoachBillingSummary";
import { OpenInvoiceList } from "../finance/OpenInvoiceList";
import { packageOffer } from "../../domain/packagePricing";
import { reserveDemoCredits } from "../../domain/credits";

export function Payments({
  data,
  student,
  isDemo,
  pricing,
}: {
  data: Data;
  student: Student;
  isDemo: boolean;
  pricing?: ReactNode;
}) {
  const fields = useId();
  const { state } = useLocation();
  const [params, setParams] = useSearchParams();
  const selectedPayment = params.get("payment");
  const selectedPackage = params.get("package") || undefined;
  const creditsDisclosure = useRef<HTMLDetailsElement>(null);
  const [openComposer, setOpenComposer] = useState(false);
  const composeInvoice = openComposer || params.has("prepareInvoice");
  const composePackage = params.has("addPackage");
  const [recording, setRecording] = useState(false);
  const [paymentLessonId, setPaymentLessonId] = useState("");
  const [lessonSearch, setLessonSearch] = useState("");
  const [lessonStatus, setLessonStatus] = useState("");
  const [paymentSearch, setPaymentSearch] = useState("");
  const [latestFirst, setLatestFirst] = useState(false);
  const invoices = useInvoices(isDemo, data.invoices);
  const billingStatus = (lesson: Lesson) =>
    !invoices.error && isCoveredByPackageInvoice(lesson, invoices.data ?? [])
      ? invoices.data?.some(
          (invoice) =>
            invoice.id === lesson.invoiceId && invoice.status === "paid",
        )
        ? "Review package coverage"
        : "Package payment pending"
      : lessonBillingStatus(lesson);
  const lessons = data.lessons
    .filter(
      (lesson) => lesson.studentId === student.id && lesson.status !== "draft",
    )
    .sort((a, b) =>
      latestFirst
        ? b.startsAt.localeCompare(a.startsAt)
        : a.startsAt.localeCompare(b.startsAt),
    );
  const lessonPage = usePagedList(
    lessons.filter(
      (lesson) =>
        lesson.topic
          .toLowerCase()
          .includes(lessonSearch.trim().toLowerCase()) &&
        (!lessonStatus || billingStatus(lesson) === lessonStatus),
    ),
  );
  const payableInvoices = (invoices.error ? [] : (invoices.data ?? [])).filter(
    (invoice) =>
      invoice.student_id === student.id &&
      !invoice.checkout_key &&
      invoiceDue(invoice) > 0,
  );
  const recordable = lessons.filter(
    (lesson) =>
      canRecordDirectLessonPayment(lesson) ||
      (lessonBillingStatus(lesson) === "Payment needed" &&
        payableInvoices.some((invoice) => invoice.id === lesson.invoiceId)),
  );
  const paymentLesson = lessons.find((lesson) => lesson.id === paymentLessonId);
  function startPayment(lesson: Lesson) {
    if (payableInvoices.some((invoice) => invoice.id === lesson.invoiceId)) {
      setRecording(false);
      setParams((current) => {
        current.set("invoice", lesson.invoiceId!);
        return current;
      });
      return;
    }
    setPaymentLessonId(lesson.id);
    setRecording(true);
  }

  const pkgs = data.packages.filter((i) => i.studentId === student.id),
    payments = data.payments.filter((i) => i.studentId === student.id),
    preferredDuration = recentLessonDuration(data.lessons, student.id),
    availableDefinitions = sortPackageDefinitions(
      data.packageDefinitions
        .filter(
          (item) =>
            item.active &&
            (!item.contextualStudentId ||
              item.contextualStudentId === student.id),
        )
        .map((item) => packageOffer(item, data, student))
        .filter((item): item is Data["packageDefinitions"][number] =>
          Boolean(item),
        ),
      preferredDuration,
    );
  const store = useStudioStore(),
    queryClient = useQueryClient(),
    [assigning, setAssigning] = useState(false),
    [courtesyReason, setCourtesyReason] = useState(""),
    [definitionId, setDefinitionId] = useState(
      availableDefinitions[0]?.id ?? "",
    ),
    [adjustingBalance, setAdjustingBalance] = useState(false),
    [balanceAmount, setBalanceAmount] = useState("0.00"),
    [balanceReason, setBalanceReason] = useState("Studio account credit"),
    [notice, setNotice] = useState("");
  const assignmentIntent = useRef<{ signature: string; key: string } | null>(
    null,
  );
  const assigningNow = useRef(false);
  const [assignBusy, setAssignBusy] = useState(false);
  const paymentPage = usePagedList(
    payments
      .filter((entry) => !selectedPayment || entry.id === selectedPayment)
      .filter((entry) =>
        [entry.reason, entry.externalReference, entry.kind].some((value) =>
          value?.toLowerCase().includes(paymentSearch.trim().toLowerCase()),
        ),
      )
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
  );
  const packagePage = usePagedList(pkgs);
  const activePackages = pkgs.filter(
    (pkg) => !pkg.expiresAt || Date.parse(pkg.expiresAt) > Date.now(),
  );
  const autoApplyOnAssign = pkgs.length > 0 && pkgs.every((p) => p.autoApply);
  const balanceUnit = 10 ** currencyMinorDigits(data.settings.currency);
  const adjustBalance = async (event: FormEvent) => {
    event.preventDefault();
    const amountMinor = Math.round(Number(balanceAmount) * balanceUnit);
    if (!amountMinor || balanceReason.trim().length < 3) return;
    try {
      if (isDemo) {
        store.transact((draft) => {
          draft.payments.push({
            id: uid("payment"),
            studentId: student.id,
            kind: amountMinor > 0 ? "refund" : "adjustment",
            amountMinor: Math.abs(amountMinor),
            accountCredit: true,
            currency: data.settings.currency,
            reason: balanceReason.trim(),
            createdAt: now(),
          });
        });
      } else {
        await studioCommand("finance", {
          command: "adjust_account_credit",
          entityId: student.id,
          expectedVersion: 0,
          payload: {
            amountMinor,
            currency: data.settings.currency,
            reason: balanceReason.trim(),
          },
          reason: "Coach adjusted student account credit",
        });
        await invalidateStudioDomains(queryClient, [
          "finance",
          "lessons",
          "booking",
        ]);
      }
      setAdjustingBalance(false);
      setBalanceAmount("0.00");
      setNotice(
        `${amountMinor > 0 ? "Added" : "Removed"} ${formatMoney(Math.abs(amountMinor), data.settings.currency)} ${amountMinor > 0 ? "of account credit" : "from the account balance"}.`,
      );
    } catch (reason) {
      setNotice(
        reason instanceof Error
          ? reason.message
          : "The account balance could not be adjusted.",
      );
    }
  };
  const assign = async (event: FormEvent) => {
    event.preventDefault();
    const definition = availableDefinitions.find(
      (item) => item.id === definitionId,
    );
    if (!definition || assigningNow.current || courtesyReason.trim().length < 3)
      return;
    const signature = JSON.stringify([
      student.id,
      definitionId,
      definition.priceMinor,
      definition.currency,
      courtesyReason.trim(),
    ]);
    if (assignmentIntent.current?.signature !== signature)
      assignmentIntent.current = { signature, key: crypto.randomUUID() };
    assigningNow.current = true;
    setAssignBusy(true);
    try {
      if (isDemo)
        store.transact((draft) => {
          const packageId = uid("package");
          draft.packages.push({
            id: packageId,
            studentId: student.id,
            name: definition.name,
            priceMinor: 0,
            currency: definition.currency,
            autoApply: autoApplyOnAssign,
            expiresAt: definition.expirationDays
              ? new Date(
                  Date.now() + definition.expirationDays * 86400000,
                ).toISOString()
              : undefined,
            version: 1,
            updatedAt: now(),
          });
          draft.creditEntries.push({
            id: uid("credit"),
            packageId,
            kind: "adjustment",
            quantity: definition.sessionCount,
            reason: courtesyReason.trim(),
            createdAt: now(),
          });
          if (autoApplyOnAssign) reserveDemoCredits(draft, student.id);
        });
      else {
        const result = await studioCommand("packages", {
          command: "assign",
          idempotencyKey: assignmentIntent.current.key,
          expectedVersion: 0,
          payload: {
            definitionId,
            expectedPriceMinor: definition.priceMinor,
            expectedCurrency: definition.currency,
            studentId: student.id,
            autoApply: autoApplyOnAssign,
            courtesy: true,
            reason: courtesyReason.trim(),
          },
          reason: "Coach assigned package",
        });
        await invalidateStudioDomains(queryClient, [
          "finance",
          "lessons",
          "booking",
        ]);
        const coverage = creditApplicationResultSchema.safeParse(
          result.resource.coverage,
        );
        assignmentIntent.current = null;
        setAssigning(false);
        setNotice(
          `Package assigned. ${coverage.success ? creditApplicationMessage(coverage.data) : "Refresh coverage to verify application."}`,
        );
        return;
      }
      assignmentIntent.current = null;
      setAssigning(false);
      setNotice(
        `Package assigned with its full credit balance${autoApplyOnAssign ? "; eligible upcoming lessons will use its credits automatically" : ""}.`,
      );
    } catch (reason) {
      setNotice(
        reason instanceof Error
          ? reason.message
          : "Package could not be assigned.",
      );
    } finally {
      assigningNow.current = false;
      setAssignBusy(false);
    }
  };
  return (
    <div className="student-billing-workspace">
      <WorkspaceReturn
        from={/^\/coach\/students\/[^/]+\/lessons\/[^/?#]+/}
        label="Back to lesson"
      />
      {notice && (
        <p className="portal-notice" role="status">
          {notice}
        </p>
      )}
      <Section title="Billing summary">
        <CoachBillingSummary
          data={data}
          studentId={student.id}
          isDemo={isDemo}
        />
        <CoachBillingContact data={data} student={student} isDemo={isDemo} />
        <div className="header-actions billing-primary-actions">
          <button className="primary" onClick={() => setOpenComposer(true)}>
            Send invoice
          </button>
          <button
            disabled={!recordable.length}
            onClick={() => {
              if (recordable.length === 1) {
                startPayment(recordable[0]);
                return;
              }
              setPaymentLessonId("");
              setRecording(true);
            }}
          >
            Record payment
          </button>
          <button
            onClick={() => {
              if (!creditsDisclosure.current) return;
              creditsDisclosure.current.open = true;
              creditsDisclosure.current.querySelector("summary")?.focus();
            }}
          >
            Manage credits
          </button>
        </div>
      </Section>
      <OpenInvoiceList
        invoices={
          invoices.error
            ? undefined
            : invoices.data?.filter(
                (invoice) => invoice.student_id === student.id,
              )
        }
        today={studioDateKey(new Date(), data.settings.timezone)}
        invoiceLink={(invoice) => `?invoice=${encodeURIComponent(invoice.id)}`}
        allLink="?section=invoices"
      />

      <section
        className="billing-disclosure-list"
        aria-label="Payment activity"
      >
        <h2>Payment activity</h2>
        <details
          className="disclosure-section"
          open={
            params.has("invoice") ||
            params.get("section") === "invoices" ||
            params.has("billLesson") ||
            composeInvoice ||
            composePackage ||
            undefined
          }
        >
          <summary>Invoices</summary>
          <InvoiceWorkspace
            data={data}
            isDemo={isDemo}
            studentId={student.id}
            openComposer={composeInvoice}
            openPackageComposer={composePackage}
            onComposerDismiss={() => {
              setOpenComposer(false);
              if (params.has("prepareInvoice") || composePackage)
                setParams(
                  (current) => {
                    current.delete("prepareInvoice");
                    current.delete("addPackage");
                    current.delete("offering");
                    return current;
                  },
                  { replace: true, state },
                );
            }}
          />
        </details>
        <details className="disclosure-section">
          <summary>Lesson charges</summary>
          <Section title="Lessons">
            <div className="header-actions student-billing-controls">
              <label htmlFor={`${fields}-lesson-search`}>
                Search lessons
                <input
                  id={`${fields}-lesson-search`}
                  type="search"
                  value={lessonSearch}
                  onChange={(event) => {
                    setLessonSearch(event.target.value);
                    lessonPage.setPage(1);
                  }}
                />
              </label>
              <label htmlFor={`${fields}-lesson-status`}>
                Status
                <select
                  id={`${fields}-lesson-status`}
                  value={lessonStatus}
                  onChange={(event) => {
                    setLessonStatus(event.target.value);
                    lessonPage.setPage(1);
                  }}
                >
                  <option value="">All statuses</option>
                  {[...new Set(lessons.map(billingStatus))]
                    .sort()
                    .map((status) => (
                      <option key={status}>{status}</option>
                    ))}
                </select>
              </label>
              <label htmlFor={`${fields}-lesson-sort`}>
                Sort by
                <select
                  id={`${fields}-lesson-sort`}
                  value={latestFirst ? "latest" : "earliest"}
                  onChange={(event) => {
                    setLatestFirst(event.target.value === "latest");
                    lessonPage.setPage(1);
                  }}
                >
                  <option value="earliest">Earliest first</option>
                  <option value="latest">Latest first</option>
                </select>
              </label>
            </div>
            <ul className="lesson-invoice-rows">
              {lessonPage.visible.map((lesson) => {
                const status = billingStatus(lesson);
                return (
                  <li key={lesson.id}>
                    <span>
                      <strong>{lesson.topic}</strong>
                      <small>
                        {formatStudioDate(
                          lesson.startsAt,
                          data.settings.timezone,
                        )}
                      </small>
                    </span>
                    <div className="billing-lesson-actions">
                      <Status
                        tone={status === "Payment needed" ? "warn" : "neutral"}
                      >
                        {status}
                      </Status>
                      {canRecordDirectLessonPayment(lesson) &&
                        lesson.priceMinor !== undefined && (
                          <strong>
                            <DisplayMoney
                              minor={
                                lesson.priceMinor - (lesson.paidMinor ?? 0)
                              }
                              currency={
                                bookingForLesson(lesson, data)?.currency ??
                                data.bookingServices.find(
                                  ({ id }) => id === lesson.serviceId,
                                )?.currency ??
                                data.settings.currency
                              }
                              showOriginal
                            />
                          </strong>
                        )}
                      <Link
                        className="button-link"
                        to={`/coach/students/${student.id}/lessons/${lesson.id}`}
                      >
                        Open lesson
                      </Link>
                      {lesson.invoiceId && (
                        <Link
                          to={`?invoice=${encodeURIComponent(lesson.invoiceId)}`}
                        >
                          Open invoice
                        </Link>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
            {!lessonPage.total && (
              <EmptyState
                title="No matching lessons"
                detail="Change the search or status to see more lessons."
              />
            )}
            <ListControls
              page={lessonPage.page}
              pageCount={lessonPage.pageCount}
              pageSize={lessonPage.pageSize}
              total={lessonPage.total}
              onPage={lessonPage.setPage}
              onPageSize={lessonPage.setPageSize}
              label="lessons"
            />
          </Section>
        </details>
        <details
          className="disclosure-section"
          open={!!selectedPayment || undefined}
        >
          <summary>Payment history</summary>
          <Section title="Recorded payments">
            {selectedPayment && (
              <button
                onClick={() => {
                  setParams((current) => {
                    current.delete("payment");
                    return current;
                  });
                  paymentPage.setPage(1);
                }}
              >
                Show all payments
              </button>
            )}
            <label
              className="lesson-invoice-field"
              htmlFor={`${fields}-payment-search`}
            >
              Search billing history
              <input
                id={`${fields}-payment-search`}
                type="search"
                value={paymentSearch}
                onChange={(event) => {
                  setPaymentSearch(event.target.value);
                  paymentPage.setPage(1);
                }}
              />
            </label>
            <ListControls
              page={paymentPage.page}
              pageCount={paymentPage.pageCount}
              pageSize={paymentPage.pageSize}
              total={paymentPage.total}
              onPage={paymentPage.setPage}
              onPageSize={paymentPage.setPageSize}
              label="payments"
            />
            <div className="table-list">
              {paymentPage.visible.map((p) => {
                const receipt = directLessonReceipt(p.externalReference);
                return (
                  <article key={p.id}>
                    <CircleDollarSign />
                    <div>
                      <strong>{p.reason}</strong>
                      <small>
                        {p.accountCredit
                          ? "Account credit"
                          : p.kind === "refund"
                            ? "Refund"
                            : p.kind === "adjustment"
                              ? "Adjustment"
                              : "Payment"}{" "}
                        ·{" "}
                        {formatStudioDate(p.createdAt, data.settings.timezone)}
                      </small>
                      {receipt && (
                        <Link
                          aria-label={`View paid lesson · Receipt ${p.id}`}
                          to={
                            "/coach/students/" +
                            student.id +
                            "/lessons/" +
                            receipt.lessonId
                          }
                        >
                          View paid lesson
                        </Link>
                      )}
                      {p.externalReference?.startsWith("lesson-payment:") && (
                        <small>
                          Receipt{" "}
                          {p.externalReference.slice("lesson-payment:".length)}
                        </small>
                      )}
                    </div>
                    <strong>
                      <DisplayMoney
                        minor={p.amountMinor}
                        currency={p.currency}
                        date={p.createdAt}
                      />
                    </strong>
                  </article>
                );
              })}
              {!paymentPage.total && (
                <EmptyState
                  title={
                    payments.length
                      ? "No matching entries"
                      : "No ledger entries"
                  }
                  detail={
                    payments.length
                      ? "Change the search to see more entries."
                      : "Payments and adjustments will appear here."
                  }
                />
              )}
            </div>
          </Section>
        </details>
      </section>
      <Section
        title="Active packages"
        flush
        aside={
          <div className="header-actions">
            <button
              onClick={() =>
                setParams(
                  (current) => {
                    current.set("addPackage", "1");
                    return current;
                  },
                  { state },
                )
              }
            >
              Add package
            </button>
            <button
              disabled={!availableDefinitions.length}
              onClick={() => {
                setCourtesyReason("");
                setAssigning(true);
              }}
            >
              Grant courtesy credits
            </button>
          </div>
        }
      >
        <ul className="billing-active-packages">
          {activePackages.map((pkg) => (
            <li key={pkg.id}>
              <Link
                to={`?section=credits&package=${encodeURIComponent(pkg.id)}`}
              >
                {pkg.name}
              </Link>
              <span>
                {packageSummary(pkg, data.creditEntries).remainingCredits}{" "}
                remaining
              </span>
            </li>
          ))}
        </ul>
        {!activePackages.length && <p>No active packages.</p>}
      </Section>
      <section
        className="billing-disclosure-list billing-tools"
        aria-label="Billing tools"
      >
        <h2>Billing tools</h2>
        <details
          className="disclosure-section"
          name="student-billing-tools"
          ref={creditsDisclosure}
          open={
            params.get("section") === "credits" ||
            !!selectedPackage ||
            undefined
          }
        >
          <summary>Manage credits</summary>
          <CreditAccount
            data={data}
            studentId={student.id}
            isDemo={isDemo}
            initialPackageId={selectedPackage}
          />
        </details>
        {pricing}
        <details className="disclosure-section" name="student-billing-tools">
          <summary>Billing settings and forecasts</summary>
          <StudentFinancialSetup data={data} student={student} />
        </details>
        <details className="disclosure-section" name="student-billing-tools">
          <summary>Payment reminders</summary>
          <PaymentReminderSteps data={data} student={student} isDemo={isDemo} />
        </details>
        <details
          className="disclosure-section"
          id="payment-arrangements"
          name="student-billing-tools"
        >
          <summary>Account credit</summary>
          <div className="credit-setting">
            <strong>
              <DisplayMoney
                minor={Math.max(
                  0,
                  studentBalanceMinor(
                    student.id,
                    data.payments,
                    data.settings.currency,
                  ),
                )}
                currency={data.settings.currency}
              />
            </strong>
            <button onClick={() => setAdjustingBalance(true)}>
              Adjust account credit
            </button>
          </div>
        </details>
        {isDemo && (
          <details className="disclosure-section" name="student-billing-tools">
            <summary>Package history</summary>
            <ListControls
              page={packagePage.page}
              pageCount={packagePage.pageCount}
              pageSize={packagePage.pageSize}
              total={pkgs.length}
              onPage={packagePage.setPage}
              onPageSize={packagePage.setPageSize}
              label="packages"
            />
            <div className="table-list">
              {packagePage.visible.map((pkg) => (
                <article key={pkg.id}>
                  <CircleDollarSign />
                  <div>
                    <strong>{pkg.name}</strong>
                    <small>
                      <DisplayMoney
                        minor={pkg.priceMinor}
                        currency={pkg.currency}
                        date={pkg.createdAt}
                      />
                    </small>
                  </div>
                  <Status tone="good">
                    {packageSummary(pkg, data.creditEntries).remainingCredits}{" "}
                    remaining
                  </Status>
                  <small>
                    {pkg.expiresAt
                      ? `Expires ${formatStudioDate(pkg.expiresAt, data.settings.timezone)}`
                      : "No expiration"}
                  </small>
                </article>
              ))}
              {!pkgs.length && (
                <EmptyState
                  title="No package"
                  detail="This student is currently pay as you go."
                />
              )}
            </div>
          </details>
        )}
      </section>
      {recording &&
        (paymentLesson ? (
          <CoachLessonPaymentDialog
            lesson={paymentLesson}
            isDemo={isDemo}
            onClose={() => setRecording(false)}
          />
        ) : (
          <Dialog
            title="Record payment"
            description="Choose the lesson the payment applies to."
            onClose={() => setRecording(false)}
          >
            <label
              className="lesson-invoice-field"
              htmlFor={`${fields}-record-lesson`}
            >
              Lesson
              <select
                id={`${fields}-record-lesson`}
                value={paymentLessonId}
                onChange={(event) => {
                  const lesson = recordable.find(
                    (entry) => entry.id === event.target.value,
                  );
                  if (lesson) startPayment(lesson);
                }}
              >
                <option value="">Choose a lesson</option>
                {recordable.map((lesson) => (
                  <option key={lesson.id} value={lesson.id}>
                    {formatStudioDate(lesson.startsAt, data.settings.timezone)}{" "}
                    · {lesson.topic}
                  </option>
                ))}
              </select>
            </label>
          </Dialog>
        ))}
      {assigning && (
        <Dialog
          title="Grant package credits"
          description={`Credits become available to ${student.preferredName || student.fullName} immediately. This action records no payment.`}
          onClose={() => setAssigning(false)}
        >
          <form className="workflow-form" onSubmit={assign}>
            <label className="full" htmlFor={`${fields}-courtesy-package`}>
              Package
              <select
                id={`${fields}-courtesy-package`}
                required
                value={definitionId}
                onChange={(event) => setDefinitionId(event.target.value)}
              >
                {availableDefinitions.map((definition) => (
                  <option key={definition.id} value={definition.id}>
                    {definition.sessionDurationMinutes === preferredDuration
                      ? "Recommended from last lesson · "
                      : ""}
                    {definition.sessionDurationMinutes} min · {definition.name}{" "}
                    · {definition.sessionCount} sessions
                  </option>
                ))}
              </select>
            </label>
            <label className="full" htmlFor={`${fields}-courtesy-reason`}>
              Reason
              <input
                id={`${fields}-courtesy-reason`}
                required
                minLength={3}
                value={courtesyReason}
                onChange={(event) => setCourtesyReason(event.target.value)}
              />
            </label>
            <div className="form-actions full">
              <button type="button" onClick={() => setAssigning(false)}>
                Cancel
              </button>
              <button
                className="primary"
                disabled={assignBusy || courtesyReason.trim().length < 3}
              >
                {assignBusy ? "Granting…" : "Grant credits"}
              </button>
            </div>
          </form>
        </Dialog>
      )}
      {adjustingBalance && (
        <Dialog
          title="Adjust account credit"
          description="This is money on the account, separate from lesson credits. Positive amounts add studio credit; negative amounts correct or remove it."
          onClose={() => setAdjustingBalance(false)}
        >
          <form className="workflow-form" onSubmit={adjustBalance}>
            <label>
              Amount ({data.settings.currency})
              <input
                required
                type="number"
                step={1 / balanceUnit}
                min="-10000"
                max="10000"
                value={balanceAmount}
                onChange={(event) => setBalanceAmount(event.target.value)}
              />
            </label>
            <label className="full">
              Reason
              <input
                required
                minLength={3}
                value={balanceReason}
                onChange={(event) => setBalanceReason(event.target.value)}
              />
            </label>
            <div className="form-actions full">
              <button type="button" onClick={() => setAdjustingBalance(false)}>
                Cancel
              </button>
              <button
                className="primary"
                disabled={
                  !Number(balanceAmount) || balanceReason.trim().length < 3
                }
              >
                Save dollar adjustment
              </button>
            </div>
          </form>
        </Dialog>
      )}
    </div>
  );
}
