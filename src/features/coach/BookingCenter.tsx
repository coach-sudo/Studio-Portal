import { currencyMinorDigits } from "../../domain/displayCurrency";
import {
  applicableStudentRate,
  coachLessonPrice,
} from "../../domain/studentPricing";
import { CoachLessonBilling } from "../finance/CoachLessonBilling";
import { lessonBillingStatus } from "../../domain/lessonPayment";
import {
  useWorkspaceNavigation,
  useUrlChoice,
} from "../../hooks/useWorkspaceLocation";
import { WritingArea } from "../../components/WritingArea";
import { CreditCancellationChoice } from "../../components/CreditCancellationChoice";
import {
  lessonCreditDebit,
  settleDemoLessonCredits,
} from "../../domain/credits";
import { useQueryClient } from "@tanstack/react-query";
import {
  CalendarClock,
  CalendarDays,
  CheckCircle2,
  Plus,
  Users,
} from "lucide-react";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { WorkspaceReturn } from "../../components/WorkspaceReturn";
import {
  Link,
  useLocation,
  useNavigate,
  useSearchParams,
} from "react-router-dom";
import {
  Drawer,
  EmptyState,
  PageHeader,
  PageSkeleton,
  Section,
  Status,
} from "../../components/Primitives";
import {
  bookingAdminCommand,
  createCoachBooking,
  loadPlatformHealth,
  studioCommand,
  type BookingAdminResource,
  type PlatformHealth,
} from "../../data/bookingCommands";
import { cancelDemoBooking, seriesDates } from "../../domain/booking";
import { formatMoney } from "../../domain/finance";
import type {
  AvailabilityRule,
  Booking,
  BookingService,
  Lesson,
  MeetingProvider,
  RecurringSeries,
  ServiceOffering,
  StudioSettings,
  StudioSnapshot,
} from "../../domain/model";
import {
  formatStudioDateTime,
  formatStudioTime,
} from "../../domain/presentation";
import { bookingForLesson } from "../../domain/packageForecast";
import { invalidateStudioDomains, useStudioRoute } from "../../hooks/useStudio";
import { useStudioStore } from "../../state/StudioStore";
import { LessonsView } from "./StudioOperations";

import { Availability } from "./BookingAvailability";
import {
  bookingTone,
  serviceName,
  tabs,
  uid,
  type Tab,
} from "./BookingCenter.shared";
import { Classes } from "./BookingClasses";
import { ManualBookingDialog, Overview } from "./BookingOverview";
import { Series } from "./BookingSeries";
import { Services } from "./BookingServices";
import { BookingSetup } from "./BookingSetup";
import { bookingCenterDomains } from "./routeDomains";
import { LessonReadinessPanel } from "./LessonReadinessPanel";

function calendarBookings(lesson: Lesson, data: StudioSnapshot): Booking[] {
  const linked = data.bookings.filter((booking) =>
    data.lessonParticipants.some(
      (participant) =>
        participant.lessonId === lesson.id &&
        participant.bookingId === booking.id,
    ),
  );
  if (linked.length) return linked;
  const booking = bookingForLesson(lesson, data);
  return booking ? [booking] : [];
}

