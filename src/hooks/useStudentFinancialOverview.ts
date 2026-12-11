import { useQuery } from "@tanstack/react-query";
import { loadFinancialOverview } from "../data/studentWorkspace";
import { usePrivateIdentity } from "./usePrivateIdentity";

export function financialOverviewQuery(
  identity: string | null | undefined,
  studentId: string,
  enabled = true,
) {
  return {
    queryKey: ["student-financial-summary", identity, studentId],
    enabled: enabled && !!identity,
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      loadFinancialOverview(studentId, signal),
    refetchInterval: 30000,
  };
}

export function useStudentFinancialOverview(studentId: string, enabled = true) {
  const identity = usePrivateIdentity();
  return useQuery(financialOverviewQuery(identity, studentId, enabled));
}
