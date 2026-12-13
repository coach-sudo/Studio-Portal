import { canUseLearnerReferrals } from "../domain/referralAccess";
import {
  BookOpen,
  CalendarDays,
  CircleDollarSign,
  Gift,
  FolderOpen,
  Home,
  Settings,
  MessageSquare,
  Users,
} from "lucide-react";
import type { NavigationItem } from "./navigation";

const studentNavigation: NavigationItem[] = [
  { to: "", label: "Home", icon: Home },
  { to: "work", label: "My Work", icon: BookOpen },
  { to: "bookings", label: "Schedule", icon: CalendarDays },
  { to: "inbox", label: "Messages", icon: MessageSquare },
  { to: "payments", label: "Payments", icon: CircleDollarSign },
  { to: "materials", label: "Materials", icon: FolderOpen },
  { to: "referrals", label: "Referrals", icon: Gift },
  { to: "actor-page", label: "Actor Page", icon: Users },
  { to: "settings", label: "Settings", icon: Settings },
];

type PortalPermissions = {
  canViewSchedule?: boolean;
  canViewWork?: boolean;
  canViewFinance?: boolean;
  canManageProfile?: boolean;
};

export function canOpenReferrals(
  role: "student" | "guardian",
  permissions?: PortalPermissions,
) {
  return role === "student" || canUseLearnerReferrals(permissions ?? {});
}

export function portalNavigation(
  role: "student" | "guardian",
  isMinor: boolean,
  permissions?: PortalPermissions,
) {
  return studentNavigation
    .map((item) =>
      role === "guardian" && item.to === ""
        ? { ...item, label: "Overview" }
        : item,
    )
    .map((item) =>
      role === "guardian" && item.to === "work"
        ? { ...item, label: "Student Work" }
        : item,
    )
    .filter((item) => {
      if (item.to === "referrals") return canOpenReferrals(role, permissions);
      if (item.to === "payments")
        return role === "guardian"
          ? permissions?.canViewFinance !== false
          : !isMinor;
      if (role !== "guardian") return true;
      if (item.to === "bookings") return permissions?.canViewSchedule !== false;
      if (item.to === "work" || item.to === "materials")
        return permissions?.canViewWork !== false;
      if (item.to === "actor-page")
        return permissions?.canManageProfile !== false;
      return true;
    });
}

// Carry only a permitted destination. Invoice, lesson, draft and checkout IDs
// belong to the previous learner and must never follow the switch.
export function learnerDestination(
  pathname: string,
  learner: {
    id: string;
    canViewSchedule?: boolean;
    canViewWork?: boolean;
    canViewFinance?: boolean;
  },
) {
  const section = pathname.split("/")[2];
  const target =
    section === "lessons" ? "bookings" : section === "notes" ? "work" : section;
  const allowed =
    target === "payments"
      ? learner.canViewFinance
      : target === "bookings"
        ? learner.canViewSchedule
        : target === "work" || target === "materials"
          ? learner.canViewWork
          : target === "settings" || target === "inbox";
  return (
    "/portal" +
    (allowed ? "/" + target : "") +
    "?student=" +
    encodeURIComponent(learner.id)
  );
}
