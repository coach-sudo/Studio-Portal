import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { usePrivateIdentity } from "../hooks/usePrivateIdentity";
import { supabase } from "../lib/supabase";

const household = z.object({
  id: z.string(),
  name: z.string(),
  archived_at: z.string().nullable(),
});
const membership = z
  .object({
    householdId: z.string(),
    membershipId: z.string(),
    name: z.string(),
    startedAt: z.string(),
  })
  .nullable();
const directory = z.array(household.extend({ learners: z.array(z.string()) }));
const member = z.object({
  id: z.string(),
  student_id: z.string(),
  full_name: z.string(),
  status: z.string(),
  started_at: z.string(),
});
const profile = household
  .extend({
    version: z.number(),
    members: z.array(member.extend({ removed: z.boolean() })),
  })
  .nullable();
const history = z
  .object({
    memberships: z.array(
      member.omit({ status: true }).extend({ ended_at: z.string().nullable() }),
    ),
    activity: z.array(
      z.object({ id: z.string(), created_at: z.string(), action: z.string() }),
    ),
  })
  .nullable();
const impact = z.object({
  membership,
  affiliations: z.array(
    z.object({
      id: z.string(),
      full_name: z.string(),
      relationship_type: z.string(),
      is_primary_payer: z.boolean(),
      is_primary_scheduling_contact: z.boolean(),
    }),
  ),
  openInvoices: z.number(),
  creditReservations: z.number(),
  sharedPackages: z.array(
    z.object({
      package_id: z.string(),
      owner_id: z.string(),
      student_id: z.string(),
      beneficiary: z.string(),
      eligible: z.boolean(),
    }),
  ),
});

const schemas = { directory, profile, history, student: membership, impact };
const queryScope = "coach-households";
export const householdRecordPath = (id: string) =>
  "/coach/households/record/" + id;
export type HouseholdRecord = NonNullable<z.infer<typeof profile>>;
export type HouseholdEntry = z.infer<typeof directory>[number];
export type HouseholdImpact = z.infer<typeof impact>;
const auditState = z.object({
  studentId: z.string().nullish(),
  studentIds: z.array(z.string()).nullish(),
  householdId: z.string().nullish(),
  effectiveAt: z.string().nullish(),
});

export function useHouseholdActivity(
  studioId: string,
  householdId: string,
  enabled: boolean,
) {
  const identity = usePrivateIdentity();
  return useQuery({
    queryKey: [queryScope, identity, studioId, "activity", householdId],
    enabled: enabled && !!identity && !!studioId,
    queryFn: async ({ signal }) => {
      if (!supabase) throw new Error("Studio unavailable.");
      const { data, error } = await supabase
        .from("audit_events")
        .select("id,actor_id,action,created_at,before_state,after_state")
        .eq("studio_id", studioId)
        .eq("entity_type", "household")
        .eq("entity_id", householdId)
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .limit(50)
        .abortSignal(signal);
      if (error) throw error;
      const actors = [
        ...new Set(
          data.flatMap((item) => (item.actor_id ? [item.actor_id] : [])),
        ),
      ];
      const staff = actors.length
        ? await supabase
            .from("memberships")
            .select("user_id,display_name")
            .eq("studio_id", studioId)
            .eq("role", "coach")
            .in("user_id", actors)
            .abortSignal(signal)
        : undefined;
      return data.map((item) => ({
        id: item.id,
        action: item.action,
        created_at: item.created_at,
        actor: staff?.data?.find((person) => person.user_id === item.actor_id)
          ?.display_name,
        before: auditState.safeParse(item.before_state).data,
        after: auditState.safeParse(item.after_state).data,
      }));
    },
  });
}

export type HouseholdAction =
  "create" | "rename" | "archive" | "restore" | "add" | "move" | "end";

async function rpc(
  name: string,
  args: Record<string, unknown>,
  signal?: AbortSignal,
) {
  if (!supabase) throw new Error("Studio unavailable.");
  const request = (supabase as SupabaseClient).rpc(name, args);
  const { data, error } = await (signal
    ? request.abortSignal(signal)
    : request);
  if (error) throw new Error(error.message);
  return data;
}

export function useCoachHouseholds<V extends keyof typeof schemas>(
  studioId: string,
  view: V,
  id: string | undefined,
  enabled: boolean,
) {
  const identity = usePrivateIdentity();
  return useQuery<z.output<(typeof schemas)[V]>>({
    queryKey: [queryScope, identity, studioId, view, id],
    enabled:
      enabled && !!identity && !!studioId && (view === "directory" || !!id),
    queryFn: async ({ signal }) => {
      const response =
        view === "impact"
          ? await rpc(
              "coach_household_impact",
              { p_studio: studioId, p_student: id },
              signal,
            )
          : await rpc(
              "coach_households",
              { p_studio: studioId, p_view: view, p_id: id },
              signal,
            );
      return schemas[view].parse(response) as z.output<(typeof schemas)[V]>;
    },
  });
}

export function useManageHousehold(studioId: string) {
  const identity = usePrivateIdentity();
  const queryClient = useQueryClient();
  return async (action: HouseholdAction, payload: Record<string, unknown>) => {
    try {
      return z.object({ id: z.string() }).parse(
        await rpc("coach_manage_household", {
          p_studio: studioId,
          p_action: action,
          p_payload: payload,
        }),
      );
    } finally {
      await queryClient.invalidateQueries({
        queryKey: [queryScope, identity, studioId],
      });
    }
  };
}
