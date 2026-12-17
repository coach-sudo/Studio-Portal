import { ClassSchedule } from "../../components/ClassSchedule";
import { ClassHeaderPhoto } from "./ClassHeaderPhoto";
import {
  classHeadline,
  classIntro,
  publicIntroduction,
} from "../../domain/bookingPage";
import type { classDates } from "../../domain/publicClasses";
import type { ServiceOffering } from "../../domain/model";
import {
  CalendarDays,
  ChevronRight,
  Clock3,
  MapPin,
  ShieldCheck,
  Video,
} from "lucide-react";
import { Link } from "react-router-dom";
import { formatMoney } from "../../domain/finance";
import type { BookingService } from "../../domain/model";

import { locationLabel, type PublicStudio } from "./PublicBooking.shared";
import { serviceCatalogPriceLabel } from "./pricePresentation";

export function LiveServiceCatalog({
  classes,
  dates,
  unavailable,
  services,
  studio,
}: {
  classes: boolean;
  dates: ReturnType<typeof classDates>;
  unavailable: boolean;
  services: BookingService[];
  studio: PublicStudio;
}) {
  const page = studio.bookingPage;
  const intro = classes
    ? (page.classIntro ?? classIntro)
    : studio.bookingCopy.intro;
  const bio = publicIntroduction(studio);
  const photo = page.hideHeadshot ? undefined : (page.headshotUrl ?? bio.photo);
  const rows: { service: BookingService; offering?: ServiceOffering }[] =
    classes ? dates : services.map((service) => ({ service }));
  return (
    <>
      <nav className="booking-paths" aria-label="Booking options">
        <Link to="/book" aria-current={!classes ? "page" : undefined}>
          Private lessons
        </Link>
        <Link to="/classes" aria-current={classes ? "page" : undefined}>
          Group classes
        </Link>
      </nav>
      <section
        className={
          classes
            ? "booking-hero booking-catalog-intro group-intro"
            : "booking-hero booking-catalog-intro"
        }
      >
        {classes && <ClassHeaderPhoto page={page} />}
        <div className="booking-hero-copy">
          {studio.bookingCopy.eyebrow && (
            <span className="eyebrow">{studio.bookingCopy.eyebrow}</span>
          )}
          <h1>
            {classes
              ? page.classHeadline || classHeadline
              : studio.bookingCopy.headline}
          </h1>
          {intro && <p>{intro}</p>}
          {studio.bookingPage.showCoachName && studio.coachName && (
            <p className="booking-coach">Coaching with {studio.coachName}</p>
          )}
          {studio.bookingPage.showTrustRow && !classes && (
            <div className="trust-row">
              <span>
                <ShieldCheck />
                Secure checkout
              </span>
              <span>
                <CalendarDays />
                Live availability
              </span>
              <span>
                <Video />
                Meet or studio
              </span>
            </div>
          )}
        </div>
      </section>
      <section className="service-catalog" aria-labelledby="services-title">
        <div className="catalog-heading">
          <div>
            <h2 id="services-title">
              {classes ? "Upcoming classes" : "Choose your session"}
            </h2>
          </div>
          <p>
            {classes
              ? "Times are shown in your time zone."
              : "All times are shown in your timezone. You’ll review the full policy before confirming."}
          </p>
        </div>
        {unavailable && (
          <p role="status">That selection is no longer available.</p>
        )}
        {!rows.length && (
          <p role="status">
            {classes ? (
              <>
                No group classes are open for registration right now.{" "}
                <Link to="/book">Explore private lessons</Link>
              </>
            ) : (
              <>
                No sessions are available to book right now.{" "}
                <Link to="/classes">Explore group classes</Link>
              </>
            )}
          </p>
        )}
        <div className="service-list">
          {rows.map(({ service, offering }) => (
            <article
              key={offering?.id || service.id}
              className={`service-card ${service.category}`}
            >
              <div className="service-description">
                {offering?.days?.length ? (
                  <ClassSchedule days={offering.days} />
                ) : offering ? (
                  <time className="class-date" dateTime={offering.startsAt}>
                    {new Date(offering.startsAt).toLocaleString(undefined, {
                      weekday: "long",
                      month: "long",
                      day: "numeric",
                      year: "numeric",
                      hour: "numeric",
                      minute: "2-digit",
                      timeZoneName: "short",
                    })}
                  </time>
                ) : (
                  <small>Private lesson</small>
                )}
                <h3>{offering?.title || service.name}</h3>
                <p>{offering?.description || service.description}</p>
              </div>
              <div className="service-meta">
                {offering && (
                  <span>
                    <CalendarDays />
                    {offering.capacity - offering.enrolled}{" "}
                    {offering.capacity - offering.enrolled === 1
                      ? "spot"
                      : "spots"}{" "}
                    left
                  </span>
                )}
                <span>
                  <Clock3 />
                  {offering?.days && offering.days.length > 1
                    ? offering.days.length + " days · one registration"
                    : service.durationMinutes + " min"}
                </span>
                <span>
                  <MapPin />
                  {service.locationOptions
                    .map(
                      (item) =>
                        `${locationLabel(item)}${!offering && studio.bookingDefaults.showPrices && Number(service.locationPriceAdjustments[item] || 0) > 0 ? ` +${formatMoney(Number(service.locationPriceAdjustments[item]), service.currency)}` : ""}`,
                    )
                    .join(" · ")}
                </span>
              </div>
              <div className="service-next">
                {studio.bookingDefaults.showPrices && (
                  <strong>{serviceCatalogPriceLabel(service)}</strong>
                )}
                <Link
                  to={
                    `/book/${service.slug}` +
                    (offering
                      ? "?offering=" + encodeURIComponent(offering.id)
                      : "")
                  }
                >
                  {offering
                    ? page.registerLabel || "Register"
                    : studio.bookingDefaults.bookingButtonLabel ||
                      "View times"}{" "}
                  <ChevronRight />
                </Link>
              </div>
            </article>
          ))}
        </div>
      </section>
      {page.showCoachIntro !== false && (photo || bio.bio.trim()) && (
        <section className="booking-introduction" aria-label="Meet your coach">
          {photo && (
            <img src={photo} alt="" width="120" height="150" loading="lazy" />
          )}
          <div>
            <span className="eyebrow">Meet your coach</span>
            <h2>{studio.coachName || studio.name}</h2>
            {bio.bio && <p>{bio.bio}</p>}
          </div>
        </section>
      )}
      <footer className="booking-footer">
        <div>
          {studio.branding.logoUrl ? (
            <img
              src={studio.branding.logoUrl}
              alt={studio.name}
              className="booking-logo"
            />
          ) : (
            <div className="wordmark">{studio.name}</div>
          )}
          <p>{studio.contactEmail}</p>
        </div>
        {studio.bookingPage.footerWebsiteUrl && (
          <a
            href={studio.bookingPage.footerWebsiteUrl}
            target="_blank"
            rel="noreferrer"
          >
            {studio.bookingPage.footerWebsiteLabel}
          </a>
        )}
        <Link to="/terms">Terms and Conditions</Link>
      </footer>
    </>
  );
}
