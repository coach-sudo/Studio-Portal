export function CreditBalanceSummary({
  available,
  reserved,
  remaining,
}: {
  available: number;
  reserved: number;
  remaining: number;
}) {
  return (
    <dl className="credit-balance-summary">
      <div>
        <dt>Available</dt>
        <dd>{available}</dd>
      </div>
      <div>
        <dt>Reserved</dt>
        <dd>{reserved}</dd>
      </div>
      <div>
        <dt>Total remaining</dt>
        <dd>{remaining}</dd>
      </div>
    </dl>
  );
}
