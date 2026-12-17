import { useInvoices } from "../../data/invoices";
import { portalAmount } from "../../domain/portalAmount";
import { formatMoney } from "../../domain/finance";
import type { StudioSnapshot } from "../../domain/model";

export function PortalAmount({
  data,
  isDemo,
}: {
  data: StudioSnapshot;
  isDemo: boolean;
}) {
  const invoices = useInvoices(isDemo, data.invoices, true);
  if (invoices.error) return <>Amount unavailable</>;
  if (!invoices.data) return <>Checking invoices…</>;
  const amount = portalAmount(data, data.students[0].id, invoices.data);
  if (!amount) return <>No upcoming charges</>;
  return (
    <>
      {amount.label} ·{" "}
      {amount.minor == null
        ? "Price pending"
        : formatMoney(amount.minor, amount.currency)}
    </>
  );
}
