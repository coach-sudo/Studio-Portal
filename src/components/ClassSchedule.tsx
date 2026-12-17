export function ClassSchedule({
  days,
  zone,
}: {
  days: { startsAt: string; endsAt: string }[];
  zone?: string;
}) {
  const format = new Intl.DateTimeFormat(undefined, {
    timeZone: zone,
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  });
  return (
    <span className="class-schedule">
      {days.map(({ startsAt, endsAt }, i) => (
        <time key={startsAt} dateTime={startsAt}>
          {days.length > 1 && <b>Day {i + 1} · </b>}
          {format.formatRange(new Date(startsAt), new Date(endsAt))}
        </time>
      ))}
    </span>
  );
}
