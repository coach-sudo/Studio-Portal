import { useState } from "react";
import { ContextPhoto } from "../../components/ContextPhoto";
import { BookingIntro, CatalogBenefits } from "./BookingIntro";
import { useCatalogOptions } from "./CatalogOptions";
import { ClassSchedule } from "../../components/ClassSchedule";

import { publicIntroduction } from "../../domain/bookingPage";
import type { classDates } from "../../domain/publicClasses";
import type { ServiceOffering } from "../../domain/model";
import { CalendarDays, ArrowUpRight, User, Users } from "lucide-react";
import { Link } from "react-router-dom";
import { formatMoney } from "../../domain/finance";
import type { BookingService } from "../../domain/model";

import { locationLabel, type PublicStudio } from "./PublicBooking.shared";
import { serviceCatalogPriceLabel } from "./pricePresentation";

function CatalogPrice({ service }: { service: BookingService }) {
  const label = serviceCatalogPriceLabel(service);
  return (
    <strong>
      {label.startsWith("From ") ? (
        <>
          <small>From </small>
          {label.slice(5)}
        </>
      ) : (
        label
      )}
    </strong>
  );
}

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
  const [failedLogo, setFailedLogo] = useState<string>();
  const page = studio.bookingPage;
  const bio = publicIntroduction(studio);
  const photo = page.hideHeadshot ? undefined : (page.headshotUrl ?? bio.photo);
  const action = classes
    ? page.registerLabel || "Register"
    : studio.bookingDefaults.bookingButtonLabel || "View times";
  const rows: { service: BookingService; offering?: ServiceOffering }[] =
    classes ? dates : services.map((service) => ({ service }));
  const { visible, controls, filters, clear } = useCatalogOptions(
    rows,
    classes,
    studio.bookingDefaults.showPrices,
  );
  return (
    <>
      <div className="booking-masthead">
        <nav className="booking-paths" aria-label="Booking options">
          <Link to="/book" aria-current={!classes ? "page" : undefined}>
            <User />
            Private lessons
          </Link>
          <Link to="/classes" aria-current={classes ? "page" : undefined}>
            <Users />
            Group classes
          </Link>
        </nav>
        <BookingIntro studio={studio} classes={classes} />
        {page.showTrustRow && rows.length > 0 && (
          <CatalogBenefits classes={classes} />
        )}
      </div>
      <section className="service-catalog" aria-labelledby="services-title">
        <div className="catalog-heading">
          <div>
            <h2 id="services-title">
              {classes ? "Upcoming classes" : "Choose your session"}
            </h2>
            {classes && !!rows.length && (
              <p>Times are shown in your time zone.</p>
            )}
          </div>
          {rows.length > 0 && controls}
        </div>
        {rows.length > 0 && filters}
        {!!rows.length && !visible.length && (
          <p role="status" className="booking-empty">
            No matches for these filters.{" "}
            <button type="button" onClick={clear}>
              Clear all
            </button>
          </p>
        )}
        {unavailable && (
          <p role="status">That selection is no longer available.</p>
        )}
        {!rows.length && (
          <p className="booking-empty" role="status">
            <CalendarDays aria-hidden="true" className="empty-calendar" />
            {classes ? (
              <>
                No group classes are open for registration right now.{" "}
                <Link to="/book">
                  Explore private lessons{" "}
                  <ArrowUpRight size={17} aria-hidden="true" />
                </Link>
              </>
            ) : (
              <>
                No sessions are available to book right now.{" "}
                <Link to="/classes">
                  Explore group classes{" "}
                  <ArrowUpRight size={17} aria-hidden="true" />
                </Link>
              </>
            )}
          </p>
        )}
        <div className="service-list">
          {visible.map(({ service, offering }) => (
            <article
              key={offering?.id || service.id}
              className={`service-card ${service.category}`}
            >
              <div className="service-description">
                <h3>{offering?.title || service.name}</h3>
                {(offering?.description || service.description) && (
                  <p>{offering?.description || service.description}</p>
                )}
              </div>
              <div className="service-meta">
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
                ) : null}
                {offering && (
                  <span>
                    {offering.capacity - offering.enrolled}{" "}
                    {offering.capacity - offering.enrolled === 1
                      ? "spot"
                      : "spots"}{" "}
                    left
                  </span>
                )}
                <span>
                  {offering?.days && offering.days.length > 1
                    ? offering.days.length + " days · one registration"
                    : service.durationMinutes + " min"}
                </span>
                <span>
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
                  <CatalogPrice service={service} />
                )}
                <Link
                  aria-label={[
                    action,
                    offering?.title || service.name,
                    offering &&
                      new Date(offering.startsAt).toLocaleString(undefined, {
                        dateStyle: "medium",
                        timeStyle: "short",
                      }),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                  to={
                    `/book/${service.slug}` +
                    (offering
                      ? "?offering=" + encodeURIComponent(offering.id)
                      : "")
                  }
                >
                  {action}
                </Link>
              </div>
            </article>
          ))}
        </div>
      </section>
      {page.showCoachIntro !== false && (photo || bio.bio.trim()) && (
        <section className="booking-introduction" aria-label="Meet your coach">
          {photo && (
            <ContextPhoto
              src={photo}
              alt=""
              width="120"
              height="150"
              loading="lazy"
            />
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
          {studio.branding.logoUrl && studio.branding.logoUrl !== failedLogo ? (
            <img
              key={studio.branding.logoUrl}
              onError={() => setFailedLogo(studio.branding.logoUrl)}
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
