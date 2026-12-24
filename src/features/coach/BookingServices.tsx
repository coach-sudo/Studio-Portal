import { Link } from "react-router-dom";
import { Edit3, Plus } from "lucide-react";
import { Status } from "../../components/Primitives";
import { formatMoney } from "../../domain/finance";
import type { BookingService, StudioSnapshot } from "../../domain/model";

import { CoachPanel } from "./BookingPanel";

export function Services({
  data,
  onAdd,
  onEdit,
}: {
  data: StudioSnapshot;
  onAdd: () => void;
  onEdit: (item: BookingService) => void;
}) {
  return (
    <CoachPanel
      title="Booking services"
      aside={
        <button className="small-primary" onClick={onAdd}>
          <Plus />
          Add service
        </button>
      }
    >
      <div className="service-admin-grid">
        {data.bookingServices.map((service) => (
          <article key={service.id}>
            <header>
              <span>{service.category.replaceAll("_", " ")}</span>
              <Status tone={service.published ? "good" : "neutral"}>
                {service.published ? "published" : "draft"}
              </Status>
            </header>
            <h3>{service.name}</h3>
            <p>
              {service.category === "group_class"
                ? "Scheduled by day"
                : service.durationMinutes + " min"}{" "}
              · {formatMoney(service.priceMinor, service.currency)} ·{" "}
              {service.locationOptions
                .map((item) => (item === "google_meet" ? "Meet" : "Studio"))
                .join(" / ")}
            </p>
            <p>
              {service.minimumNoticeHours}h notice · {service.bufferAfterMinutes}m buffer ·{" "}
              {service.paymentPolicies.length} payment{" "}
              {service.paymentPolicies.length === 1 ? "option" : "options"}
            </p>
            <footer>
              {service.category === "group_class" && (
                <Link className="button-link" to="/coach/bookings?view=classes">
                  Class dates
                </Link>
              )}
              {service.published && service.category !== "course" && (
                <a
                  className="button-link"
                  href={
                    service.category === "group_class"
                      ? "/classes"
                      : `/book/${service.slug}`
                  }
                  target="_blank"
                  rel="noreferrer"
                >
                  Direct link
                </a>
              )}
              <button onClick={() => onEdit(service)}>
                <Edit3 />
                Edit
              </button>
            </footer>
          </article>
        ))}
      </div>
    </CoachPanel>
  );
}
