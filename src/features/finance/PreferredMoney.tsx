import { useQuery } from "@tanstack/react-query";
import {
  convertDisplayMinor,
  rateOnOrBefore,
  type RateDay,
} from "../../domain/displayCurrency";
import { formatCurrencyAmount, formatMoney } from "../../domain/finance";
import { useDisplayCurrency } from "./useDisplayCurrency";
import "./PreferredMoney.css";

type Amount = { minor: number; currency: string };

function useReportingRates(date?: string) {
  const today = new Date().toISOString().slice(0, 10);
  const supplied = date?.slice(0, 10);
  const effectiveDate = supplied && supplied < today ? supplied : today;
  const month = effectiveDate.slice(0, 7);
  const query = useQuery({
    queryKey: ["display-exchange-rates", month],
    enabled: /^\d{4}-\d{2}-\d{2}$/.test(effectiveDate),
    staleTime: 60 * 60 * 1000,
    gcTime: 60 * 60 * 1000,
    retry: false,
    queryFn: async ({ signal }) => {
      const result = await fetch(
        "/api/display-exchange-rates?month=" + encodeURIComponent(month),
        { signal },
      );
      if (!result.ok) throw new Error("Reference rates unavailable.");
      const data = (await result.json()) as { rates: RateDay[] };
      return data.rates;
    },
  });
  return {
    day: query.data ? rateOnOrBefore(query.data, effectiveDate) : undefined,
    unavailable: !query.isFetching,
  };
}

type DisplayMoneyProps = Amount & {
  date?: string;
  showOriginal?: boolean;
  payable?: boolean;
  symbol?: boolean;
};

export function DisplayMoney(props: DisplayMoneyProps) {
  const { display } = useDisplayCurrency();
  const original = props.symbol
    ? formatMoney(props.minor, props.currency)
    : formatCurrencyAmount(props.minor, props.currency);
  if (!display || display === props.currency) return <>{original}</>;
  return <ConvertedMoney {...props} display={display} original={original} />;
}

function ConvertedMoney({
  minor,
  currency,
  date,
  showOriginal,
  payable,
  display,
  original,
}: DisplayMoneyProps & { display: string; original: string }) {
  const { day, unavailable } = useReportingRates(date);
  const estimate = day
    ? convertDisplayMinor(minor, currency, display, day)
    : undefined;
  if (!day || estimate === undefined) {
    if (unavailable)
      return (
        <span title="Reference rate unavailable">
          {original}
          <small className="display-money-detail">
            Exchange rate unavailable
          </small>
        </span>
      );
    return <>{original}</>;
  }
  if (payable)
    return (
      <span className="display-money">
        <span>{original}</span>
        <small className="display-money-detail">
          ≈ {formatCurrencyAmount(estimate, display)} estimated
        </small>
      </span>
    );
  return (
    <span
      className="display-money"
      title={`Original ${original} · ECB rate ${day.date}`}
    >
      <span>≈ {formatCurrencyAmount(estimate, display)}</span>
      <span
        className={showOriginal ? "display-money-detail" : "visually-hidden"}
      >
        {original} original · ECB {day.date}
      </span>
    </span>
  );
}

type BalanceProps = {
  amounts: Amount[];
  className?: string;
  date?: string;
  estimateOnly?: boolean;
};

export function DisplayBalanceTotal(props: BalanceProps) {
  const { display } = useDisplayCurrency();
  if (!display || !props.amounts.some(({ currency }) => currency !== display))
    return props.estimateOnly ? null : (
      <div className={props.className}>
        <OriginalAmounts amounts={props.amounts} />
      </div>
    );
  return <ConvertedBalance {...props} display={display} />;
}

function OriginalAmounts({ amounts }: Pick<BalanceProps, "amounts">) {
  return amounts.map(({ minor, currency }) => (
    <strong key={currency}>{formatCurrencyAmount(minor, currency)}</strong>
  ));
}

function ConvertedBalance({
  amounts,
  className,
  date,
  estimateOnly,
  display,
}: BalanceProps & { display: string }) {
  const { day, unavailable } = useReportingRates(date);
  const projected = day
    ? amounts.map(({ minor, currency }) =>
        convertDisplayMinor(minor, currency, display, day),
      )
    : [];
  const total =
    projected.length && projected.every((minor) => minor !== undefined)
      ? projected.reduce((sum: number, minor) => sum + (minor ?? 0), 0)
      : undefined;
  if (!day || total === undefined || !Number.isSafeInteger(total)) {
    if (estimateOnly) return null;
    return (
      <div className={className}>
        <OriginalAmounts amounts={amounts} />
        {unavailable && <small>Exchange rate unavailable</small>}
      </div>
    );
  }
  return (
    <div
      className={["display-converted-balance", className]
        .filter(Boolean)
        .join(" ")}
    >
      <strong>≈ {formatCurrencyAmount(total, display)}</strong>
      <small>Estimate · ECB {day.date}</small>
      <details className="display-original-balances">
        <summary>Original balances</summary>
        <div className="billing-amounts">
          <OriginalAmounts amounts={amounts} />
        </div>
      </details>
    </div>
  );
}
