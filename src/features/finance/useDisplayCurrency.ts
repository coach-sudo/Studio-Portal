import { createContext, useContext } from "react";
import type { DisplayCurrency } from "../../domain/displayCurrency";
import { supabase } from "../../lib/supabase";

export const accountCurrencyKey = "preferred_display_currency";
export type AccountCurrency = {
  id: string;
  preferred?: DisplayCurrency | "original";
};
export const CurrencyContext = createContext<AccountCurrency | undefined>(
  undefined,
);
export const StudioCurrencyContext = createContext<string | undefined>(
  undefined,
);

export function useDisplayCurrency() {
  const account = useContext(CurrencyContext);
  const studio = useContext(StudioCurrencyContext);
  return {
    account,
    studio,
    display:
      account && account.preferred !== "original"
        ? (account.preferred ?? studio)
        : undefined,
  };
}

export async function saveDisplayCurrency(
  accountId: string,
  currency: DisplayCurrency | "original" | "",
) {
  const session = await supabase?.auth.getSession();
  if (!supabase || session?.data.session?.user.id !== accountId)
    throw new Error("Sign in again to change your currency preference.");
  const { error, data } = await supabase.auth.updateUser({
    data: { [accountCurrencyKey]: currency || null },
  });
  if (error || data.user?.id !== accountId)
    throw new Error("Your display currency could not be saved.");
}
