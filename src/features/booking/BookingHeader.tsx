import { ContextPhoto } from "../../components/ContextPhoto";
import { ArrowLeft, User } from "lucide-react";
import { Link } from "react-router-dom";

import {
  type AuthenticatedBooker,
  type PublicStudio,
} from "./PublicBooking.shared";

export function BookingHeader({
  back,
  backTo = "/book",
  studio,
  booker,
  loading = false,
}: {
  back: boolean;
  backTo?: string;
  studio: PublicStudio;
  booker?: AuthenticatedBooker;
  loading?: boolean;
}) {
  return (
    <header className="booking-topbar">
      <Link
        to={backTo}
        aria-label={back ? "Back to services" : `${studio.name} home`}
      >
        {back ? (
          <ArrowLeft />
        ) : loading ? (
          <span className="wordmark" aria-hidden="true">
            Booking
          </span>
        ) : studio.branding.logoUrl ? (
          <>
            {" "}
            <ContextPhoto
              src={studio.branding.logoUrl}
              alt=""
              className="booking-logo"
            />
            <strong>{studio.name}</strong>
          </>
        ) : (
          <span className="wordmark">{studio.name}</span>
        )}
      </Link>
      <span>
        {studio.coachName
          ? `Book with ${studio.coachName.split(" ")[0]}`
          : "Book a lesson"}
      </span>
      {booker ? (
        <Link to="/portal">Booking as {booker.name}</Link>
      ) : (
        <Link
          aria-label="Student or guardian sign in"
          to={
            "/login?returnTo=" +
            encodeURIComponent(
              back ? window.location.pathname + window.location.search : backTo,
            )
          }
        >
          <User aria-hidden="true" size={20} />
          Sign in
        </Link>
      )}
    </header>
  );
}
