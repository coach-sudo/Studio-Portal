import { ClassHeaderPhoto } from "./ClassHeaderPhoto";
import { classHeadline, classIntro } from "../../domain/bookingPage";
import type { PublicStudio } from "./PublicBooking.shared";
import "./bookingIntro.css";

export function CatalogBenefits({ classes }: { classes: boolean }) {
  return (
    <p className="catalog-benefits">
      {classes
        ? "Group learning · Secure registration"
        : "Live availability · Secure booking"}
    </p>
  );
}

export function BookingIntro({
  studio,
  classes,
  preview = false,
}: {
  studio: Pick<PublicStudio, "bookingPage" | "bookingCopy" | "coachName">;
  classes: boolean;
  preview?: boolean;
}) {
  const page = studio.bookingPage;
  const intro = classes
    ? (page.classIntro ?? classIntro)
    : studio.bookingCopy.intro;
  const Heading = preview ? "strong" : "h1";
  return (
    <div
      className={
        "catalog-intro" +
        (classes && page.classHeaderOverlay ? " overlay-title" : "")
      }
    >
      {classes && <ClassHeaderPhoto page={page} />}
      <div className="intro-copy">
        {studio.bookingCopy.eyebrow && (
          <small>{studio.bookingCopy.eyebrow}</small>
        )}
        <Heading>
          {classes
            ? page.classHeadline || classHeadline
            : studio.bookingCopy.headline}
        </Heading>
        {intro && <p>{intro}</p>}
        {page.showCoachName && studio.coachName && (
          <p className="booking-coach">Coaching with {studio.coachName}</p>
        )}
      </div>
    </div>
  );
}