export function BookingCenter() {
  const [searchParams, setSearchParams] = useSearchParams();
  const { state: navigationState } = useLocation();
  const openedAppointmentRequest = useRef("");
  const appointmentOpener = useRef<{
    lesson: string;
    element: HTMLElement | null;
    opened: boolean;
  } | null>(null);
  const scheduleStudentId = searchParams.get("scheduleStudent");
  const requestedView = searchParams.get("view");
  const [tab, setTab] = useUrlChoice(
    "view",
    tabs.map(([id]) => id),
    "calendar",
  );
  const store = useStudioStore();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [dialog, setDialog] = useState<{
    type: string;
    item?: any;
    lessonId?: string;
  }>();
  useEffect(() => {
    if (searchParams.get("create") !== "booking") return;
    setDialog({ type: "manual" });
    const next = new URLSearchParams(searchParams);
    next.delete("create");
    setSearchParams(next, { replace: true, state: navigationState });
  }, [navigationState, searchParams, setSearchParams]);
  const { data, isLoading, isDemo } = useStudioRoute(
    "coach",
    undefined,
    bookingCenterDomains(
      tab,
      !dialog &&
        !scheduleStudentId &&
        !searchParams.has("lesson") &&
        !searchParams.has("booking") &&
        (searchParams.get("calendarView") === "list" ||
          searchParams.has("lessonBatch")),
    ),
  );
  const [notice, setNotice] = useState("");
  const [health, setHealth] = useState<PlatformHealth>({
    mode: "demo",
    supabase: false,
    stripe: false,
    googleCalendar: false,
    gmail: false,
    scheduledWorkers: false,
  });
  useEffect(() => {
    void loadPlatformHealth().then(setHealth);
  }, []);
  useEffect(() => {
    if (!data) return;
    const bookingId = searchParams.get("booking");
    const lessonId = searchParams.get("lesson");
    if (!bookingId && !lessonId) {
      openedAppointmentRequest.current = "";
      setDialog((current) =>
        current && ["booking", "lesson"].includes(current.type)
          ? undefined
          : current,
      );
      return;
    }
    const request = JSON.stringify([bookingId, lessonId]);
    // Live snapshots can change identity on every render. Open each deep link
    // once so a data refresh cannot reopen a dismissed drawer during navigation.
    if (openedAppointmentRequest.current === request) return;
    const lesson = data.lessons.find((item) => item.id === lessonId);
    const related = lesson ? calendarBookings(lesson, data) : [];
    const booking =
      data.bookings.find((item) => item.id === bookingId) ||
      (related.length === 1 ? related[0] : undefined);
    if (booking) {
      openedAppointmentRequest.current = request;
      setDialog({
        type: "booking",
        item: booking,
        lessonId: related.some((item) => item.id === booking.id)
          ? lesson?.id
          : undefined,
      });
    } else if (lesson) {
      openedAppointmentRequest.current = request;
      setDialog({ type: "lesson", item: lesson });
    }
  }, [data, searchParams]);
  useEffect(() => {
    const opener = appointmentOpener.current;
    if (!opener) return;
    if (dialog) {
      opener.opened = true;
      return;
    }
    if (
      isLoading ||
      searchParams.has("lesson") ||
      searchParams.has("booking") ||
      !opener.opened
    )
      return;
    // Passive unmount cleanup has released the drawer's focus trap. Restore in
    // this commit, rather than a cancellable animation frame tied to changing
    // live snapshots. If loading replaced the button, find its occurrence again.
    const target = opener.element?.isConnected
      ? opener.element
      : [
          ...document.querySelectorAll<HTMLElement>("[data-calendar-lesson]"),
        ].find((el) => el.dataset.calendarLesson === opener.lesson);
    if (target) {
      target.focus();
      if (document.activeElement === target) appointmentOpener.current = null;
    }
  }, [dialog, isLoading, searchParams, data]);
  if (isLoading || !data)
    return <PageSkeleton label="Opening booking center…" />;

  function openCalendarLesson(lesson: Lesson, opener: HTMLButtonElement) {
    appointmentOpener.current = {
      lesson: lesson.id,
      // Activation does not always focus a button (notably touch), and a route
      // update may already have replaced it. Keep the actual activating control.
      element: opener,
      opened: false,
    };
    setSearchParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        next.set("lesson", lesson.id);
        next.delete("booking");
        return next;
      },
      { state: navigationState },
    );
    // The URL effect opens the drawer after navigation commits. Opening local
    // state first lets a fresh snapshot with the old URL immediately close it
    // and consume its focus-return intent before the real drawer opens.
  }

  function closeAppointment() {
    // Let the URL effect close the drawer after navigation commits as well.
    // Clearing local state first races the still-open URL and fresh snapshots.
    setSearchParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        next.delete("booking");
        next.delete("lesson");
        return next;
      },
      { replace: true, state: navigationState },
    );
  }

  async function run(
    resource: BookingAdminResource,
    command: string,
    payload: Record<string, unknown>,
    item: { id: string; version: number } | undefined,
    mutate: (draft: StudioSnapshot) => void,
  ) {
    setNotice("");
    try {
      if (isDemo) store.transact((draft) => mutate(draft));
      else {
        await bookingAdminCommand(resource, {
          command,
          id: item?.id,
          expectedVersion: item?.version,
          payload,
        });
        await invalidateStudioDomains(queryClient, [
          "booking",
          "finance",
          "lessons",
          "messaging",
        ]);
      }
      if (dialog?.type === "booking" || dialog?.type === "lesson")
        closeAppointment();
      else setDialog(undefined);
      setNotice("Saved. The booking workspace has been updated.");
    } catch (reason) {
      setNotice(
        reason instanceof Error
          ? reason.message
          : "The change could not be saved.",
      );
    }
  }

  function closeManualBooking() {
    if (scheduleStudentId) {
      navigate("/coach/students/" + encodeURIComponent(scheduleStudentId), {
        replace: true,
      });
    } else setDialog(undefined);
  }

  async function saveManualBooking(
    payload: Record<string, unknown>,
    key: string,
  ) {
    let receipt: Awaited<ReturnType<typeof createCoachBooking>>;
    if (isDemo) {
      const startsAt = String(payload.starts_at);
      const cadence = payload.recurrence;
      const identity = { bookingId: uid("booking"), lessonId: uid("lesson") };
      const timezone = String(payload.timezone);
      const starts =
        cadence === "weekly" || cadence === "biweekly"
          ? [
              startsAt,
              ...seriesDates(
                startsAt,
                cadence,
                Number(payload.occurrence_count),
                timezone,
              ).slice(1),
            ]
          : [startsAt];
      store.transact((draft) => {
        const seriesId = starts.length > 1 ? uid("series") : undefined;
        if (seriesId && (cadence === "weekly" || cadence === "biweekly")) {
          draft.recurringSeries.push({
            id: seriesId,
            studioId: draft.studioId,
            serviceId: String(payload.service_id),
            studentId: String(payload.student_id),
            kind: "fixed",
            cadence,
            status: "active",
            startsOn: startsAt,
            endsOn: starts.at(-1),
            occurrenceCount: starts.length,
            paymentPolicy: "pay_later",
            recurrenceRule: {
              intervalWeeks: cadence === "weekly" ? 1 : 2,
              slots: [],
              bookingMode: "per_occurrence",
            },
            studentCanModify: false,
            discountMinor: 0,
            version: 1,
            updatedAt: new Date().toISOString(),
          });
        }
        starts.forEach((start, index) =>
          createDemoManualBooking(
            draft,
            { ...payload, starts_at: start },
            index === 0
              ? identity
              : { bookingId: uid("booking"), lessonId: uid("lesson") },
            seriesId,
          ),
        );
      });
      receipt = { ...identity, occurrenceCount: starts.length };
    } else {
      receipt = await createCoachBooking(payload, key);
      await invalidateStudioDomains(queryClient, [
        "booking",
        "finance",
        "lessons",
        "messaging",
      ]);
    }
    setDialog(undefined);
    setNotice(
      payload.historical
        ? "Past lesson recorded."
        : (receipt.occurrenceCount ?? 0) > 1
          ? `${receipt.occurrenceCount} lessons scheduled.`
          : "Lesson scheduled.",
    );
    setSearchParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        next.delete("scheduleStudent");
        next.set("booking", receipt.bookingId);
        next.set("lesson", receipt.lessonId);
        return next;
      },
      { replace: true, state: navigationState },
    );
  }

  async function saveBookingSettings(updates: Partial<StudioSettings>) {
    setNotice("");
    try {
      if (isDemo)
        store.transact((draft) => {
          draft.settings = { ...draft.settings, ...updates };
        });
      else {
        await studioCommand("settings", {
          command: "update",
          expectedVersion: 1,
          payload: { settings: updates, baseSettings: data!.settings },
          reason: "Coach updated booking setup",
        });
        await invalidateStudioDomains(queryClient, ["identity", "booking"]);
      }
      setNotice("Booking page and booking preferences saved.");
    } catch (reason) {
      setNotice(
        reason instanceof Error
          ? reason.message
          : "Booking setup could not be saved.",
      );
      throw reason;
    }
  }

  const isConfiguration = ["setup", "services", "availability"].includes(tab);
  const configuration = (
    <details className="booking-configuration" open={isConfiguration}>
      <summary>Scheduling configuration</summary>
      <nav className="subnav" aria-label="Scheduling configuration">
        {tabs
          .filter(([id]) => ["setup", "services", "availability"].includes(id))
          .map(([id, label]) => (
            <button
              key={id}
              className={tab === id ? "active" : ""}
              aria-pressed={tab === id}
              onClick={() => setTab(id)}
            >
              {label}
            </button>
          ))}
      </nav>
      {!data.availabilityRules.length && (
        <p className="portal-notice" role="status">
          <CalendarClock />
          Public booking is waiting for weekly hours. Open Availability and add
          at least one bookable window.
        </p>
      )}
      <a href="/book" target="_blank" rel="noreferrer">
        View public booking page
      </a>
    </details>
  );

  return (
    <div className="page booking-center">
      <WorkspaceReturn from={/^\/coach\/students\//} label="Back to student" />
      <PageHeader
        title="Scheduling"
        action={
          <button
            className="primary-button"
            onClick={() => setDialog({ type: "manual" })}
          >
            <Plus aria-hidden="true" />
            New booking
          </button>
        }
      />
      {isDemo && (
        <p className="portal-notice">
          <CheckCircle2 />
          Interactive demo: changes persist across this browser session until
          refresh.
        </p>
      )}
      {notice && (
        <p className="portal-notice" role="status">
          {notice}
        </p>
      )}
      <nav className="subnav record-tabs" aria-label="Booking sections">
        {tabs
          .filter(([id]) =>
            ["calendar", "overview", "classes", "series"].includes(id),
          )
          .map(([id, label]) => (
            <button
              key={id}
              className={tab === id ? "active" : ""}
              aria-pressed={tab === id}
              onClick={() => setTab(id)}
            >
              {label}
            </button>
          ))}
      </nav>
      {isConfiguration && configuration}
      {tab === "overview" && (
        <Overview
          data={data}
          health={health}
          onViewAll={() => setTab("calendar")}
          onBooking={(item) => setDialog({ type: "booking", item })}
        />
      )}
      {tab === "setup" && (
        <BookingSetup value={data.settings} onSave={saveBookingSettings} />
      )}
      {tab === "calendar" && (
        <LessonsView
          data={data}
          isDemo={isDemo}
          onOpenLesson={openCalendarLesson}
        />
      )}
      {tab === "services" && (
        <Services
          data={data}
          onAdd={() => setDialog({ type: "service" })}
          onEdit={(item) => setDialog({ type: "service", item })}
        />
      )}
      {tab === "availability" && (
        <Availability
          data={data}
          onSaveVisibility={(percent) =>
            saveBookingSettings({
              bookingDefaults: {
                ...data.settings.bookingDefaults,
                visibleSlotsPercent: percent,
              },
            })
          }
          onRule={(item) => setDialog({ type: "rule", item })}
          onException={() => setDialog({ type: "exception" })}
          onDeleteRule={(item) =>
            void run("availability", "delete", {}, item, (draft) => {
              draft.availabilityRules = draft.availabilityRules.filter(
                (row) => row.id !== item.id,
              );
            })
          }
          onDeleteException={(item) =>
            void run("exceptions", "delete", {}, item, (draft) => {
              draft.availabilityExceptions =
                draft.availabilityExceptions.filter(
                  (row) => row.id !== item.id,
                );
            })
          }
        />
      )}
      {tab === "classes" && (
        <Classes
          data={data}
          onCreate={() => setDialog({ type: "offering" })}
          onOpen={(item) => navigate(`/coach/classes/${item.id}`)}
          onRoster={(item) => setDialog({ type: "roster", item })}
        />
      )}
      {tab === "series" && (
        <Series
          data={data}
          onManage={(item) => {
            if (item.recurrenceRule?.bookingMode !== "per_occurrence") {
              setDialog({ type: "series", item });
              return;
            }
            const next = data.lessons
              .filter(
                (lesson) =>
                  lesson.seriesId === item.id &&
                  lesson.status === "scheduled" &&
                  Date.parse(lesson.startsAt) > Date.now(),
              )
              .sort(
                (a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt),
              )[0];
            if (next && item.studentId) {
              navigate(`/coach/students/${item.studentId}/lessons/${next.id}`);
            } else setNotice("This series has no upcoming lessons to change.");
          }}
        />
      )}
      {!isConfiguration && configuration}
      {scheduleStudentId &&
      !data.students.some((student) => student.id === scheduleStudentId) ? (
        <p className="portal-notice" role="alert">
          This student is unavailable for scheduling.{" "}
          <Link to="/coach/students">Return to students</Link>
        </p>
      ) : (
        (scheduleStudentId || dialog?.type === "manual") && (
          <ManualBookingDialog
            key={scheduleStudentId || "new-booking"}
            data={data}
            isDemo={isDemo}
            initialStudentId={scheduleStudentId ?? undefined}
            onClose={closeManualBooking}
            onSave={saveManualBooking}
          />
        )
      )}
      {dialog?.type === "service" && (
        <ServiceDialog
          service={dialog.item}
          settings={data.settings}
          onClose={() => setDialog(undefined)}
          onSave={(value) =>
            run(
              "services",
              dialog.item ? "update" : "create",
              toServiceRow(value, data.studioId),
              dialog.item,
              (draft) => {
                if (dialog.item)
                  Object.assign(
                    draft.bookingServices.find(
                      (item) => item.id === dialog.item.id,
                    )!,
                    value,
                    {
                      version: dialog.item.version + 1,
                      updatedAt: new Date().toISOString(),
                    },
                  );
                else draft.bookingServices.push(value);
              },
            )
          }
        />
      )}
      {dialog?.type === "rule" && (
        <RuleDialog
          rule={dialog.item}
          onClose={() => setDialog(undefined)}
          onSave={(value) => {
            const saved = data.availabilityRules.find(
              (item) => item.id === value.id,
            );
            return run(
              "availability",
              saved ? "update" : "create",
              toRuleRow(value, data.studioId),
              saved,
              (draft) => {
                const existing = draft.availabilityRules.find(
                  (item) => item.id === value.id,
                );
                if (existing)
                  Object.assign(existing, value, {
                    version: existing.version + 1,
                    updatedAt: new Date().toISOString(),
                  });
                else draft.availabilityRules.push(value);
              },
            );
          }}
        />
      )}
      {dialog?.type === "exception" && (
        <ExceptionDialog
          onClose={() => setDialog(undefined)}
          onSave={(value) =>
            run(
              "exceptions",
              "create",
              {
                studio_id: data.studioId,
                starts_at: value.startsAt,
                ends_at: value.endsAt,
                kind: value.kind,
                label: value.label,
              },
              undefined,
              (draft) => draft.availabilityExceptions.push(value),
            )
          }
        />
      )}
      {dialog?.type === "offering" && (
        <OfferingDialog
          services={data.bookingServices.filter(
            (item) => item.category === "group_class",
          )}
          onClose={() => setDialog(undefined)}
          onSave={(value) =>
            run(
              "offerings",
              "create_offering",
              {
                studio_id: data.studioId,
                service_id: value.serviceId,
                title: value.title,
                starts_at: value.startsAt,
                enrollment_closes_at: value.enrollmentClosesAt,
                capacity: value.capacity,
                published: value.published,
                occurrence_count: value.lessonIds.length,
                description: value.description,
                meeting_url: value.meetingUrl,
                resource_links: value.resourceLinks,
              },
              undefined,
              (draft) => createDemoOffering(draft, value),
            )
          }
        />
      )}
      {dialog?.type === "roster" && (
        <RosterDialog
          offering={dialog.item}
          data={data}
          onClose={() => setDialog(undefined)}
          onDelete={() => {
            if (
              !window.confirm(
                `Delete “${dialog.item.title}” and its unsold occurrences?`,
              )
            )
              return;
            void run("offerings", "delete", {}, dialog.item, (draft) => {
              draft.serviceOfferings = draft.serviceOfferings.filter(
                (item) => item.id !== dialog.item.id,
              );
              draft.lessons = draft.lessons.filter(
                (lesson) => !dialog.item.lessonIds.includes(lesson.id),
              );
            });
          }}
        />
      )}
      {dialog?.type === "series" && (
        <SeriesDialog
          series={dialog.item}
          onClose={() => setDialog(undefined)}
          onSave={(status) =>
            run("series", "update", { status }, dialog.item, (draft) => {
              const series = draft.recurringSeries.find(
                (item) => item.id === dialog.item.id,
              )!;
              series.status = status;
              series.version += 1;
              series.updatedAt = new Date().toISOString();
            })
          }
        />
      )}
      {dialog?.type === "booking" && (
        <BookingDialog
          booking={dialog.item}
          data={data}
          lessonId={dialog.lessonId}
          onClose={closeAppointment}
          onAction={(command, payload = {}) =>
            run("bookings", command, payload, dialog.item, (draft) => {
              if (command === "confirm_location") {
                const booking = draft.bookings.find(
                  (item) => item.id === dialog.item.id,
                )!;
                booking.inPersonLocation = String(payload.location);
                booking.locationConfirmedAt = new Date().toISOString();
                booking.version += 1;
                draft.lessons
                  .filter((lesson) =>
                    draft.lessonParticipants.some(
                      (part) =>
                        part.bookingId === booking.id &&
                        part.lessonId === lesson.id,
                    ),
                  )
                  .forEach(
                    (lesson) =>
                      (lesson.locationLabel = String(payload.location)),
                  );
              } else {
                if (command === "cancel") {
                  const ids = draft.lessonParticipants
                    .filter((p) => p.bookingId === dialog.item.id)
                    .map((p) => p.lessonId);
                  for (const id of ids)
                    settleDemoLessonCredits(
                      draft,
                      id,
                      payload.useCredit === true,
                      dialog.item.studentId,
                    );
                }
                changeDemoBooking(draft, dialog.item.id, command);
              }
            })
          }
        />
      )}
      {dialog?.type === "lesson" && (
        <CalendarLessonDrawer
          lesson={
            data.lessons.find((lesson) => lesson.id === dialog.item.id) ??
            dialog.item
          }
          data={data}
          isDemo={isDemo}
          onClose={closeAppointment}
          onBooking={(booking) =>
            setDialog({
              type: "booking",
              item: booking,
              lessonId: dialog.item.id,
            })
          }
        />
      )}
    </div>
  );
}

