import { lazy, useEffect, useState, type ReactNode } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { isDemoMode, isSupabaseConfigured, supabase } from "../lib/supabase";
import { useQueryClient } from "@tanstack/react-query";
import { ensureQueryIdentityIsolation } from "../data/queryIdentity";
import type { Session } from "@supabase/supabase-js";

const StudentPortal = lazy(() =>
  import("../features/student/StudentPortal").then((module) => ({
    default: module.StudentPortal,
  })),
);

export function RoleLanding() {
  const [destination, setDestination] = useState<string>();
  const location = useLocation();
  useEffect(() => {
    let active = true;
    const resolve = async () => {
      if (!isSupabaseConfigured || !supabase) {
        if (active) setDestination(isDemoMode ? "/coach" : "/login");
        return;
      }
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (!session) {
        if (active) setDestination("/login");
        return;
      }
      const claim = await fetch("/api/v2/auth/claim-access", {
        method: "POST",
        headers: { Authorization: `Bearer ${session.access_token}` },
      });
      if (claim.ok) {
        const result = (await claim.json()) as { destination?: string };
        if (active) setDestination(result.destination || "/login");
        return;
      }
      const [{ data: coach }, { data: student }, { data: guardian }] =
        await Promise.all([
          supabase
            .from("memberships")
            .select("id")
            .eq("role", "coach")
            .limit(1),
          supabase
            .from("students")
            .select("id")
            .eq("user_id", session.user.id)
            .eq("portal_enabled", true)
            .limit(1),
          supabase
            .from("linked_contacts")
            .select("id")
            .eq("user_id", session.user.id)
            .eq("portal_enabled", true)
            .limit(1),
        ]);
      if (active)
        setDestination(
          coach?.length
            ? "/coach"
            : student?.length || guardian?.length
              ? "/portal"
              : "/login",
        );
    };
    void resolve();
    return () => {
      active = false;
    };
  }, [location.key]);
  return destination ? (
    <Navigate to={destination} replace />
  ) : (
    <div className="loading">Opening your workspace…</div>
  );
}

export function PortalRole() {
  const [role, setRole] = useState<"student" | "guardian">();
  useEffect(() => {
    let active = true;
    const resolve = async () => {
      if (!supabase) {
        if (active) setRole("student");
        return;
      }
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (!session) return;
      const [{ data: owned }, { data: related }, { data: accounts }] =
        await Promise.all([
          supabase
            .from("students")
            .select("id")
            .eq("user_id", session.user.id)
            .eq("portal_enabled", true)
            .limit(1),
          supabase
            .from("linked_contacts")
            .select("id")
            .eq("user_id", session.user.id)
            .eq("portal_enabled", true)
            .limit(1),
          supabase
            .from("portal_accounts")
            .select("account_type")
            .eq("user_id", session.user.id),
        ]);
      const hasStudentAccount = accounts?.some(
        (account) => account.account_type === "student",
      );
      if (active)
        setRole(
          owned?.length || hasStudentAccount
            ? "student"
            : related?.length
              ? "guardian"
              : "guardian",
        );
    };
    void resolve();
    return () => {
      active = false;
    };
  }, []);
  return role ? (
    <StudentPortal role={role} />
  ) : (
    <div className="loading">Opening the right workspace…</div>
  );
}

export function AuthGate({
  role,
  children,
}: {
  role: "coach" | "portal";
  children: ReactNode;
}) {
  const queryClient = useQueryClient();
  useEffect(() => {
    if (supabase) ensureQueryIdentityIsolation(queryClient, supabase.auth);
  }, [queryClient]);
  const [state, setState] = useState<
    "checking" | "allowed" | "login" | "role_home" | "unavailable"
  >(isSupabaseConfigured ? "checking" : isDemoMode ? "allowed" : "login");
  const [retry, setRetry] = useState(0);
  const location = useLocation();
  useEffect(() => {
    const client = supabase;
    if (!isSupabaseConfigured || !client) return;
    let active = true;
    let revision = 0;
    const scheduler = new MessageChannel();
    let pending: { session: Session; revision: number } | undefined;
    const check = async (session: Session | null, current: number) => {
      const update = (next: typeof state) => {
        if (active && current === revision) setState(next);
      };
      if (!session) {
        update("login");
        return;
      }
      if (role === "coach") {
        const { data, error } = await client
          .from("memberships")
          .select("id")
          .eq("role", "coach")
          .limit(1);
        update(error ? "unavailable" : data?.length ? "allowed" : "role_home");
        return;
      }
      const [
        { data: owned, error: ownedError },
        { data: related, error: relatedError },
      ] = await Promise.all([
        client
          .from("students")
          .select("id")
          .eq("user_id", session.user.id)
          .eq("portal_enabled", true)
          .limit(1),
        client
          .from("linked_contacts")
          .select("id")
          .eq("user_id", session.user.id)
          .eq("portal_enabled", true)
          .limit(1),
      ]);
      update(
        (!ownedError && owned?.length) || (!relatedError && related?.length)
          ? "allowed"
          : ownedError || relatedError
            ? "unavailable"
            : "role_home",
      );
    };
    const unavailable = (current: number) => {
      if (active && current === revision) setState("unavailable");
    };
    scheduler.port1.onmessage = () => {
      const next = pending;
      pending = undefined;
      if (active && next?.revision === revision)
        void check(next.session, next.revision).catch(() =>
          unavailable(next.revision),
        );
    };
    const initial = revision;
    const { data } = client.auth.onAuthStateChange((event, session) => {
      // A role lookup may itself renew the token. Refreshing a session does
      // not change its identity and must not restart that lookup.
      if (!active || event === "INITIAL_SESSION" || event === "TOKEN_REFRESHED")
        return;
      const current = ++revision;
      if (!session) {
        pending = undefined;
        setState("login");
        return;
      }
      // The auth callback runs under Supabase's session lock. PostgREST also
      // needs that lock to obtain its token. Check access after it is released.
      pending = { session, revision: current };
      scheduler.port2.postMessage(null);
    });
    void client.auth
      .getSession()
      .then(({ data: { session }, error }) => {
        if (error) return unavailable(initial);
        if (active && initial === revision) return check(session, initial);
      })
      .catch(() => unavailable(initial));
    return () => {
      active = false;
      scheduler.port1.close();
      scheduler.port2.close();
      data.subscription.unsubscribe();
    };
  }, [role, retry]);
  if (state === "checking")
    return <div className="loading">Verifying secure access…</div>;
  if (state === "login")
    return (
      <Navigate
        to={`/${role === "coach" ? "coach/login" : "login"}?returnTo=${encodeURIComponent(location.pathname + location.search + location.hash)}`}
        replace
      />
    );
  if (state === "role_home") return <Navigate to="/" replace />;
  if (state === "unavailable")
    return (
      <div className="error-state">
        <strong role="alert">Access could not be verified.</strong>
        <button
          type="button"
          onClick={() => {
            setState("checking");
            setRetry((attempt) => attempt + 1);
          }}
        >
          Retry access check
        </button>
      </div>
    );
  return children;
}
