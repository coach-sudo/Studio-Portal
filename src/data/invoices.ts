import { useQuery } from "@tanstack/react-query";
import { supabase } from "../lib/supabase";
import { readApiClientError } from "./apiClientError";
import type { Invoice } from "../domain/invoices";
import { usePrivateIdentity } from "../hooks/usePrivateIdentity";
export function useInvoices(
  isDemo: boolean,
  demoInvoices: Invoice[] = [],
  readOnly = false,
) {
  const identity = usePrivateIdentity();
  const query = useQuery({
    queryKey: [
      "invoices",
      isDemo ? "demo" : "live",
      readOnly ? "student" : "coach",
      identity,
    ],
    enabled: !isDemo && !!identity,
    refetchInterval: (query) =>
      query.state.data?.some((invoice) =>
        ["queued", "sending"].includes(invoice.delivery?.status ?? ""),
      )
        ? 5000
        : readOnly
          ? 30000
          : false,
    queryFn: async () => {
      const auth = await supabase?.auth.getSession();
      if (!auth?.data.session || auth.data.session.user.id !== identity)
        throw new Error("Sign in to view invoices.");
      const response = await fetch("/api/invoices", {
        headers: { Authorization: `Bearer ${auth.data.session.access_token}` },
      });
      if (!response.ok)
        throw await readApiClientError(
          response,
          "Invoices could not be loaded.",
        );
      return (await response.json()).invoices as Invoice[];
    },
  });
  return isDemo
    ? { ...query, data: demoInvoices, isLoading: false, error: null }
    : query;
}