function ServiceDialog({
  service,
  settings,
  onClose,
  onSave,
}: {
  service?: BookingService;
  settings: StudioSnapshot["settings"];
  onClose: () => void;
  onSave: (value: BookingService) => void;
}) {
  const [value, setValue] = useState<BookingService>(() =>
    service
      ? structuredClone(service)
      : {
          id: uid("service"),
          studioId: "studio-stage-story",
          slug: "",
          name: "",
          description: "",
          category: "private",
          durationMinutes: 60,
          priceMinor: settings.lessonRatesMinor[60],
          depositMinor: 0,
          depositType: "none",
          balanceDueTiming: "at_booking",
          autoChargeBalance: false,
          currency: settings.currency,
          capacity: 1,
          locationOptions: (
            Object.entries(settings.meetingFormats)
              .filter(([, format]) => format.enabled)
              .map(
                ([provider]) => provider,
              ) as BookingService["locationOptions"]
          ).filter(
            (provider) =>
              provider === "google_meet" || provider === "in_person",
          ),
          defaultLocation: settings.meetingFormats.google_meet?.enabled
            ? "google_meet"
            : "in_person",
          recurrenceOptions: ["none"],
          paymentPolicies: ["pay_now", "pay_later"],
          bufferBeforeMinutes: settings.bookingDefaults.bufferBeforeMinutes,
          bufferAfterMinutes: settings.bookingDefaults.bufferAfterMinutes,
          bufferByLocation: {},
          locationPriceAdjustments: {
            in_person: settings.bookingDefaults.inPersonUpchargeMinor,
          },
          minimumNoticeHours: settings.bookingDefaults.minimumNoticeHours,
          bookingHorizonDays: settings.bookingDefaults.bookingHorizonDays,
          slotIntervalMinutes: 30,
          policy: {
            cancellationWindowHours:
              settings.bookingDefaults.cancellationWindowHours,
            rescheduleLimit: 1,
            settlement: "original_payment",
            lateSettlement: "none",
          },
          policyVersion: 1,
          published: false,
          version: 1,
          updatedAt: new Date().toISOString(),
        },
  );
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const field = event.currentTarget.querySelector("input")!;
    field.setCustomValidity("");
    const fail = (message: string) => {
      field.setCustomValidity(message);
      field.reportValidity();
    };
    if (!value.locationOptions.length || !value.paymentPolicies.length) {
      fail("Choose at least one delivery and payment option.");
      return;
    }
    if (!value.locationOptions.includes(value.defaultLocation)) {
      fail("Choose a default delivery that is enabled.");
      return;
    }
    if (value.paymentPolicies.includes("deposit") && value.depositMinor <= 0) {
      fail("Set a deposit amount before enabling deposits.");
      return;
    }
    onSave({
      ...value,
      slug:
        value.slug ||
        value.name
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-|-$/g, ""),
      capacity: value.category === "private" ? 1 : value.capacity,
    });
  };
  const toggle = <T extends string>(items: T[], item: T, checked: boolean) =>
    checked
      ? [...new Set([...items, item])]
      : items.filter((current) => current !== item);
  const priceUnit = 10 ** currencyMinorDigits(value.currency);
  return (
    <Drawer
      title={service ? "Edit service" : "Add service"}
      description="Pricing and policies affect new bookings. Rates also update package offers; existing purchases and renewals keep their price."
      onClose={onClose}
    >
      <form className="workflow-form service-editor" onSubmit={submit}>
        <fieldset className="editor-group full">
          <legend>Basics</legend>
          <label>
            Name
            <input
              required
              value={value.name}
              onChange={(event) =>
                setValue({ ...value, name: event.target.value })
              }
            />
          </label>
          <label>
            Category
            <select
              value={value.category}
              onChange={(event) =>
                setValue({
                  ...value,
                  category: event.target.value as BookingService["category"],
                })
              }
            >
              <option value="private">Private</option>
              <option value="group_class">Group class</option>
              {service?.category === "course" && (
                <option value="course" disabled>
                  Course (existing only)
                </option>
              )}
            </select>
          </label>
          <label className="full">
            Description
            <WritingArea
              required
              value={value.description}
              onChange={(event) =>
                setValue({ ...value, description: event.target.value })
              }
            />
          </label>
          <label>
            Duration (minutes)
            <input
              type="number"
              min="15"
              max="480"
              required
              value={value.durationMinutes}
              onChange={(event) =>
                setValue({
                  ...value,
                  durationMinutes: Number(event.target.value),
                })
              }
            />
          </label>
        </fieldset>
        <fieldset className="editor-group full">
          <legend>Pricing</legend>
          <label>
            Price ({value.currency})
            <input
              type="number"
              min="0"
              step={1 / priceUnit}
              required
              value={value.priceMinor / priceUnit}
              onChange={(event) =>
                setValue({
                  ...value,
                  priceMinor: Math.round(
                    Number(event.target.value) * priceUnit,
                  ),
                })
              }
            />
          </label>
          {!service && (
            <label>
              Use a studio default rate
              <select
                value=""
                onChange={(e) => {
                  const key = e.target.value;
                  if (!key) return;
                  const amount =
                    settings.lessonRatesMinor[key as "intro" | 30 | 60 | 90];
                  setValue((v) => ({
                    ...v,
                    priceMinor: amount,
                    ...(key === "intro"
                      ? {}
                      : { durationMinutes: Number(key) }),
                  }));
                }}
              >
                <option value="">Choose a default</option>
                <option value="30">30-minute lesson</option>
                <option value="60">60-minute lesson</option>
                <option value="90">90-minute lesson</option>
                <option value="intro">
                  Intro rate (keep selected duration)
                </option>
              </select>
            </label>
          )}
          <label>
            Extra charge for in-person lessons ({value.currency})
            <input
              type="number"
              min="0"
              step={1 / priceUnit}
              value={
                Number(value.locationPriceAdjustments.in_person || 0) /
                priceUnit
              }
              onChange={(event) =>
                setValue({
                  ...value,
                  locationPriceAdjustments: {
                    ...value.locationPriceAdjustments,
                    in_person: Math.round(
                      Number(event.target.value) * priceUnit,
                    ),
                  },
                })
              }
            />
          </label>
          <label>
            Deposit ({value.currency})
            <input
              type="number"
              min="0"
              max={value.priceMinor / priceUnit}
              step={1 / priceUnit}
              value={value.depositMinor / priceUnit}
              onChange={(event) =>
                setValue({
                  ...value,
                  depositMinor: Math.round(
                    Number(event.target.value) * priceUnit,
                  ),
                })
              }
            />
          </label>
        </fieldset>
        <fieldset className="editor-group full">
          <legend>Scheduling</legend>
          <label>
            Capacity
            <input
              type="number"
              min="1"
              disabled={value.category === "private"}
              value={value.capacity}
              onChange={(event) =>
                setValue({ ...value, capacity: Number(event.target.value) })
              }
            />
          </label>
          <label>
            How soon someone can book (hours)
            <input
              type="number"
              min="0"
              value={value.minimumNoticeHours}
              onChange={(event) =>
                setValue({
                  ...value,
                  minimumNoticeHours: Number(event.target.value),
                })
              }
            />
          </label>
          <label>
            How far ahead people can book (days)
            <input
              type="number"
              min="1"
              max="730"
              value={value.bookingHorizonDays}
              onChange={(event) =>
                setValue({
                  ...value,
                  bookingHorizonDays: Number(event.target.value),
                })
              }
            />
          </label>
          <label>
            Break before this lesson (minutes)
            <input
              type="number"
              min="0"
              value={value.bufferBeforeMinutes}
              onChange={(event) =>
                setValue({
                  ...value,
                  bufferBeforeMinutes: Number(event.target.value),
                })
              }
            />
          </label>
          <label>
            Break after this lesson (minutes)
            <input
              type="number"
              min="0"
              value={value.bufferAfterMinutes}
              onChange={(event) =>
                setValue({
                  ...value,
                  bufferAfterMinutes: Number(event.target.value),
                })
              }
            />
          </label>
          <label>
            How often available start times appear (minutes)
            <input
              type="number"
              min="5"
              max="120"
              value={value.slotIntervalMinutes}
              onChange={(event) =>
                setValue({
                  ...value,
                  slotIntervalMinutes: Number(event.target.value),
                })
              }
            />
          </label>
        </fieldset>
        <fieldset className="editor-group full">
          <legend>Cancellation</legend>
          <label>
            Notice required to cancel or reschedule (hours)
            <input
              type="number"
              min="0"
              value={value.policy.cancellationWindowHours}
              onChange={(event) =>
                setValue({
                  ...value,
                  policy: {
                    ...value.policy,
                    cancellationWindowHours: Number(event.target.value),
                  },
                })
              }
            />
          </label>
          <label>
            Times a client can reschedule themselves
            <input
              type="number"
              min="0"
              max="10"
              value={value.policy.rescheduleLimit}
              onChange={(event) =>
                setValue({
                  ...value,
                  policy: {
                    ...value.policy,
                    rescheduleLimit: Number(event.target.value),
                  },
                })
              }
            />
          </label>
          <label>
            On-time settlement
            <select
              value={value.policy.settlement}
              onChange={(event) =>
                setValue({
                  ...value,
                  policy: {
                    ...value.policy,
                    settlement: event.target
                      .value as BookingService["policy"]["settlement"],
                  },
                })
              }
            >
              <option value="original_payment">Original payment</option>
              <option value="studio_credit">Studio credit</option>
              <option value="manual">Manual</option>
              <option value="none">None</option>
            </select>
          </label>
          <label>
            Late settlement
            <select
              value={value.policy.lateSettlement}
              onChange={(event) =>
                setValue({
                  ...value,
                  policy: {
                    ...value.policy,
                    lateSettlement: event.target
                      .value as BookingService["policy"]["lateSettlement"],
                  },
                })
              }
            >
              <option value="none">None</option>
              <option value="studio_credit">Studio credit</option>
              <option value="manual">Manual</option>
              <option value="original_payment">Original payment</option>
            </select>
          </label>
        </fieldset>
        <fieldset className="editor-group full">
          <legend>Location & payment</legend>
          <fieldset className="full option-fieldset">
            <legend>Delivery</legend>
            {(["google_meet", "in_person"] as const).map((item) => (
              <label className="check-row" key={item}>
                <input
                  type="checkbox"
                  checked={value.locationOptions.includes(item)}
                  onChange={(event) =>
                    setValue({
                      ...value,
                      locationOptions: toggle(
                        value.locationOptions,
                        item,
                        event.target.checked,
                      ),
                    })
                  }
                />
                {item.replaceAll("_", " ")}
              </label>
            ))}
          </fieldset>
          <label>
            Default delivery
            <select
              value={value.defaultLocation}
              onChange={(event) =>
                setValue({
                  ...value,
                  defaultLocation: event.target
                    .value as BookingService["defaultLocation"],
                })
              }
            >
              {value.locationOptions.map((item) => (
                <option key={item} value={item}>
                  {item.replaceAll("_", " ")}
                </option>
              ))}
            </select>
          </label>
          <fieldset className="full option-fieldset">
            <legend>Recurrence</legend>
            {(["none", "weekly", "biweekly"] as const).map((item) => (
              <label className="check-row" key={item}>
                <input
                  type="checkbox"
                  checked={value.recurrenceOptions.includes(item)}
                  disabled={item === "none"}
                  onChange={(event) =>
                    setValue({
                      ...value,
                      recurrenceOptions: toggle(
                        value.recurrenceOptions,
                        item,
                        event.target.checked,
                      ),
                    })
                  }
                />
                {item.replaceAll("_", " ")}
              </label>
            ))}
          </fieldset>
          <fieldset className="full option-fieldset">
            <legend>Payment options</legend>
            {(
              [
                "pay_now",
                "pay_later",
                "deposit",
                "credits",
                "installments",
                "subscription",
              ] as const
            ).map((item) => (
              <label className="check-row" key={item}>
                <input
                  type="checkbox"
                  checked={value.paymentPolicies.includes(item)}
                  onChange={(event) =>
                    setValue({
                      ...value,
                      paymentPolicies: toggle(
                        value.paymentPolicies,
                        item,
                        event.target.checked,
                      ),
                    })
                  }
                />
                {item.replaceAll("_", " ")}
              </label>
            ))}
          </fieldset>
          <label className="check-row full">
            <input
              type="checkbox"
              checked={value.published}
              onChange={(event) =>
                setValue({ ...value, published: event.target.checked })
              }
            />
            Published in public catalog
          </label>
        </fieldset>
        <FormActions onClose={onClose} />
      </form>
    </Drawer>
  );
}
function RuleDialog({
  rule,
  onClose,
  onSave,
}: {
  rule: AvailabilityRule;
  onClose: () => void;
  onSave: (value: AvailabilityRule) => void;
}) {
  const [value, setValue] = useState(rule);
  return (
    <Drawer
      title="Weekly availability"
      description="Times are interpreted in the studio timezone and keep their wall time through daylight-saving changes."
      onClose={onClose}
    >
      <form
        className="workflow-form"
        onSubmit={(event) => {
          event.preventDefault();
          onSave(value);
        }}
      >
        <label>
          Day
          <select
            value={value.weekday}
            onChange={(event) =>
              setValue({ ...value, weekday: Number(event.target.value) })
            }
          >
            {[
              "Sunday",
              "Monday",
              "Tuesday",
              "Wednesday",
              "Thursday",
              "Friday",
              "Saturday",
            ].map((name, index) => (
              <option key={name} value={index}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Timezone
          <input value={value.timezone} readOnly />
        </label>
        <label>
          Starts
          <input
            required
            type="time"
            value={value.startsAtLocal}
            onChange={(event) =>
              setValue({ ...value, startsAtLocal: event.target.value })
            }
          />
        </label>
        <label>
          Ends
          <input
            required
            type="time"
            value={value.endsAtLocal}
            onChange={(event) =>
              setValue({ ...value, endsAtLocal: event.target.value })
            }
          />
        </label>
        <FormActions onClose={onClose} />
      </form>
    </Drawer>
  );
}
function ExceptionDialog({
  onClose,
  onSave,
}: {
  onClose: () => void;
  onSave: (value: StudioSnapshot["availabilityExceptions"][number]) => void;
}) {
  const tomorrow = new Date(Date.now() + 86400000);
  const [label, setLabel] = useState("Studio blackout");
  const [start, setStart] = useState(tomorrow.toISOString().slice(0, 16));
  const [end, setEnd] = useState(
    new Date(tomorrow.getTime() + 86400000).toISOString().slice(0, 16),
  );
  return (
    <Drawer title="Add availability exception" onClose={onClose}>
      <form
        className="workflow-form"
        onSubmit={(event) => {
          event.preventDefault();
          onSave({
            id: uid("exception"),
            studioId: "studio-stage-story",
            label,
            startsAt: new Date(start).toISOString(),
            endsAt: new Date(end).toISOString(),
            kind: "unavailable",
            version: 1,
            updatedAt: new Date().toISOString(),
          });
        }}
      >
        <label className="full">
          Label
          <input
            required
            value={label}
            onChange={(event) => setLabel(event.target.value)}
          />
        </label>
        <label>
          Starts
          <input
            required
            type="datetime-local"
            value={start}
            onChange={(event) => setStart(event.target.value)}
          />
        </label>
        <label>
          Ends
          <input
            required
            type="datetime-local"
            min={start}
            value={end}
            onChange={(event) => setEnd(event.target.value)}
          />
        </label>
        <FormActions onClose={onClose} />
      </form>
    </Drawer>
  );
}
function OfferingDialog({
  services,
  onClose,
  onSave,
}: {
  services: BookingService[];
  onClose: () => void;
  onSave: (value: ServiceOffering) => void;
}) {
  const [serviceId, setServiceId] = useState(services[0]?.id ?? "");
  const [title, setTitle] = useState("");
  const [startsAt, setStartsAt] = useState(
    new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 16),
  );
  const [capacity, setCapacity] = useState(8);
  const [description, setDescription] = useState("");
  const [meetingUrl, setMeetingUrl] = useState("");
  const [resourceText, setResourceText] = useState("");
  const selected = services.find((item) => item.id === serviceId);
  const count = 1;
  return (
    <Drawer title="Create group class" onClose={onClose}>
      <form
        className="workflow-form"
        onSubmit={(event) => {
          event.preventDefault();
          const start = new Date(startsAt);
          onSave({
            id: uid("offering"),
            studioId: selected?.studioId ?? "studio-stage-story",
            serviceId,
            title,
            startsAt: start.toISOString(),
            endsAt: new Date(
              start.getTime() +
                (count - 1) * 7 * 86400000 +
                (selected?.durationMinutes ?? 60) * 60000,
            ).toISOString(),
            enrollmentClosesAt: new Date(
              start.getTime() - 86400000,
            ).toISOString(),
            capacity,
            enrolled: 0,
            lessonIds: Array.from({ length: count }, () => uid("lesson")),
            published: true,
            description,
            meetingUrl: meetingUrl || undefined,
            resourceLinks: resourceText
              .split("\n")
              .map((line) => line.trim())
              .filter(Boolean)
              .map((line) => {
                const [label, ...urlParts] = line.split("|");
                const url = urlParts.join("|").trim() || label.trim();
                return {
                  label: urlParts.length ? label.trim() : "Resource",
                  url,
                };
              }),
            version: 1,
            updatedAt: new Date().toISOString(),
          });
        }}
      >
        <label>
          Service
          <select
            required
            value={serviceId}
            onChange={(event) => setServiceId(event.target.value)}
          >
            {services.map((service) => (
              <option key={service.id} value={service.id}>
                {service.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Capacity
          <input
            type="number"
            min="1"
            value={capacity}
            onChange={(event) => setCapacity(Number(event.target.value))}
          />
        </label>
        <label className="full">
          Offering title
          <input
            required
            value={title}
            onChange={(event) => setTitle(event.target.value)}
          />
        </label>
        <label className="full">
          First occurrence
          <input
            required
            type="datetime-local"
            value={startsAt}
            onChange={(event) => setStartsAt(event.target.value)}
          />
        </label>
        <label className="full">
          Description
          <WritingArea
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            placeholder="What students should know about this class."
          />
        </label>
        <label className="full">
          Google Meet or class link
          <input
            type="url"
            value={meetingUrl}
            onChange={(event) => setMeetingUrl(event.target.value)}
            placeholder="https://meet.google.com/…"
          />
        </label>
        <label className="full">
          Resources
          <WritingArea
            value={resourceText}
            onChange={(event) => setResourceText(event.target.value)}
            placeholder={"Warm-up | https://…\nScript | https://…"}
          />
          <small>One resource per line. Use “Label | URL”.</small>
        </label>
        <p className="portal-notice full">
          <CalendarDays />
          {count} occurrence{count === 1 ? "" : "s"} will be created.
        </p>
        <FormActions onClose={onClose} />
      </form>
    </Drawer>
  );
}
function RosterDialog({
  offering,
  data,
  onClose,
  onDelete,
}: {
  offering: ServiceOffering;
  data: StudioSnapshot;
  onClose: () => void;
  onDelete: () => void;
}) {
  const participants = data.lessonParticipants.filter((part) =>
    offering.lessonIds.includes(part.lessonId),
  );
  const unique = [
    ...new Map(participants.map((part) => [part.email, part])).values(),
  ];
  return (
    <Drawer
      title={`${offering.title} roster`}
      description={`${unique.length} of ${offering.capacity} seats reserved.`}
      onClose={onClose}
    >
      <div className="workflow-content">
        {offering.description && <p>{offering.description}</p>}
        {offering.meetingUrl && (
          <a
            className="button-link"
            href={offering.meetingUrl}
            target="_blank"
            rel="noreferrer"
          >
            Open Google Meet
          </a>
        )}
        {!!offering.resourceLinks?.length && (
          <div className="table-list">
            {offering.resourceLinks.map((resource) => (
              <a
                key={`${resource.label}-${resource.url}`}
                className="button-link"
                href={resource.url}
                target="_blank"
                rel="noreferrer"
              >
                {resource.label}
              </a>
            ))}
          </div>
        )}
        <div className="table-list">
          {unique.map((part) => (
            <article key={part.email}>
              <Users />
              <div>
                <strong>{part.displayName}</strong>
                <small>{part.email}</small>
              </div>
              <Status tone={part.status === "confirmed" ? "good" : "neutral"}>
                {part.status}
              </Status>
            </article>
          ))}
          {!unique.length && (
            <EmptyState
              title="No enrollments yet"
              detail="Confirmed students will appear here."
            />
          )}
        </div>
        <div className="form-actions">
          <button type="button" onClick={onClose}>
            Close
          </button>
          <button
            type="button"
            className="danger-button"
            onClick={onDelete}
            disabled={unique.length > 0}
          >
            Delete offering
          </button>
        </div>
      </div>
    </Drawer>
  );
}
function SeriesDialog({
  series,
  onClose,
  onSave,
}: {
  series: RecurringSeries;
  onClose: () => void;
  onSave: (status: RecurringSeries["status"]) => void;
}) {
  const [status, setStatus] = useState(series.status);
  return (
    <Drawer
      title="Manage recurring series"
      description="Pausing protects existing occurrences. Cancellation ends future unearned occurrences."
      onClose={onClose}
    >
      <form
        className="workflow-form"
        onSubmit={(event) => {
          event.preventDefault();
          onSave(status);
        }}
      >
        <label className="full">
          Series status
          <select
            value={status}
            onChange={(event) =>
              setStatus(event.target.value as RecurringSeries["status"])
            }
          >
            <option value="active">Active</option>
            <option value="paused">Paused</option>
            <option value="cancel_at_period_end">
              Cancel at paid-period end
            </option>
            <option value="cancelled">Cancelled now</option>
          </select>
        </label>
        <FormActions onClose={onClose} />
      </form>
    </Drawer>
  );
}
function BookingDialog({
  booking,
  data,
  lessonId,
  onClose,
  onAction,
}: {
  booking: Booking;
  data: StudioSnapshot;
  lessonId?: string;
  onClose: () => void;
  onAction: (command: string, payload?: Record<string, unknown>) => void;
}) {
  const workspace = useWorkspaceNavigation("/coach/bookings");
  const locationId = useId();
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [consumeCredit, setConsumeCredit] = useState(false);
  const [location, setLocation] = useState(
    booking.inPersonLocation ||
      data.settings.meetingFormats.in_person?.location ||
      "",
  );
  const lesson = lessonId
    ? data.lessons.find((item) => item.id === lessonId)
    : data.lessons.find((item) =>
        data.lessonParticipants.some(
          (participant) =>
            participant.lessonId === item.id &&
            participant.bookingId === booking.id,
        ),
      );
  const relatedStudentId =
    booking.studentId ||
    data.lessonParticipants.find(
      (participant) => participant.bookingId === booking.id,
    )?.studentId;
  const coveredByPackage =
    booking.paymentPolicy === "credits" && booking.paymentStatus === "paid";
  return (
    <Drawer
      title={booking.reference}
      description={`${booking.guestName} · ${serviceName(data, booking.serviceId)}`}
      onClose={onClose}
    >
      <div className="workflow-content">
        {confirmCancel && (
          <section className="policy-box">
            <h3>Cancel this booking?</h3>
            {(booking.paymentPolicy === "credits" ||
              data.lessonParticipants.some(
                (part) =>
                  part.bookingId === booking.id &&
                  data.packages.some(
                    (pkg) =>
                      pkg.studentId === relatedStudentId &&
                      lessonCreditDebit(
                        data.creditEntries,
                        part.lessonId,
                        pkg.id,
                      ) > 0,
                  ),
              )) && (
              <CreditCancellationChoice
                useCredit={consumeCredit}
                onChange={setConsumeCredit}
              />
            )}
            <div className="form-actions">
              <button onClick={() => setConfirmCancel(false)}>
                Keep booking
              </button>
              <button
                className="danger-button"
                onClick={() => onAction("cancel", { useCredit: consumeCredit })}
              >
                Confirm cancellation
              </button>
            </div>
          </section>
        )}
        <div className="integration-detail">
          <article>
            <div>
              <strong>Schedule</strong>
              <small>
                {formatStudioDateTime(
                  lesson?.startsAt || booking.startsAt,
                  data.settings.timezone,
                )}{" "}
                –{" "}
                {formatStudioTime(
                  lesson?.endsAt || booking.endsAt,
                  data.settings.timezone,
                )}{" "}
                · {booking.location.replaceAll("_", " ")}
                {booking.inPersonLocation
                  ? ` · ${booking.inPersonLocation}`
                  : ""}
              </small>
            </div>
            <Status tone={bookingTone(booking.status)}>
              {booking.status.replaceAll("_", " ")}
            </Status>
          </article>
          <article>
            <div>
              <strong>Payment</strong>
              {!coveredByPackage && (
                <small>
                  {formatMoney(booking.paidMinor, booking.currency)} paid of{" "}
                  {formatMoney(booking.totalMinor, booking.currency)}
                </small>
              )}
            </div>
            <Status tone={booking.paymentStatus === "paid" ? "good" : "warn"}>
              {coveredByPackage
                ? "Covered by package"
                : booking.paymentStatus.replaceAll("_", " ")}
            </Status>
          </article>
        </div>
        {lesson &&
          lesson.studentId &&
          lesson.studentId === relatedStudentId && (
            <LessonReadinessPanel lesson={lesson} data={data} />
          )}
        {booking.location === "in_person" && (
          <div className="workflow-form" style={{ padding: 0 }}>
            <label className="full" htmlFor={locationId}>
              Confirmed lesson location
              <input
                id={locationId}
                value={location}
                onChange={(event) => setLocation(event.target.value)}
                placeholder="Studio address or meeting place"
              />
              <small>
                Saving updates the lesson and sends a Google Calendar event
                update to the student.
              </small>
            </label>
          </div>
        )}
        <div className="form-actions appointment-actions">
          {relatedStudentId && (
            <Link
              className="button-link"
              to={`/coach/students/${relatedStudentId}`}
            >
              Open student
            </Link>
          )}
          {lesson && relatedStudentId && (
            <Link
              className="button-link"
              to={`/coach/students/${encodeURIComponent(relatedStudentId)}/lessons/${encodeURIComponent(lesson.id)}`}
              state={workspace.returnState()}
            >
              Open lesson
            </Link>
          )}
          {relatedStudentId &&
            data.conversations.some(
              (item) =>
                item.kind === "direct" && item.studentId === relatedStudentId,
            ) && (
              <Link
                className="button-link"
                to={`/coach/inbox?student=${encodeURIComponent(relatedStudentId)}`}
                state={workspace.returnState()}
              >
                Message
              </Link>
            )}
          {booking.location === "in_person" && (
            <button
              disabled={!location.trim()}
              onClick={() => onAction("confirm_location", { location })}
            >
              Confirm location
            </button>
          )}
          {booking.paidMinor > 0 && booking.paymentStatus !== "refunded" && (
            <button onClick={() => onAction("refund")}>Refund</button>
          )}
          {booking.status === "confirmed" && (
            <button
              onClick={() => {
                setConsumeCredit(false);
                setConfirmCancel(true);
              }}
            >
              Cancel booking
            </button>
          )}
          <button className="primary" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </Drawer>
  );
}
function CalendarLessonDrawer({
  lesson,
  data,
  isDemo,
  onClose,
  onBooking,
}: {
  lesson: Lesson;
  data: StudioSnapshot;
  isDemo: boolean;
  onClose: () => void;
  onBooking: (booking: Booking) => void;
}) {
  const student = data.students.find((item) => item.id === lesson.studentId);
  const bookings = calendarBookings(lesson, data);
  const workspace = useWorkspaceNavigation("/coach/bookings");
  return (
    <Drawer
      title={lesson.topic}
      description={
        student?.fullName ||
        (lesson.offeringId ? "Class appointment" : "Lesson appointment")
      }
      onClose={onClose}
    >
      <div className="workflow-content">
        <dl className="detail-grid appointment-facts">
          <div>
            <dt>Date & time</dt>
            <dd>
              {formatStudioDateTime(lesson.startsAt, data.settings.timezone)}
            </dd>
          </div>
          <div>
            <dt>Duration</dt>
            <dd>
              {Math.round(
                (new Date(lesson.endsAt).getTime() -
                  new Date(lesson.startsAt).getTime()) /
                  60000,
              )}{" "}
              minutes
            </dd>
          </div>
          <div>
            <dt>Delivery / location</dt>
            <dd>{lesson.locationLabel}</dd>
          </div>
          <div>
            <dt>Lesson status</dt>
            <dd>{lesson.status.replaceAll("_", " ")}</dd>
          </div>
          {lesson.paymentStatus && (
            <div>
              <dt>Payment status</dt>
              <dd>{lessonBillingStatus(lesson)}</dd>
            </div>
          )}
          {lesson.priceMinor != null && (
            <div>
              <dt>Payment</dt>
              <dd>
                {formatMoney(lesson.paidMinor || 0, data.settings.currency)}{" "}
                paid of {formatMoney(lesson.priceMinor, data.settings.currency)}
              </dd>
            </div>
          )}
        </dl>
        <div className="form-actions appointment-actions">
          {student && (
            <>
              <Link
                className="button-link primary"
                to={`/coach/students/${encodeURIComponent(student.id)}/lessons/${encodeURIComponent(lesson.id)}`}
                state={workspace.returnState()}
              >
                Open lesson
              </Link>
              <Link
                className="button-link"
                to={`/coach/students/${student.id}`}
              >
                Open student
              </Link>
            </>
          )}
          {student &&
            data.conversations.some(
              (item) => item.kind === "direct" && item.studentId === student.id,
            ) && (
              <Link
                className="button-link"
                to={`/coach/inbox?student=${encodeURIComponent(student.id)}`}
                state={workspace.returnState()}
              >
                Message
              </Link>
            )}
          {lesson.offeringId && (
            <Link
              className="button-link"
              to={`/coach/classes/${lesson.offeringId}`}
            >
              Open class
            </Link>
          )}
          <button type="button" onClick={onClose}>
            Done
          </button>
        </div>
        {student && (
          <Section title="Billing">
            <CoachLessonBilling
              key={lesson.id}
              data={data}
              lesson={lesson}
              isDemo={isDemo}
            />
          </Section>
        )}
        {student && <LessonReadinessPanel lesson={lesson} data={data} />}
        {bookings.length > 1 && (
          <Section title="Participant bookings">
            <div className="table-list">
              {bookings.map((booking) => (
                <article key={booking.id}>
                  <div>
                    <strong>{booking.guestName}</strong>
                    <small>
                      {booking.reference} ·{" "}
                      {booking.status.replaceAll("_", " ")}
                    </small>
                  </div>
                  <button type="button" onClick={() => onBooking(booking)}>
                    View booking
                  </button>
                </article>
              ))}
            </div>
          </Section>
        )}
      </div>
    </Drawer>
  );
}
function FormActions({ onClose }: { onClose: () => void }) {
  return (
    <div className="form-actions">
      <button type="button" onClick={onClose}>
        Cancel
      </button>
      <button className="primary">Save</button>
    </div>
  );
}
function toServiceRow(value: BookingService, studioId: string) {
  return {
    studio_id: studioId,
    slug: value.slug,
    name: value.name,
    description: value.description,
    category: value.category,
    duration_minutes: value.durationMinutes,
    price_minor: value.priceMinor,
    deposit_minor: value.depositMinor,
    deposit_type: value.depositType,
    deposit_percentage: value.depositPercentage ?? null,
    balance_due_timing: value.balanceDueTiming,
    balance_due_hours: value.balanceDueHours ?? null,
    auto_charge_balance: value.autoChargeBalance,
    currency: value.currency,
    capacity: value.capacity,
    location_options: value.locationOptions,
    default_location: value.defaultLocation,
    recurrence_options: value.recurrenceOptions,
    payment_policies: value.paymentPolicies,
    buffer_before_minutes: value.bufferBeforeMinutes,
    buffer_after_minutes: value.bufferAfterMinutes,
    buffer_by_location: value.bufferByLocation,
    location_price_adjustments: value.locationPriceAdjustments,
    minimum_notice_hours: value.minimumNoticeHours,
    booking_horizon_days: value.bookingHorizonDays,
    slot_interval_minutes: value.slotIntervalMinutes,
    policy: value.policy,
    policy_version: value.policyVersion,
    published: value.published,
  };
}
function toRuleRow(value: AvailabilityRule, studioId: string) {
  return {
    studio_id: studioId,
    service_id: value.serviceId ?? null,
    weekday: value.weekday,
    starts_at_local: value.startsAtLocal,
    ends_at_local: value.endsAtLocal,
    timezone: value.timezone,
    active: value.active,
  };
}
function createDemoOffering(draft: StudioSnapshot, offering: ServiceOffering) {
  draft.serviceOfferings.push(offering);
  const service = draft.bookingServices.find(
    (item) => item.id === offering.serviceId,
  )!;
  offering.lessonIds.forEach((id, index) => {
    const startsAt = new Date(
      new Date(offering.startsAt).getTime() + index * 7 * 86400000,
    ).toISOString();
    draft.lessons.push({
      id,
      studioId: draft.studioId,
      studentId: "",
      topic: offering.title,
      startsAt,
      endsAt: new Date(
        new Date(startsAt).getTime() + service.durationMinutes * 60000,
      ).toISOString(),
      status: "scheduled",
      locationType:
        service.defaultLocation === "in_person" ? "in_person" : "virtual",
      locationLabel:
        service.defaultLocation === "in_person"
          ? `${draft.settings.studioName} studio`
          : "Google Meet pending",
      serviceId: service.id,
      offeringId: offering.id,
      meetingProvider: service.defaultLocation,
      capacity: offering.capacity,
      version: 1,
      updatedAt: new Date().toISOString(),
    });
  });
}
function createDemoManualBooking(
  draft: StudioSnapshot,
  payload: Record<string, unknown>,
  { bookingId, lessonId }: { bookingId: string; lessonId: string },
  seriesId?: string,
) {
  const service = draft.bookingServices.find(
      (item) => item.id === payload.service_id,
    )!,
    student = draft.students.find((item) => item.id === payload.student_id)!,
    startsAt = String(payload.starts_at),
    endsAt = new Date(
      new Date(startsAt).getTime() + service.durationMinutes * 60000,
    ).toISOString(),
    location = payload.location as MeetingProvider,
    total =
      payload.historical && payload.historical_financial === "record_only"
        ? 0
        : payload.price_minor == null
          ? coachLessonPrice(
              service,
              location,
              applicableStudentRate(
                draft.studentPricingRules,
                student,
                service.id,
                Date.parse(startsAt),
              ),
            )
          : Number(payload.price_minor),
    now = new Date().toISOString();
  const outcome = (
    payload.historical ? payload.historical_outcome : "scheduled"
  ) as Lesson["status"];
  const paid = payload.historical
    ? payload.historical_financial === "payment_received"
    : payload.mark_paid;
  draft.bookings.push({
    id: bookingId,
    studioId: draft.studioId,
    reference: `SS-${Math.floor(100000 + Math.random() * 899999)}`,
    serviceId: service.id,
    studentId: student.id,
    guestName: student.fullName,
    guestEmail: student.email || student.guardianEmail || "",
    guardianName: student.guardianName,
    guardianEmail: student.guardianEmail,
    forMinor: student.isMinor,
    startsAt,
    endsAt,
    timezone: String(payload.timezone || draft.settings.timezone),
    location,
    status:
      outcome === "cancelled"
        ? "cancelled"
        : ["completed", "no_show"].includes(outcome)
          ? "completed"
          : "confirmed",
    paymentPolicy: "pay_later",
    paymentStatus: total === 0 ? "not_required" : paid ? "paid" : "due",
    totalMinor: total,
    paidMinor: paid ? total : 0,
    currency: service.currency,
    policySnapshot: structuredClone(service.policy),
    adminOverride: { schedule: true },
    rescheduleCount: 0,
    version: 1,
    updatedAt: now,
  });
  draft.lessons.push({
    id: lessonId,
    studioId: draft.studioId,
    studentId: student.id,
    topic: service.name,
    startsAt,
    endsAt,
    status: outcome,
    locationType: location === "in_person" ? "in_person" : "virtual",
    locationLabel:
      location === "in_person"
        ? String(payload.location_label || "Location to be confirmed")
        : "Google Meet pending",
    serviceId: service.id,
    seriesId,
    meetingProvider: location,
    capacity: 1,
    version: 1,
    updatedAt: now,
  });
  draft.lessonParticipants.push({
    id: uid("participant"),
    lessonId,
    bookingId,
    studentId: student.id,
    displayName: student.fullName,
    email: student.email || student.guardianEmail || "",
    status:
      outcome === "completed"
        ? "attended"
        : outcome === "no_show"
          ? "no_show"
          : outcome === "cancelled"
            ? "cancelled"
            : "confirmed",
  });
  if (paid && total > 0)
    draft.payments.push({
      id: uid("payment"),
      studentId: student.id,
      kind: "payment",
      amountMinor: total,
      currency: service.currency,
      externalReference: `manual:${bookingId}`,
      reason: String(payload.reason || "Coach recorded a manual payment"),
      createdAt: now,
    });
}
function changeDemoBooking(draft: StudioSnapshot, id: string, command: string) {
  const booking = draft.bookings.find((item) => item.id === id)!;
  if (command === "refund") {
    booking.paymentStatus = "refunded";
    if (booking.paidMinor > 0 && booking.studentId)
      draft.payments.push({
        id: uid("refund"),
        studentId: booking.studentId,
        kind: "refund",
        amountMinor: booking.paidMinor,
        currency: booking.currency,
        externalReference: `demo-refund:${booking.id}`,
        reason: `Refund ${booking.reference}`,
        createdAt: new Date().toISOString(),
      });
    booking.version += 1;
    booking.updatedAt = new Date().toISOString();
  }
  if (command === "cancel")
    cancelDemoBooking(draft, booking, { settle: false, late: false });
}
import "../../styles/booking.css";
