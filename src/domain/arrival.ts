export const locationFields = {
  custom: "Public location",
  message: "Booking message",
  venue: "Studio or venue",
  street: "Street address",
  line: "Additional address line",
  unit: "Apartment, suite or floor",
  city: "City or borough",
  region: "State, province or region",
  postal: "ZIP or postal code",
  country: "Country",
  entry: "Entry and arrival instructions",
  transit: "Transportation",
  parking: "Parking",
  access: "Accessibility",
};
export type LocationField = keyof typeof locationFields;
export type Arrival = Record<LocationField, string>;
export const requiredFields: LocationField[] = [
  "street",
  "city",
  "country",
  "entry",
  "message",
];
export const multiline: LocationField[] = [
  "message",
  "entry",
  "transit",
  "parking",
  "access",
];
export const initialArrival = {
  ...Object.fromEntries(Object.keys(locationFields).map((k) => [k, ""])),
  message:
    "In-person sessions are held at my private studio. The exact address and entry instructions will be sent once payment is confirmed.",
} as Arrival;
export function address(d: Arrival) {
  return [
    d.street,
    d.line,
    d.unit,
    [d.city, d.region, d.postal].filter(Boolean).join(", "),
    d.country,
  ]
    .filter(Boolean)
    .join("\n");
}
export function directions(d: Arrival) {
  return (
    "https://www.google.com/maps/dir/?api=1&destination=" +
    encodeURIComponent(address(d))
  );
}
export function instructions(d: Arrival) {
  return [
    d.entry,
    ...(["transit", "parking", "access"] as const).map(
      (k) => d[k] && locationFields[k] + "\n" + d[k],
    ),
  ]
    .filter(Boolean)
    .join("\n\n");
}
export type ArrivalView = {
  label?: string;
  message?: string;
  available?: boolean;
  coach?: boolean;
  canApply?: boolean;
  missing?: boolean;
  override?: boolean;
  pending?: boolean;
  details?: Arrival;
  contact?: string;
  start?: string;
  topic?: string;
  delivery?: string;
};
export type ArrivalConfig = {
  details: Arrival | null;
  enabled: boolean;
  revision: string | null;
  affected: { id: string; topic: string; start: string }[];
};
