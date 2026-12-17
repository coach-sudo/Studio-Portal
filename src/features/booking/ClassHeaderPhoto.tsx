import { headerStyle } from "../../domain/bookingPage";
import { useState } from "react";
import type { PublicStudio } from "./PublicBooking.shared";

export function ClassHeaderPhoto({
  page,
}: {
  page: PublicStudio["bookingPage"];
}) {
  const [failed, setFailed] = useState<string>();
  const url = page.classHeaderUrl;
  if (!url || url === failed) return null;
  return (
    <img
      className="class-header-photo"
      src={url}
      alt={page.classHeaderAlt || ""}
      style={headerStyle(page)}
      onError={() => setFailed(url)}
    />
  );
}
