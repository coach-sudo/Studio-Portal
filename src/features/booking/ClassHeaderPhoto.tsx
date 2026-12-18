import { safeResourceUrl } from "../../domain/resourceViewer";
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
  const link = safeResourceUrl(page.classHeaderLink);
  const image = (
    <img
      className="class-header-photo"
      src={url}
      alt={page.classHeaderAlt || ""}
      style={headerStyle(page)}
      onError={() => setFailed(url)}
    />
  );
  if (!link) return image;
  return (
    <a
      className="class-header-link"
      href={link}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={
        (page.classHeaderAlt?.trim() || "Group classes") +
        " — open " +
        new URL(link).hostname +
        " in a new tab"
      }
    >
      {image}
    </a>
  );
}
