import { useEffect, useState, type ReactNode } from "react";
import { isDisplayCurrency } from "../../domain/displayCurrency";
import { supabase } from "../../lib/supabase";
import {
  accountCurrencyKey,
  CurrencyContext,
  StudioCurrencyContext,
  type AccountCurrency,
} from "./useDisplayCurrency";

export function AccountDisplayCurrency({ children }: { children: ReactNode }) {
  const [account, setAccount] = useState<AccountCurrency>();
  useEffect(() => {
    const subscription = supabase?.auth.onAuthStateChange((_event, session) => {
      const user = session?.user;
      const preferred = user?.user_metadata[accountCurrencyKey];
      setAccount(
        user
          ? {
              id: user.id,
              preferred:
                preferred === "original" || isDisplayCurrency(preferred)
                  ? preferred
                  : undefined,
            }
          : undefined,
      );
    });
    return () => subscription?.data.subscription.unsubscribe();
  }, []);
  return (
    <CurrencyContext.Provider value={account}>
      {children}
    </CurrencyContext.Provider>
  );
}

export function StudioDisplayCurrency({
  currency,
  children,
}: {
  currency: string | undefined;
  children: ReactNode;
}) {
  return (
    <StudioCurrencyContext.Provider value={currency}>
      {children}
    </StudioCurrencyContext.Provider>
  );
}
