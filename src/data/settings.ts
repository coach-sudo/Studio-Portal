import type { StudioSettings } from "../domain/model";

export function mergeStudioSettings(
  defaults: StudioSettings,
  value?: Partial<StudioSettings>,
): StudioSettings {
  const current = value || {};
  return {
    ...defaults,
    ...current,
    lessonRatesMinor: {
      ...defaults.lessonRatesMinor,
      ...current.lessonRatesMinor,
    },
    bookingDefaults: {
      ...defaults.bookingDefaults,
      ...current.bookingDefaults,
    },
    meetingFormats: { ...defaults.meetingFormats, ...current.meetingFormats },
    branding: { ...defaults.branding, ...current.branding },
    bookingCopy: { ...defaults.bookingCopy, ...current.bookingCopy },
    bookingPage: { ...defaults.bookingPage, ...current.bookingPage },
    actorPageCta: { ...defaults.actorPageCta, ...current.actorPageCta },
    referralProgram: {
      ...defaults.referralProgram,
      ...current.referralProgram,
    },
    emailAutomations: {
      ...defaults.emailAutomations,
      ...current.emailAutomations,
    },
    dailyPopup: { ...defaults.dailyPopup, ...current.dailyPopup },
    campaignTemplates: Array.isArray(current.campaignTemplates)
      ? current.campaignTemplates
      : defaults.campaignTemplates,
    portalDefaults: { ...defaults.portalDefaults, ...current.portalDefaults },
  };
}

/** Keep demo contact details out of live studios that have not set their identity. */
export function studioDefaults(template: StudioSettings): StudioSettings {
  const defaults = structuredClone(template);
  return {
    ...defaults,
    coachName: "",
    coachTitle: "",
    contactEmail: "",
    contactPhone: "",
    coachEmails: [],
    studioTagline: "",
    bookingCopy: { eyebrow: "", headline: "Book a lesson", intro: "" },
    bookingPage: {
      ...defaults.bookingPage,
      footerWebsiteUrl: "",
      footerWebsiteLabel: "Studio website",
    },
  };
}
