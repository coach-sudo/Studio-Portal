import type { StudioSettings } from "../../../src/domain/model";

export type GiftCoachProfile = {
  name: string;
  title: string;
  bio?: string;
  photo?: string;
  website?: string;
  email?: string;
};

function publicUrl(value?: string) {
  try {
    const url = new URL(value || "");
    return url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash
      ? url.href
      : undefined;
  } catch {
    return undefined;
  }
}

const dariusIntro = {
  name: "Darius A. Journigan",
  title: "Actor · Director · Acting Coach",
  bio: "Darius grew up in Detroit and works in New York City. He has spent more than 20 years working in theater, film and commercials. His training includes the American Academy of Dramatic Arts, Marymount Manhattan College and Shakespeare & Company. He coaches actors at every experience level in scene work, auditions, voice and movement.",
  photo:
    "https://custom-images.strikinglycdn.com/res/hrscywv4p/image/upload/c_limit,h_300,w_240/2053230/169109_739295.png",
  website: "https://www.d-a-j.com/",
};

export function giftCoachProfile(
  settings: Partial<StudioSettings> | null,
  studioName: string,
): GiftCoachProfile {
  const email = settings?.contactEmail?.trim();
  const defaults =
    email?.toLowerCase() === "coach@d-a-j.com" ? dariusIntro : undefined;
  const intro = settings?.bookingPage?.giftCoachIntro;
  return {
    name: defaults?.name || settings?.coachName || studioName,
    title: settings?.coachTitle || defaults?.title || "Acting Coach",
    bio: intro?.bio?.trim() || defaults?.bio,
    photo: publicUrl(intro?.headshotUrl) || defaults?.photo,
    website:
      publicUrl(intro?.websiteUrl) ||
      defaults?.website ||
      publicUrl(settings?.bookingPage?.footerWebsiteUrl),
    email:
      email && /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email)
        ? email
        : undefined,
  };
}
