import type { StudioDomain } from "../../data/repository";
import { queryLayerV2Enabled } from "../../hooks/useStudio";
import type { Tab } from "./BookingCenter.shared";

export function coachSectionDomains(
  section: string,
  v2 = queryLayerV2Enabled,
): readonly StudioDomain[] {
  switch (section) {
    case "students":
      return v2
        ? ["identity"]
        : ["identity", "students", "lessons", "work", "households"];
    case "materials":
      return ["identity", "students", "lessons"];
    case "notes":
      return v2
        ? ["identity", "students", "lessons"]
        : ["identity", "students", "work"];
    case "lessons":
      return [
        "identity",
        "students",
        "lessons",
        "booking",
        "work",
        "finance",
        "messaging",
      ];
    case "finance":
      return ["identity", "students", "finance", "booking", "lessons"];
    case "actor-pages":
      return ["identity", "students", "actorProfiles", "work"];
    case "settings":
      return ["identity", "students", "lessons", "work", "messaging"];
    default:
      return [
        "identity",
        "students",
        "lessons",
        "booking",
        "work",
        "administration",
        "actorProfiles",
        "finance",
        "messaging",
      ];
  }
}

export function bookingCenterDomains(
  tab: Tab,
  boundedList = false,
): readonly StudioDomain[] {
  if (tab === "calendar" && boundedList) return ["identity", "students"];
  const shared: readonly StudioDomain[] = [
    "identity",
    "students",
    "booking",
    "lessons",
  ];
  return tab === "calendar"
    ? [...shared, "work", "finance", "messaging"]
    : shared;
}

export function studentWorkspaceDomains(
  pathname: string,
  boundedList = true,
): readonly StudioDomain[] {
  const section = pathname.split("/").filter(Boolean).slice(3);
  const shared: readonly StudioDomain[] = ["identity", "students"];
  if (!boundedList)
    return [
      ...shared,
      "lessons",
      "work",
      "finance",
      "households",
      "messaging",
      "booking",
      "actorProfiles",
    ];
  if (section[0] === "lessons" && section.length > 1)
    return [...shared, "lessons", "work", "finance", "messaging"];
  switch (section[0]) {
    case "actor-page":
      return [...shared, "actorProfiles", "work", "lessons"];
    case "work":
    case "notes":
    case "materials":
      return [...shared, "work", "lessons"];
    case "account":
      return [...shared, "households", "booking", "messaging", "finance"];
    case "household":
    case "contacts":
      return [...shared, "households", "booking", "messaging"];
    case "payments":
      return [
        ...shared,
        "lessons",
        "finance",
        "booking",
        "households",
        "messaging",
      ];
    default:
      return shared;
  }
}
