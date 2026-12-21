import { queryOptions } from "@tanstack/react-query";
import { supabase } from "../lib/supabase";

export function automationRulesQuery(studioId: string, isDemo: boolean) {
  return queryOptions({
    queryKey: ["studio-page", "administration", "automation-rules", studioId],
    enabled: !isDemo && Boolean(supabase),
    staleTime: 30000,
    queryFn: async ({ signal }) => {
      const result = await supabase!
        .from("automation_rules")
        .select("*")
        .eq("studio_id", studioId)
        .order("priority", { ascending: false })
        .order("rule_key")
        .abortSignal(signal);
      if (result.error) throw result.error;
      return result.data;
    },
  });
}
