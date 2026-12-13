import { useId, useState } from "react";
import {
  displayCurrencies,
  isDisplayCurrency,
} from "../../domain/displayCurrency";
import { saveDisplayCurrency, useDisplayCurrency } from "./useDisplayCurrency";

const currencyNames = new Intl.DisplayNames(["en"], { type: "currency" });

export function PreferredCurrencySetting() {
  const { account, studio } = useDisplayCurrency();
  const field = useId();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  if (!account) return null;
  const accountId = account.id;
  return (
    <div className="display-currency-setting">
      <label htmlFor={field}>
        Preferred display currency
        <select
          id={field}
          value={account.preferred ?? ""}
          disabled={busy}
          aria-describedby={field + "-description"}
          onChange={async (event) => {
            const next = event.target.value;
            if (next !== "" && next !== "original" && !isDisplayCurrency(next))
              return;
            setStatus("");
            setBusy(true);
            try {
              await saveDisplayCurrency(accountId, next);
              setStatus("Display currency saved.");
            } catch (error) {
              setStatus(
                error instanceof Error
                  ? error.message
                  : "Currency preference could not be saved.",
              );
            } finally {
              setBusy(false);
            }
          }}
        >
          <option value="">Studio default{studio ? " · " + studio : ""}</option>
          <option value="original">Original amounts only</option>
          {displayCurrencies.map((code) => (
            <option key={code} value={code}>
              {currencyNames.of(code)} ({code})
            </option>
          ))}
        </select>
      </label>
      <small id={field + "-description"}>
        {account.preferred === "original"
          ? "Currency estimates are off."
          : "Estimates only. Checkout shows the actual charge."}
      </small>
      {status && <small role="status">{status}</small>}
    </div>
  );
}
