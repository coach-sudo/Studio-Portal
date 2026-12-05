import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Section } from "../../components/Primitives";
import { useSearchIdentity } from "../../data/globalSearch";
import { giftRequest, type GiftSummary } from "./giftApi";

type GiftBalance = GiftSummary & {
  packageId: string;
  serviceSlug: string;
  available: number;
  reserved: number;
  consumed: number;
  bookable: boolean;
};

export function GiftedLessons({ studentId }: { studentId?: string }) {
  const identity = useSearchIdentity();
  const { data } = useQuery({
    queryKey: ["gift-wallet", identity, studentId],
    enabled: Boolean(identity && studentId),
    queryFn: ({ signal }) =>
      giftRequest<GiftBalance[]>("wallet", { studentId }, signal),
  });
  const gifts = data?.filter((gift) => gift.available > 0 || gift.reserved > 0);
  if (!gifts?.length) return null;
  return (
    <Section title="Your gifted lessons are ready!">
      <div className="table-list">
        {gifts.map((gift) => (
          <article key={gift.packageId}>
            <div>
              <strong>
                {gift.available} available · {gift.reserved} reserved ·{" "}
                {gift.consumed} used
              </strong>
              <p>
                Private virtual acting lessons · {gift.duration} minutes each
              </p>
              <small>{gift.occasion}</small>
            </div>
            {gift.bookable && gift.available > 0 && (
              <Link
                className="button-link primary"
                to={`/book/${encodeURIComponent(gift.serviceSlug)}?gift=${gift.packageId}`}
              >
                Book a gifted lesson
              </Link>
            )}
          </article>
        ))}
      </div>
    </Section>
  );
}
