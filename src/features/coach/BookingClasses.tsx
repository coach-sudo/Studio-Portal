import { ClassSchedule } from "../../components/ClassSchedule";
import { classDates } from "../../domain/publicClasses";
import { Plus } from "lucide-react";
import { remainingCapacity } from "../../domain/booking";
import type { ServiceOffering, StudioSnapshot } from "../../domain/model";
import { formatStudioDateTime } from "../../domain/presentation";

import { CoachPanel } from "./BookingPanel";

export function Classes({
  data,
  onCreate,
  onOpen,
  onRoster,
  onDelete,
}: {
  data: StudioSnapshot;
  onCreate: () => void;
  onOpen: (item: ServiceOffering) => void;
  onRoster: (item: ServiceOffering) => void;
  onDelete: (item: ServiceOffering) => void;
}) {
  const hasClasses = data.bookingServices.some((s) => s.category === "group_class");
  const open = classDates(
    data.bookingServices,
    data.serviceOfferings,
    data.lessons,
  );
  return (
    <CoachPanel
      title="Group classes"
      aside={
        <button className="small-primary" onClick={onCreate} disabled={!hasClasses}>
          <Plus />
          Schedule group class
        </button>
      }
    >
      {!hasClasses && <p>Create a group class in Services before scheduling dates.</p>}
      <div className="offering-grid">
        {data.serviceOfferings
          .filter(
            (offering) =>
              data.bookingServices.find(
                (service) => service.id === offering.serviceId,
              )?.category === "group_class",
          )
          .map((offering) => {
            const service = data.bookingServices.find(
              (item) => item.id === offering.serviceId,
            );
            const remaining = remainingCapacity(
              offering.capacity,
              offering.enrolled,
            );
            const meetings = data.lessons
              .filter((lesson) => offering.lessonIds.includes(lesson.id))
              .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
            return (
              <article key={offering.id}>
                <div>
                  <h3>{service?.name || offering.title}</h3>
                  {service?.name && service.name !== offering.title && (
                    <p>{offering.title}</p>
                  )}
                  <p>
                    {meetings.length ? (
                      <ClassSchedule days={meetings} zone={data.settings.timezone} />
                    ) : (
                      formatStudioDateTime(offering.startsAt, data.settings.timezone)
                    )}
                  </p>
                  <p>
                    {service?.defaultLocation === "google_meet"
                      ? "Google Meet"
                      : "Studio"}
                  </p>
                  <div className="capacity-bar">
                    <i
                      style={{
                        width: `${(offering.enrolled / offering.capacity) * 100}%`,
                      }}
                    />
                    <span>
                      {offering.enrolled} enrolled · {remaining} spots left
                    </span>
                  </div>
                </div>
                <div className="offering-actions">
                  <button className="primary" onClick={() => onOpen(offering)}>
                    Open class
                  </button>
                  <button onClick={() => onRoster(offering)}>Roster</button>
                  <button
                    className="danger-button"
                    onClick={() => onDelete(offering)}
                  >
                    Delete offering
                  </button>
                  {open.some((date) => date.offering.id === offering.id) &&
                    service?.slug && (
                      <a
                        className="button-link"
                        href={`/book/${service.slug}?offering=${encodeURIComponent(offering.id)}`}
                        target="_blank"
                        rel="noreferrer"
                      >
                        Direct link
                      </a>
                    )}
                </div>
              </article>
            );
          })}
      </div>
    </CoachPanel>
  );
}
