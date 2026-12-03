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
  services,
  studio,
}: {
  services: BookingService[];
  studio: PublicStudio;
}) {
  return (
    <>
      <section className="booking-hero booking-catalog-intro">
        {studio.bookingCopy.eyebrow && (
          <span className="eyebrow">{studio.bookingCopy.eyebrow}</span>
        )}
        <h1>{studio.bookingCopy.headline}</h1>
        {studio.bookingCopy.intro && <p>{studio.bookingCopy.intro}</p>}
        {studio.bookingPage.showCoachName && studio.coachName && (
          <p className="booking-coach">Coaching with {studio.coachName}</p>
        )}
        {studio.bookingPage.showTrustRow && (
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
      </section>
      <section className="service-catalog" aria-labelledby="services-title">
        <div className="catalog-heading">
          <div>
            <h2 id="services-title">Choose your session</h2>
          </div>
          <p>
            All times are shown in your timezone. You’ll review the full policy
            before confirming.
          </p>
        </div>
        {!services.length && (
          <p role="status">No sessions are available to book right now.</p>
        )}
        <div className="service-list">
          {services.map((service) => (
            <article
              key={service.id}
              className={`service-card ${service.category}`}
            >
              <div className="service-description">
                <small>{service.category.replaceAll("_", " ")}</small>
                <h3>{service.name}</h3>
                <p>{service.description}</p>
              </div>
              <div className="service-meta">
                <span>
                  <Clock3 />
                  {service.durationMinutes} min
                </span>
                <span>
                  <MapPin />
                  {service.locationOptions
                    .map(
                      (item) =>
                        `${locationLabel(item)}${Number(service.locationPriceAdjustments[item] || 0) > 0 ? ` +${formatMoney(Number(service.locationPriceAdjustments[item]), service.currency)}` : ""}`,
                    )
                    .join(" · ")}
                </span>
              </div>
              <div className="service-next">
                {studio.bookingDefaults.showPrices && (
                  <strong>{serviceCatalogPriceLabel(service)}</strong>
                )}
                <Link to={`/book/${service.slug}`}>
                  {studio.bookingDefaults.bookingButtonLabel || "View times"}{" "}
                  <ChevronRight />
                </Link>
              </div>
            </article>
          ))}
        </div>
      </section>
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
