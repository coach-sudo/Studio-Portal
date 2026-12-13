import { StudioDisplayCurrency } from "../finance/DisplayCurrencyContext";
import { z } from "zod";
import { workSectionSearch } from "../../hooks/useWorkView";
import {
  usePortalContexts,
  type PortalContext,
} from "../../data/portalContext";
import { isDemoMode, isSupabaseConfigured } from "../../lib/supabase";
import "../../styles/appearance.css";
import { Menu, PanelLeftClose, PanelLeftOpen, ShieldCheck } from "lucide-react";
import { lazy, Suspense, useEffect, useState, useRef } from "react";
import {
  Link,
  Navigate,
  NavLink,
  Route,
  Routes,
  useLocation,
  useNavigate,
  useSearchParams,
} from "react-router-dom";
import {
  canOpenReferrals,
  learnerDestination,
  portalNavigation,
} from "../../app/portalNavigation";
import { RecordRoute, RecordUnavailable } from "../../components/RecordRoute";
import { WorkspaceSearch } from "../../components/WorkspaceSearch";
import { WorkspaceToolbar } from "../../components/WorkspaceToolbar";
import { WorkspaceScrollRestoration } from "../../hooks/useWorkspaceLocation";
import { useStudioStore, scopeStudioSnapshot } from "../../state/StudioStore";
import { Dialog, PageSkeleton } from "../../components/Primitives";
import { ActivityCenter } from "../../components/ActivityCenter";
import { DailyPopup } from "../../components/DailyPopup";
import "../../components/IdentityActions.css";
import type { Role } from "../../domain/model";
import { useSidebarCollapse } from "../../hooks/useSidebarCollapse";
import { useStudioRoute } from "../../hooks/useStudio";
import { applyStudioBranding } from "../../lib/branding";
import { SessionAction } from "../../components/SessionAction";
import { portalDomains } from "./StudentPortal.shared";
import { GuardianHome, StudentHome } from "./StudentPortalHome";
import type { HouseholdLearner } from "./FamilyHub";

const PortalClassWorkspace = lazy(() =>
  import("../classes/ClassWorkspace").then((module) => ({
    default: module.PortalClassWorkspace,
  })),
);
const PortalInbox = lazy(() =>
  import("../messages/Inbox").then((module) => ({
    default: module.PortalInbox,
  })),
);
const StudentReferrals = lazy(() =>
  import("../referrals/Referrals").then((module) => ({
    default: module.StudentReferrals,
  })),
);
const ActorPage = lazy(() =>
  import("./StudentPortalActorPage").then((module) => ({
    default: module.ActorPage,
  })),
);
const LessonHub = lazy(() =>
  import("./StudentPortalLessonHub").then((module) => ({
    default: module.LessonHub,
  })),
);
const Materials = lazy(() =>
  import("./StudentPortalWorkContent").then((module) => ({
    default: module.Materials,
  })),
);
const Payments = lazy(() =>
  import("./StudentPortalPayments").then((module) => ({
    default: module.Payments,
  })),
);
const StudentBookings = lazy(() =>
  import("./StudentPortalSchedule").then((module) => ({
    default: module.StudentBookings,
  })),
);
const StudentSettings = lazy(() =>
  import("./StudentPortalSettings").then((module) => ({
    default: module.StudentSettings,
  })),
);
const Work = lazy(() =>
  import("./StudentPortalWork").then((module) => ({ default: module.Work })),
);

