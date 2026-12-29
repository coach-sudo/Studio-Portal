import { usePublicView } from "../../hooks/usePublicView";
import { useImageColors } from "./useImageColors";
import { bookingColors, arrange, themeStyle } from "../../domain/bookingColors";
import "../../styles/bookingTheme.css";
import { classDates } from "../../domain/publicClasses";
import "../../styles/booking.css";
import "../../styles/public.css";
import { TriangleAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import type { BookingContinuation } from "../../domain/recurringOccurrences";
import { applyStudioBranding } from "../../lib/branding";
import { giftRequest } from "../gifts/giftApi";
import { isDemoMode, supabase } from "../../lib/supabase";
import { useStudioStore } from "../../state/StudioStore";

import { useBookingCodes } from "./useBookingCodes";
import { BookingFlow } from "./BookingFlow";
import { BookingHeader } from "./BookingHeader";
import { LiveServiceCatalog } from "./LiveServiceCatalog";
import { ManageBooking } from "./ManageBooking";
import {
  mapOffering,
  mapService,
  type AuthenticatedBooker,
  type PublicCatalog,
  type PublicStudio,
} from "./PublicBooking.shared";

export type PersonalGiftBooking = {
  packageId: string;
  serviceSlug: string;
  available: number;
  maskedEmail: string;
  learner?: string;
  forMinor: boolean;
  coach: {
    name: string;
    title: string;
    photo?: string;
    website?: string;
    email?: string;
  };
};

type BookingProps = { classes?: boolean; personalGift?: PersonalGiftBooking };

export function PublicBooking(props: BookingProps = {}) {
  const [params] = useSearchParams();
  const { token } = useParams();
  // Private lessons and class dates share one catalog. Other flows own their inputs.
  const scope = JSON.stringify([
    props.personalGift?.packageId ?? params.get("gift"),
    params.get("continueSeries"),
    params.get("student"),
    Boolean(token),
  ]);
  return <BookingPage key={scope} {...props} />;
}

function BookingPage({ personalGift, classes }: BookingProps) {
  const { slug: routeSlug, token } = useParams();
  const slug = personalGift?.serviceSlug || routeSlug;
  const [searchParams] = useSearchParams();
  const giftPackageId =
    personalGift?.packageId || searchParams.get("gift") || undefined;
  const sourceSeriesId = personalGift
    ? null
    : searchParams.get("continueSeries");
  const continuationStudentId = personalGift
    ? null
    : searchParams.get("student");
  const continuationStart = searchParams.get("start");
  const continuationCadence = searchParams.get("cadence");
  const continuation: BookingContinuation | undefined =
    sourceSeriesId &&
    continuationStudentId &&
    continuationStart &&
    Number.isFinite(Date.parse(continuationStart)) &&
    (continuationCadence === "weekly" || continuationCadence === "biweekly")
      ? {
          sourceSeriesId,
          studentId: continuationStudentId,
          startsAt: continuationStart,
          cadence: continuationCadence,
        }
      : undefined;
  const initialOfferingId =
    giftPackageId || sourceSeriesId
      ? undefined
      : searchParams.get("offering") || undefined;
  const codes = useBookingCodes(searchParams, !giftPackageId && !token);
  const store = useStudioStore();
  const [defaultBooking] = useState(store.snapshot.settings.bookingDefaults);
  const [services, setServices] = useState(
    isDemoMode
      ? store.snapshot.bookingServices.filter(
          (service) => service.published && service.category !== "course",
        )
      : [],
  );
  const [offerings, setOfferings] = useState(
    isDemoMode ? store.snapshot.serviceOfferings : [],
  );
  const [liveCatalog, setLiveCatalog] = useState(false);
  const [catalogLoading, setCatalogLoading] = useState(!isDemoMode);
  const [catalogError, setCatalogError] = useState("");
  const [booker, setBooker] = useState<AuthenticatedBooker>();
  const [studio, setStudio] = useState<PublicStudio>({
    name: isDemoMode ? store.snapshot.settings.studioName : "Coach’D",
    timezone: isDemoMode ? store.snapshot.settings.timezone : undefined,
    coachName: isDemoMode ? store.snapshot.settings.coachName : "",
    branding: store.snapshot.settings.branding,
    bookingCopy: store.snapshot.settings.bookingCopy,
    bookingPage: store.snapshot.settings.bookingPage,
    bookingDefaults: store.snapshot.settings.bookingDefaults,
    contactEmail: isDemoMode ? store.snapshot.settings.contactEmail : undefined,
  });
  useEffect(() => {
    let active = true;
    const load = async () => {
      setBooker(undefined);
      if (!supabase || personalGift) return;
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (!session) return;
      const students = supabase
        .from("students")
        .select(
          "id,full_name,preferred_name,email,is_minor,guardian_name,guardian_email",
        );
      if (continuationStudentId) {
        const access = await supabase.rpc("can_manage_student_lessons", {
          target_student: continuationStudentId,
        });
        if (access.error || !access.data) return;
      }
      const { data: owned } = await (
        continuationStudentId
          ? students.eq("id", continuationStudentId)
          : students.eq("user_id", session.user.id).limit(1)
      ).maybeSingle();
      let student = owned;
      if (!student && !continuationStudentId && !sourceSeriesId) {
        const { data: relations } = await supabase
          .from("student_relationships")
          .select("student_id")
          .eq("user_id", session.user.id)
          .limit(2);
        const relation = relations?.length === 1 ? relations[0] : undefined;
        if (relation?.student_id) {
          const permission = await supabase.rpc("can_manage_student_lessons", {
            target_student: relation.student_id,
          });
          if (permission.error || !permission.data) return;
          const { data: related } = await supabase
            .from("students")
            .select(
              "id,full_name,preferred_name,email,is_minor,guardian_name,guardian_email",
            )
            .eq("id", relation.student_id)
            .maybeSingle();
          student = related;
        }
      }
      if (active && student)
        setBooker({
          studentId: student.id,
          name: student.preferred_name || student.full_name,
          email:
            student.email || student.guardian_email || session.user.email || "",
          forMinor: Boolean(student.is_minor),
          guardianName: student.guardian_name || undefined,
          guardianEmail:
            student.guardian_email || session.user.email || undefined,
        });
    };
    void load();
    return () => {
      active = false;
    };
  }, [continuationStudentId, sourceSeriesId, personalGift]);
  useEffect(() => {
    let active = true;
    const controller = new AbortController(),
      timeout = window.setTimeout(() => controller.abort(), 12000);
    const sessionRequest =
      supabase && !personalGift
        ? supabase.auth.getSession()
        : Promise.resolve({ data: { session: null } });
    sessionRequest
      .then(({ data }) =>
        fetch(
          "/api/v2/public/booking/services" +
            (continuationStudentId && data.session
              ? "?student=" + encodeURIComponent(continuationStudentId)
              : ""),
          {
            signal: controller.signal,
            headers: data.session
              ? { Authorization: `Bearer ${data.session.access_token}` }
              : undefined,
          },
        ),
      )
      .then((response) => (response.ok ? response.json() : Promise.reject()))
      .then((payload: PublicCatalog) => {
        if (active) {
          if (
            !payload.studio?.name ||
            !payload.studio.branding ||
            !Array.isArray(payload.services) ||
            !Array.isArray(payload.offerings)
          )
            throw new Error("Incomplete booking catalog");
          const choices = payload.services.map(mapService);
          const dates = payload.offerings.map(mapOffering);
          if (
            choices.some(
              (item) =>
                !item.slug ||
                !item.name ||
                !Array.isArray(item.locationOptions) ||
                !Number.isFinite(item.priceMinor) ||
                !item.currency,
            ) ||
            dates.some(
              (item) =>
                !item.id ||
                !item.serviceId ||
                !Number.isFinite(Date.parse(item.startsAt)),
            )
          )
            throw new Error("Invalid booking catalog");
          setStudio({
            ...payload.studio,
            bookingCopy: {
              eyebrow: "",
              headline: "Book a lesson",
              intro: "",
              ...payload.studio.bookingCopy,
            },
            bookingPage: {
              footerWebsiteUrl: "",
              footerWebsiteLabel: "Studio website",
              showCoachName: false,
              showTrustRow: false,
              showPolicies: true,
              ...payload.studio.bookingPage,
            },
            bookingDefaults: {
              ...defaultBooking,
              ...payload.studio.bookingDefaults,
            },
          });
          setServices(choices);
          setOfferings(dates);
          setLiveCatalog(true);
          setCatalogError("");
        }
      })
      .catch(() => {
        if (active) {
          setLiveCatalog(false);
          setCatalogError(
            "Booking is temporarily unavailable. No request or payment was submitted.",
          );
        }
      })
      .finally(() => {
        window.clearTimeout(timeout);
        if (active) setCatalogLoading(false);
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [personalGift, continuationStudentId, defaultBooking]);
  useEffect(() => {
    applyStudioBranding(studio.branding);
  }, [studio.branding]);
  useEffect(() => {
    document.title = catalogLoading
      ? "Booking · Coach’D"
      : `${studio.name} — ${slug ? "Book a session" : "Booking"} · Coach’D`;
  }, [catalogLoading, slug, studio.name]);
  const page = studio.bookingPage;
  const { colors } = useImageColors(
    page.colorSource === "logo"
      ? studio.branding.logoUrl
      : page.colorSource === "banner"
        ? page.classHeaderUrl
        : undefined,
    page.colorSource === "banner" ? page.bannerColors : undefined,
  );
  const theme = themeStyle(
    arrange(bookingColors(page, studio.branding, colors), page.colorVariant),
  );
  const serviceForGift = giftPackageId
    ? services.find((service) => service.slug === slug)
    : undefined;
  const [giftBooking, setGiftBooking] = useState<{
    packageId: string;
    serviceId: string;
    booker?: AuthenticatedBooker;
    available?: number;
    error?: string;
  }>();
  useEffect(() => {
    if (!giftPackageId || !serviceForGift || personalGift) return;
    const serviceId = serviceForGift.id;
    const controller = new AbortController();
    void giftRequest<{
      id: string;
      name: string;
      email: string;
      isMinor: boolean;
      guardianName: string;
      guardianEmail: string;
      available: number;
    }>("booking", { packageId: giftPackageId, serviceId }, controller.signal)
      .then((recipient) => {
        setGiftBooking({
          packageId: giftPackageId,
          serviceId,
          available: recipient.available,
          booker: {
            studentId: recipient.id,
            name: recipient.name,
            email: recipient.email,
            forMinor: recipient.isMinor,
            guardianName: recipient.guardianName,
            guardianEmail: recipient.guardianEmail,
          },
        });
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted)
          setGiftBooking({
            packageId: giftPackageId,
            serviceId,
            error:
              reason instanceof Error
                ? reason.message
                : "The gift balance could not be loaded.",
          });
      });
    return () => controller.abort();
  }, [giftPackageId, serviceForGift, personalGift]);
  const activeGift =
    giftBooking?.packageId === giftPackageId &&
    giftBooking?.serviceId === serviceForGift?.id
      ? giftBooking
      : undefined;

  const requested = services.find((service) => service.slug === slug);
  usePublicView(
    token ||
      giftPackageId ||
      sourceSeriesId ||
      catalogLoading ||
      (!liveCatalog && !isDemoMode)
      ? undefined
      : requested
        ? "/book/" + requested.slug
        : classes
          ? "/classes"
          : "/book",
  );
  if (token)
    return (
      <>
        {token.startsWith("demo-") && (
          <div className="demo-banner">
            <TriangleAlert />
            Interactive demo: this management link and its changes reset on
            refresh.
          </div>
        )}
        <ManageBooking token={token} services={services} studio={studio} />
      </>
    );
  const dates = classDates(
    services,
    offerings,
    liveCatalog ? undefined : store.snapshot.lessons,
  );
  const registration = dates.find(
    ({ offering, service }) =>
      offering.id === initialOfferingId && service.slug === slug,
  );
  const groupPage = Boolean(
    classes || requested?.category === "group_class" || initialOfferingId,
  );
  const selected = groupPage ? registration?.service : requested;
  const relatedDates = dates.filter(
    (date) => date.service.id === requested?.id,
  );
  const catalogDates =
    !initialOfferingId && relatedDates.length ? relatedDates : dates;
  return (
    <main className="booking-public" data-booking-theme="" style={theme}>
      {personalGift ? (
        <header className="gift-booking-coach">
          {personalGift.coach.photo && (
            <img
              src={personalGift.coach.photo}
              alt={`${personalGift.coach.name} headshot`}
              width={56}
              height={64}
            />
          )}
          <div>
            <strong>{personalGift.coach.name}</strong>
            <span>{personalGift.coach.title}</span>
            {personalGift.coach.website && (
              <a
                href={personalGift.coach.website}
                target="_blank"
                rel="noreferrer"
              >
                Meet your acting coach
              </a>
            )}
          </div>
        </header>
      ) : (
        <BookingHeader
          backTo={groupPage ? "/classes" : "/book"}
          back={Boolean(selected)}
          studio={studio}
          booker={booker}
          loading={catalogLoading}
        />
      )}
      {!liveCatalog && isDemoMode && (
        <div className="demo-banner">
          <TriangleAlert />
          Interactive demo mode: changes work for this session, but payments,
          email, and calendar delivery require production integrations.
        </div>
      )}
      {catalogError && !isDemoMode && (
        <div className="catalog-error" role="alert">
          <strong>Booking could not load.</strong>
          <p>{catalogError}</p>
          <button
            className="booking-primary"
            onClick={() => window.location.reload()}
          >
            Try again
          </button>
        </div>
      )}
      {catalogLoading && !token && (
        <section className="booking-loading" aria-busy="true">
          <p role="status">
            {groupPage ? "Loading classes…" : "Loading lessons…"}
          </p>
          <div aria-hidden="true">
            <i />
            <i />
          </div>
        </section>
      )}
      {!catalogLoading &&
      giftPackageId &&
      (!selected ||
        (personalGift
          ? !personalGift.available
          : !activeGift?.booker || !activeGift.available)) ? (
        <section className="catalog-error" aria-live="polite">
          <h1>Book a gifted lesson</h1>
          {activeGift?.error ? (
            <>
              <p>{activeGift.error}</p>
              <Link
                className="button-link"
                to={`/login?returnTo=${encodeURIComponent(window.location.pathname + window.location.search)}`}
              >
                Sign in
              </Link>
            </>
          ) : !selected ? (
            <p>This gift’s service is unavailable. Contact your coach.</p>
          ) : activeGift || personalGift ? (
            <p>All credits in this gift are currently reserved or used.</p>
          ) : (
            <p>Checking your gifted credits…</p>
          )}
        </section>
      ) : !catalogLoading &&
        sourceSeriesId &&
        (!selected ||
          !continuation ||
          booker?.studentId !== continuation.studentId) ? (
        <section className="catalog-error">
          <h1>Open your lesson schedule</h1>
          <p>Sign in with scheduling access to continue this series.</p>
          <Link
            className="button-link"
            to={`/portal/bookings?student=${encodeURIComponent(continuationStudentId ?? "")}`}
          >
            Back to schedule
          </Link>
        </section>
      ) : !catalogLoading && selected ? (
        <BookingFlow
          key={
            giftPackageId ??
            continuation?.sourceSeriesId ??
            selected.id +
              ":" +
              (initialOfferingId ?? "") +
              ":" +
              (booker?.studentId ?? "guest")
          }
          service={
            giftPackageId
              ? {
                  ...selected,
                  defaultLocation: "google_meet",
                  locationOptions: ["google_meet"],
                  recurrenceOptions: ["none"],
                  paymentPolicies: ["credits"],
                }
              : selected
          }
          offerings={registration ? [registration.offering] : offerings}
          initialOfferingId={giftPackageId ? undefined : initialOfferingId}
          live={liveCatalog}
          studio={studio}
          booker={giftPackageId ? activeGift?.booker : booker}
          gift={
            personalGift ??
            (giftPackageId && activeGift?.available
              ? { packageId: giftPackageId, available: activeGift.available }
              : undefined)
          }
          personalGift={personalGift}
          continuation={giftPackageId ? undefined : continuation}
          codes={codes}
        />
      ) : !catalogLoading && (isDemoMode || !catalogError) ? (
        <LiveServiceCatalog
          key={groupPage ? "classes" : "private"}
          services={services.filter(
            (service) => service.category === "private",
          )}
          studio={studio}
          classes={groupPage}
          dates={catalogDates}
          unavailable={Boolean(
            initialOfferingId || (slug && !relatedDates.length),
          )}
        />
      ) : null}
    </main>
  );
}
