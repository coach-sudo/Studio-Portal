import type { StudioSettings } from "./model";

export const classHeadline = "Group classes";
export const classIntro = "Choose a class below to reserve your spot.";

export function publicIntroduction(settings: Partial<StudioSettings>) {
  const page = settings.bookingPage;
  // Legacy public content is still unsaved. Retire only after the public bio
  // and an authorized replacement asset are persisted and verified together.
  const owner =
    settings.contactEmail?.trim().toLowerCase() === "coach@d-a-j.com";
  return {
    bio:
      page?.coachBio ??
      (owner
        ? "I’m a New York City actor, director and acting coach. I’ve spent over 20 years working in theater, film and commercials. In our sessions, we’ll use scene work, voice and movement to explore choices you can take into your next audition."
        : ""),
    photo: page?.hideHeadshot
      ? undefined
      : page?.headshotStoragePath
        ? page.headshotUrl
        : owner
          ? "https://custom-images.strikinglycdn.com/res/hrscywv4p/image/upload/c_limit,h_300,w_240/2053230/169109_739295.png"
          : undefined,
  };
}

export function headerStyle(page: StudioSettings["bookingPage"]) {
  return {
    objectFit: page.classHeaderFit ?? ("contain" as const),
    objectPosition:
      (page.classHeaderHorizontal ?? 50) +
      "% " +
      (page.classHeaderPosition ?? 50) +
      "%",
    backgroundColor: "transparent",
    aspectRatio: page.classHeaderFit === "cover" ? "2 / 1" : "auto",
    height: "auto",
  };
}