export function StudentPortal({
  role = "student",
}: {
  role?: Extract<Role, "student" | "guardian">;
}) {
  const location = useLocation();
  const store = useStudioStore(),
    [params] = useSearchParams(),
    navigate = useNavigate(),
    previous = useRef<string | undefined>(undefined),
    validated = useRef<string | undefined>(undefined),
    [contextPage, setContextPage] = useState(1);
  const demo = !isSupabaseConfigured && isDemoMode;
  const requested = params.get("student") || undefined;
  const navigationScope =
    location.pathname + ":" + (params.get("household") ?? "");
  const invalidRequest =
    !demo && !!requested && !z.uuid().safeParse(requested).success;
  const authorized = usePortalContexts(
    requested || previous.current,
    contextPage,
    !demo && !invalidRequest,
    navigationScope,
  );
  const demoIdentity = scopeStudioSnapshot(
      store.snapshot,
      role,
      role === "guardian" ? "student-sarah" : "student-maya",
    ),
    first = demoIdentity.students[0];
  const demoContexts =
    role === "guardian" && first?.guardianEmail
      ? store.snapshot.students.filter(
          (s) => s.id === first.id || s.guardianEmail === first.guardianEmail,
        )
      : demoIdentity.students;
  const available = demo
    ? demoContexts.map((learner) => {
        const contact = store.snapshot.linkedContacts.find(
          (entry) =>
            entry.studentId === learner.id &&
            entry.email.toLowerCase() === first?.guardianEmail?.toLowerCase(),
        );
        return {
          ...learner,
          canViewSchedule: contact?.canViewSchedule ?? true,
          canViewWork: contact?.canViewWork ?? true,
          canViewFinance: contact?.canViewFinance ?? Boolean(learner.isMinor),
        };
      })
    : authorized.data?.items || [];
  const selected = requested || previous.current || available[0]?.id;
  const access = demo ? undefined : authorized.data?.selected;
  const contexts =
    access && !available.some((s) => s.id === access.id)
      ? [access, ...available]
      : available;
  const permitted =
    !!selected &&
    (demo
      ? contexts.some((s) => s.id === selected)
      : requested
        ? access?.id === selected
        : contexts.some((s) => s.id === selected));
  const validationKey = `${authorized.identity}:${selected}:${navigationScope}`;
  useEffect(() => {
    if (selected && permitted && !authorized.isFetching) {
      validated.current = validationKey;
      previous.current = selected;
      if (!requested) {
        const next = new URLSearchParams(params);
        next.set("student", selected);
        if (role === "guardian" && contexts.length > 1)
          next.set("household", "all");
        // Resolving the initial learner must preserve the requested tab and return path.
        navigate(
          {
            pathname: location.pathname,
            search: next.toString(),
            hash: location.hash,
          },
          { replace: true, state: location.state },
        );
      }
    } else if (requested && authorized.isSuccess && !authorized.isFetching) {
      previous.current = undefined;
      validated.current = undefined;
    }
  }, [
    selected,
    permitted,
    requested,
    role,
    contexts.length,
    params,
    navigate,
    location.pathname,
    location.hash,
    location.state,
    authorized.isFetching,
    authorized.isSuccess,
    validationKey,
  ]);
  if (invalidRequest) return <RecordUnavailable fallback="/portal" />;
  if (!demo) {
    const checkingAccess =
      !authorized.identity ||
      authorized.isPending ||
      (authorized.isFetching &&
        (!permitted || validated.current !== validationKey));

    if (checkingAccess)
      return <PageSkeleton label="Checking student access…" />;
    if (authorized.isError)
      return (
        <main className="public-empty">
          <h1>Student access could not load</h1>
          <button type="button" onClick={() => void authorized.refetch()}>
            Try again
          </button>
        </main>
      );
    // Resolve and authorize the learner URL before starting workspace queries.
    if (!requested && permitted)
      return <PageSkeleton label="Checking student access…" />;
  }

  if (!selected || !permitted) {
    const remaining = contexts[0]?.id;
    return (
      <RecordUnavailable
        fallback={
          remaining
            ? `/portal?student=${encodeURIComponent(remaining)}`
            : "/portal"
        }
      />
    );
  }
  return (
    <>
      <PortalWorkspace
        key={selected}
        role={role}
        studentId={selected}
        contexts={contexts}
        access={access || undefined}
      />
      {!demo && (contextPage > 1 || authorized.data?.hasMore) && (
        <nav aria-label="Student selector pages">
          <button
            disabled={contextPage === 1}
            onClick={() => setContextPage((p) => p - 1)}
          >
            Previous students
          </button>
          <button
            disabled={!authorized.data?.hasMore}
            onClick={() => setContextPage((p) => p + 1)}
          >
            More students
          </button>
        </nav>
      )}
    </>
  );
}
function PortalWorkspace({
  role,
  studentId,
  contexts,
  access,
}: {
  role: Extract<Role, "student" | "guardian">;
  studentId: string;
  contexts: HouseholdLearner[];
  access?: PortalContext;
}) {
  const location = useLocation();
  const portalHome = /^\/portal\/?$/.test(location.pathname);
  const {
    data: routeData,
    isLoading,
    isDemo,
    error,
    isFetching,
    refetch,
  } = useStudioRoute(role, studentId, portalDomains(location.pathname));
  const data =
    routeData && routeData.students.some((s) => s.id === studentId)
      ? {
          ...scopeStudioSnapshot(routeData, role, studentId),
          displayName: routeData.displayName,
          currentLinkedContactId: routeData.currentLinkedContactId,
        }
      : undefined;
  const base = "/portal";
  const portalPath = (to: string) => {
    const p = new URLSearchParams();
    p.set("student", studentId);
    if (role === "guardian" && contexts.length > 1 && !to)
      p.set("household", "all");
    return base + (to ? "/" + to : "") + "?" + p;
  };
  const [searchOpen, setSearchOpen] = useState(false);
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearchOpen(true);
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);
  const navigatePortal = useNavigate();
  const [moreMenu, setMoreMenu] = useState<"desktop" | "mobile">();
  const [sidebarCollapsed, setSidebarCollapsed] = useSidebarCollapse();
  useEffect(() => {
    if (data?.settings.studioName)
      document.title = `${data.settings.studioName} — ${role === "guardian" ? "Guardian" : "Student"} · Coach’D`;
  }, [data?.settings.studioName, role]);
  useEffect(
    () => applyStudioBranding(data?.settings.branding),
    [data?.settings.branding],
  );
  const portalAppearance =
    role === "guardian"
      ? data?.linkedContacts.find(
          (contact) => contact.id === data.currentLinkedContactId,
        )?.portalPreferences?.appearance || "light"
      : data?.students[0]?.portalPreferences?.appearance ||
        data?.settings.portalDefaults.appearance ||
        "light";
  useEffect(() => {
    document.documentElement.dataset.portalTheme = portalAppearance;
    return () => {
      delete document.documentElement.dataset.portalTheme;
    };
  }, [portalAppearance]);
  if (error)
    return (
      <main className="public-empty">
        <h1>Student workspace could not load</h1>
        <button
          type="button"
          onClick={() => void refetch()}
          disabled={isFetching}
        >
          Try again
        </button>
        <Link to={portalPath("")}>Back to home</Link>
      </main>
    );
  if (isLoading || (isFetching && !data))
    return <PageSkeleton label="Preparing your workspace…" />;
  if (!data) return <RecordUnavailable fallback="/portal" />;
  const person = data.students[0];
  const linkedAccess =
    role === "guardian"
      ? data.linkedContacts.find(
          (contact) => contact.id === data.currentLinkedContactId,
        )
      : undefined;
  const demoLearner = isDemo
    ? contexts.find((entry) => entry.id === studentId)
    : undefined;
  const guardianFinance =
    access?.canViewFinance ??
    linkedAccess?.canViewFinance ??
    demoLearner?.canViewFinance ??
    (isDemo && Boolean(person?.isMinor));
  const guardianSchedule =
    access?.canViewSchedule ??
    linkedAccess?.canViewSchedule ??
    demoLearner?.canViewSchedule ??
    isDemo;
  const guardianWork =
    access?.canViewWork ??
    linkedAccess?.canViewWork ??
    demoLearner?.canViewWork ??
    isDemo;
  const guardianProfile =
    access?.canManageProfile ?? linkedAccess?.canManageProfile ?? isDemo;
  const guardianManageLessons =
    access?.canManageLessons ?? linkedAccess?.canManageLessons ?? isDemo;
  const permissions = {
    canViewFinance: guardianFinance,
    canViewSchedule: guardianSchedule,
    canViewWork: guardianWork,
    canManageProfile: guardianProfile,
  };
  const tabs = portalNavigation(role, Boolean(person?.isMinor), permissions);
  const sidebarTabs = tabs.filter(({ to }) =>
    ["", "work", "materials", "bookings", "inbox", "payments"].includes(to),
  );
  const quickTabs = tabs.slice(0, 4);
  const sidebarMore = tabs.filter((tab) => !sidebarTabs.includes(tab));
  const quickMore = tabs.slice(4);
  const isCurrent = ({ to }: { to: string }) =>
    location.pathname === "/portal/" + to;
  const studentDisplayName =
    person?.preferredName || person?.fullName || "Student";
  const initials =
    (role === "guardian" ? data.displayName : studentDisplayName)
      ?.split(" ")
      .map((part) => part[0])
      .join("")
      .slice(0, 2) || "SS";
  const identityPhoto =
    role === "student" ? person?.profilePhotoUrl : undefined;
  const portal = (
    <div
      className={`student-shell ${sidebarCollapsed ? "sidebar-collapsed" : ""}`}
    >
      <a className="skip-link" href="#portal-main-content">
        Skip to main content
      </a>
      <aside>
        <div className="shell-brand">
          {data.settings.branding?.logoUrl && (
            <img src={data.settings.branding.logoUrl} alt="" />
          )}
          {!data.settings.branding?.logoUrl && (
            <span className="shell-mark" aria-hidden="true">
              C’D
            </span>
          )}
          <div className="wordmark">Coach'D</div>
          <button
            type="button"
            className="sidebar-collapse"
            aria-label={
              sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"
            }
            onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
          >
            {sidebarCollapsed ? <PanelLeftOpen /> : <PanelLeftClose />}
          </button>
        </div>
        <nav aria-label="Portal navigation">
          {sidebarTabs.map(({ to, label, icon: Icon }) => (
            <NavLink key={to} to={portalPath(to)} end={!to}>
              <Icon />
              <span>{label}</span>
            </NavLink>
          ))}
          <button
            type="button"
            aria-haspopup="dialog"
            aria-expanded={moreMenu === "desktop"}
            className={sidebarMore.some(isCurrent) ? "active" : undefined}
            onClick={(event) => {
              event.currentTarget.focus();
              setMoreMenu("desktop");
            }}
          >
            <Menu aria-hidden="true" />
            <span>More</span>
          </button>
        </nav>
        <div className="identity">
          <span className={identityPhoto ? "has-photo" : ""}>
            {identityPhoto ? (
              <img
                src={identityPhoto}
                alt=""
                style={{
                  objectPosition: `${person?.profilePhotoPosition?.x ?? 50}% ${person?.profilePhotoPosition?.y ?? 50}%`,
                }}
              />
            ) : (
              initials
            )}
          </span>
          <div>
            <strong>
              {role === "guardian" ? data.displayName : studentDisplayName}
            </strong>
            <small>
              {role === "guardian"
                ? `${linkedAccess?.relationshipLabel || linkedAccess?.relationshipType?.replaceAll("_", " ") || (person?.isMinor ? "Guardian" : "Support person")} for ${person?.fullName ?? "student"}`
                : "Student"}
            </small>
          </div>
        </div>
        <SessionAction isDemo={isDemo} sidebar />
      </aside>
      <main id="portal-main-content" tabIndex={-1}>
        <WorkspaceScrollRestoration />
        <WorkspaceToolbar
          studioName={data.settings.studioName}
          searchLabel="Search portal"
          onSearch={() => setSearchOpen(true)}
          context={
            role === "guardian" &&
            !portalHome &&
            (contexts.length > 1 ? (
              <label htmlFor="portal-student-picker">
                Student
                <select
                  id="portal-student-picker"
                  value={studentId}
                  onChange={(event) => {
                    const learner = contexts.find(
                      (item) => item.id === event.currentTarget.value,
                    );
                    if (learner)
                      navigatePortal(
                        learnerDestination(location.pathname, learner),
                      );
                  }}
                >
                  {contexts.map((learner) => (
                    <option key={learner.id} value={learner.id}>
                      {learner.preferredName || learner.fullName}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <span className="portal-current-learner">
                {studentDisplayName}’s workspace
              </span>
            ))
          }
        >
          <ActivityCenter data={data} audience={role} studentId={studentId} />
        </WorkspaceToolbar>
        {isDemo && (
          <div className="demo-banner">
            <ShieldCheck />
            Practice, profile, and studio-work changes are saved on this device.
            Live charges remain in preview until Stripe is connected.
          </div>
        )}
        <Suspense
          fallback={
            <div className="loading" role="status">
              Opening this section…
            </div>
          }
        >
          <Routes>
            <Route
              path="records/:kind/:recordId"
              element={<RecordRoute audience={role} portalData={data} />}
            />
            <Route
              index
              element={
                role === "guardian" ? (
                  <GuardianHome
                    data={data}
                    base={base}
                    isDemo={isDemo}
                    canViewWork={guardianWork}
                    canViewSchedule={guardianSchedule}
                    canViewFinance={guardianFinance}
                    learners={contexts}
                  />
                ) : (
                  <StudentHome data={data} base={base} isDemo={isDemo} />
                )
              }
            />
            <Route
              path="work"
              element={
                role === "guardian" && !guardianWork ? (
                  <Navigate to={base} replace />
                ) : (
                  <Work data={data} isDemo={isDemo} />
                )
              }
            />
            <Route
              path="bookings"
              element={
                role === "guardian" && !guardianSchedule ? (
                  <Navigate to={base} replace />
                ) : (
                  <StudentBookings
                    data={data}
                    isDemo={isDemo}
                    canManageLessons={
                      role !== "guardian" || guardianManageLessons
                    }
                    showFinance={
                      role === "guardian" ? guardianFinance : !person?.isMinor
                    }
                    showPaymentStatus={role === "student" || guardianFinance}
                  />
                )
              }
            />
            <Route
              path="lessons"
              element={
                <Navigate
                  to={`${base}/bookings${location.search}${location.hash}`}
                  state={location.state}
                  replace
                />
              }
            />
            <Route
              path="lessons/:lessonId"
              element={
                <LessonHub
                  data={data}
                  isDemo={isDemo}
                  showFinance={
                    role === "guardian" ? guardianFinance : !person?.isMinor
                  }
                  showPaymentStatus={role === "student" || guardianFinance}
                  showWork={role !== "guardian" || guardianWork}
                  showSchedule={role !== "guardian" || guardianSchedule}
                />
              }
            />
            <Route
              path="notes"
              element={
                role === "guardian" && !guardianWork ? (
                  <RecordUnavailable fallback={portalPath("")} />
                ) : (
                  <Navigate
                    to={{
                      pathname: base + "/work",
                      search: workSectionSearch(location.search, "notes"),
                    }}
                    state={location.state}
                    replace
                  />
                )
              }
            />
            <Route
              path="classes/:offeringId"
              element={
                <PortalClassWorkspace data={data} isDemo={isDemo} role={role} />
              }
            />
            <Route
              path="inbox"
              element={<PortalInbox data={data} isDemo={isDemo} role={role} />}
            />
            <Route
              path="referrals"
              element={
                canOpenReferrals(role, permissions) ? (
                  <StudentReferrals
                    students={data.students}
                    settings={data.settings}
                    isDemo={isDemo}
                  />
                ) : (
                  <RecordUnavailable fallback={portalPath("")} />
                )
              }
            />
            <Route
              path="practice"
              element={
                <Navigate
                  to={`${base}/work${location.search}${location.hash}`}
                  state={location.state}
                  replace
                />
              }
            />
            <Route
              path="materials"
              element={
                role === "guardian" && !guardianWork ? (
                  <Navigate to={base} replace />
                ) : (
                  <Materials data={data} isDemo={isDemo} />
                )
              }
            />
            <Route
              path="payments"
              element={
                (role === "guardian" ? guardianFinance : !person?.isMinor) ? (
                  <Payments
                    key={person?.id}
                    data={data}
                    isDemo={isDemo}
                    payingForLearner={role === "guardian"}
                    household={
                      role === "guardian"
                        ? contexts
                            .filter((item) => item.canViewFinance)
                            .map((item) => ({
                              ...item,
                              canViewSchedule: item.canViewSchedule === true,
                            }))
                        : undefined
                    }
                    canViewSchedule={role !== "guardian" || guardianSchedule}
                    canManageLessons={
                      role !== "guardian" ||
                      (guardianSchedule && guardianManageLessons)
                    }
                  />
                ) : (
                  <Navigate to={base} replace />
                )
              }
            />
            <Route
              path="actor-page"
              element={
                role === "guardian" && !guardianProfile ? (
                  <Navigate to={base} replace />
                ) : (
                  <ActorPage data={data} isDemo={isDemo} />
                )
              }
            />
            <Route
              path="settings"
              element={
                <StudentSettings data={data} isDemo={isDemo} role={role} />
              }
            />
            <Route path="*" element={<Navigate to={base} replace />} />
          </Routes>
        </Suspense>
      </main>
      <DailyPopup
        popup={data.settings.dailyPopup}
        studioId={data.studioId}
        viewerId={
          role === "guardian"
            ? `guardian:${data.currentLinkedContactId || data.displayName}`
            : `student:${person?.id || data.displayName}`
        }
      />
      <nav className="mobile-nav student-mobile" aria-label="Quick navigation">
        {quickTabs.map(({ to, label, icon: Icon }) => (
          <NavLink key={to} to={portalPath(to)} end={!to}>
            <Icon />
            <span>{label}</span>
          </NavLink>
        ))}
        <button
          aria-haspopup="dialog"
          aria-expanded={moreMenu === "mobile"}
          className={quickMore.some(isCurrent) ? "active" : undefined}
          type="button"
          onClick={(event) => {
            event.currentTarget.focus();
            setMoreMenu("mobile");
          }}
        >
          <Menu />
          <span>More</span>
        </button>
      </nav>
      {searchOpen && (
        <WorkspaceSearch
          audience={role}
          studentId={studentId}
          destinations={tabs.map((t) => ({ ...t, to: portalPath(t.to) }))}
          demoData={isDemo ? data : undefined}
          onClose={() => setSearchOpen(false)}
        />
      )}
      {moreMenu && (
        <Dialog
          title="Student portal menu"
          className="navigation-sheet"
          onClose={() => setMoreMenu(undefined)}
        >
          <nav className="workspace-more-group" aria-label="More destinations">
            <button
              onClick={() => {
                setMoreMenu(undefined);
                setSearchOpen(true);
              }}
            >
              Search
            </button>
            {(moreMenu === "desktop" ? sidebarMore : quickMore).map(
              ({ to, label, icon: Icon }) => (
                <button
                  type="button"
                  key={to}
                  onClick={() => {
                    navigatePortal(portalPath(to));
                    setMoreMenu(undefined);
                  }}
                >
                  <Icon aria-hidden="true" />
                  <span>{label}</span>
                </button>
              ),
            )}
            {moreMenu === "mobile" && <SessionAction isDemo={isDemo} />}
          </nav>
        </Dialog>
      )}
    </div>
  );
  return (
    <StudioDisplayCurrency currency={data.settings.currency}>
      {portal}
    </StudioDisplayCurrency>
  );
}
