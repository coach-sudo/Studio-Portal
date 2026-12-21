const service = {
  id: "solo",
  slug: "studio",
  name: "Studio practice",
  category: "private",
  location_options: ["google_meet"],
  default_location: "google_meet",
  booking_horizon_days: 120,
  duration_minutes: 45,
  price_minor: 6500,
  deposit_minor: 0,
  currency: "USD",
  policy: {
    cancellationWindowHours: 24,
    rescheduleLimit: 1,
    settlement: "credit",
  },
  description: "Individual session.",
  payment_policies: ["pay_later"],
  recurrence_options: ["none"],
};
const start = Date.now() + 7 * 86400000;
export const slot = {
  startsAt: new Date(start).toISOString(),
  endsAt: new Date(start + 2700000).toISOString(),
};
export const catalog = {
  studio: {
    name: "Sunrise Music",
    bookingDefaults: { allowPayLater: true, requirePhone: false },
    bookingPage: {},
    branding: {},
    timezone: "America/New_York",
  },
  services: [
    service,
    {
      ...service,
      id: "ensemble",
      slug: "choir",
      category: "group_class",
      name: "Choir",
    },
  ],
  offerings: [
    {
      id: "rehearsal",
      service_id: "ensemble",
      title: "Open rehearsal",
      starts_at: slot.startsAt,
      ends_at: slot.endsAt,
      capacity: 6,
      enrolled: 1,
      scheduled_format: "google_meet",
      enrollment_closes_at: new Date(start - 86400000).toISOString(),
    },
  ],
};
