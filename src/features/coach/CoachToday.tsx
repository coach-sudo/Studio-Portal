import { PageSkeleton } from "../../components/Primitives";
import { RecordUnavailable } from "../../components/RecordRoute";
import { formatStudioDate } from "../../domain/presentation";
import { useStudioRoute } from "../../hooks/useStudio";
import { coachSectionDomains } from "./routeDomains";
import { TodayView } from "./StudioToday";
export function CoachToday() {
  const { data, isDemo, error } = useStudioRoute(
    "coach",
    undefined,
    coachSectionDomains("today"),
  );
  if (error) return <RecordUnavailable fallback="/coach/today" />;
  if (!data) return <PageSkeleton label="Preparing Today…" />;
  return (
    <div className="page page-today">
      <header className="dashboard-welcome coach-dashboard-welcome">
        <p>
          {formatStudioDate(new Date(), data.settings.timezone, {
            weekday: "long",
          })}
        </p>
        <h1 aria-label="Today">
          Welcome,{" "}
          {
            (data.settings.coachName || data.displayName || "Coach")
              .trim()
              .split(/\s+/)[0]
          }
        </h1>
      </header>
      <TodayView data={data} isDemo={isDemo} />
    </div>
  );
}
