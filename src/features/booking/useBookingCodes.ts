import { useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { supabase } from "../../lib/supabase";

const referral = "studio-referral-code";
const reward = "studio-reward-code";

function read(key: string) {
  try {
    return window.sessionStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}

function persist(key: string, value?: string) {
  try {
    if (value) window.sessionStorage.setItem(key, value);
    else window.sessionStorage.removeItem(key);
  } catch {
    // The catalog owns the active value even when the tab rejects storage.
  }
}

export function useBookingCodes(params: URLSearchParams, enabled: boolean) {
  const { key } = useLocation();
  const ref = params.get("ref")?.trim().toUpperCase();
  const discount = params.get("discount")?.trim().toUpperCase();
  const [referralCode, setReferral] = useState(() =>
    enabled ? ref || read(referral) : "",
  );
  const [discountCode, setDiscount] = useState(() =>
    enabled ? discount || read(reward) : "",
  );

  // A different signed-in visitor must not inherit this open form's edits.
  useEffect(() => {
    if (!enabled || !supabase) return;
    let owner: string | null | undefined;
    const { data } = supabase.auth.onAuthStateChange((_, session) => {
      const next = session?.user.id ?? null;
      if (owner !== undefined && next !== owner) {
        setReferral("");
        setDiscount("");
        persist(referral);
        persist(reward);
      }
      owner = next;
    });
    return () => data.subscription.unsubscribe();
  }, [enabled]);

  // Back to a catalog URL must not reapply a code the visitor already removed.
  const applied = useRef(new Set<string>());
  useEffect(() => {
    if (!enabled || (!ref && !discount) || applied.current.has(key)) return;
    applied.current.add(key);
    if (ref) {
      setReferral(ref);
      persist(referral, ref);
    }
    if (discount) {
      setDiscount(discount);
      persist(reward, discount);
    }
  }, [enabled, key, ref, discount]);

  return {
    referralCode,
    discountCode,
    removeReferral() {
      setReferral("");
      persist(referral);
    },
    editDiscount(value: string) {
      setDiscount(value.toUpperCase().replace(/[^A-Z0-9_-]/g, ""));
      persist(reward);
    },
    consumeReward() {
      if (!enabled) return;
      setDiscount("");
      persist(reward);
    },
  };
}
