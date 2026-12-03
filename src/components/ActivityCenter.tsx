import { useWorkspaceNavigation } from "../hooks/useWorkspaceLocation";
import {
  Bell,
  CalendarCheck2,
  CheckSquare,
  FileText,
  FolderOpen,
  GraduationCap,
  Waypoints,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { StudioSnapshot } from "../domain/model";
import { buildActivityFeed, type ActivityItem } from "../domain/activityFeed";
import { isSupabaseConfigured, supabase } from "../lib/supabase";
import { formatStudioDateTime } from "../domain/presentation";
import { queryLayerV2Enabled, useStudioActivity } from "../hooks/useStudio";
import "./ActivityCenter.css";
import { useMaterialActivity } from "../data/library";

const icons = {
  booking: CalendarCheck2,
  lesson: GraduationCap,
  material: FolderOpen,
  assignment: CheckSquare,
  note: FileText,
  import: Waypoints,
  message: Bell,
};

export function ActivityCenter({
  data,
  audience,
  studentId,
}: {
  data: StudioSnapshot;
  audience: "coach" | "student" | "guardian";
  studentId?: string;
}) {
  const { open: navigate } = useWorkspaceNavigation(
    audience === "coach" ? "/coach/today" : "/portal",
  );
  const root = useRef<HTMLDivElement>(null);
  const bell = useRef<HTMLButtonElement>(null);
  const activity = useStudioActivity(audience, studentId);
  const activityData =
    queryLayerV2Enabled && isSupabaseConfigured ? activity.data : data;
  const materialActivity = useMaterialActivity(
    data.studioId,
    audience === "coach"
      ? undefined
      : studentId || activityData?.students[0]?.id,
    isSupabaseConfigured && !!activityData,
  );
  const feed = useMemo(
    () =>
      activityData
        ? buildActivityFeed(
            {
              ...activityData,
              materials: [
                ...activityData.materials,
                ...(materialActivity.data || []),
              ],
            },
            audience,
          )
        : [],
    [activityData, audience, materialActivity.data],
  );
  const [read, setRead] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState(false);
  const [history, setHistory] = useState(false);
  const [filter, setFilter] = useState("All");

  useEffect(() => {
    if (!supabase) return;
    void supabase
      .from("notification_receipts")
      .select("event_key")
      .eq("studio_id", data.studioId)
      .then(({ data: rows }) =>
        setRead(
          new Set(
            (rows || []).map((row: { event_key: string }) => row.event_key),
          ),
        ),
      );
  }, [data.studioId]);
  useEffect(() => {
    const close = (event: PointerEvent) => {
      if (root.current && !root.current.contains(event.target as Node))
        setOpen(false);
    };
    window.addEventListener("pointerdown", close);
    return () => window.removeEventListener("pointerdown", close);
  }, []);
  useEffect(() => {
    if (!open) return;
    function closeOnEscape(event: KeyboardEvent) {
      if (
        event.key !== "Escape" ||
        !root.current?.contains(event.target as Node)
      )
        return;
      event.stopPropagation();
      setOpen(false);
      bell.current?.focus();
    }
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [open]);

  const unread = feed.filter((item) => !read.has(item.key)).length;
  const visibleFeed = feed.filter((item) => !read.has(item.key));
  const categories = {
    All: null,
    Lessons: ["lesson", "booking"],
    Assignments: ["assignment"],
    Resources: ["material"],
    Feedback: ["note"],
    Messages: ["message"],
    ...(audience === "coach" ? { System: ["import"] } : {}),
  };
  const kinds = categories[filter as keyof typeof categories];
  const rows = (history ? feed : visibleFeed).filter(
    (item) => !kinds || kinds.includes(item.kind),
  );
  function close() {
    setOpen(false);
    bell.current?.focus();
  }
  async function markRead(item: ActivityItem) {
    setRead((current) => new Set(current).add(item.key));
    if (!supabase) return;
    const { data: auth } = await supabase.auth.getUser();
    if (!auth.user) return;
    await supabase.from("notification_receipts").upsert(
      {
        studio_id: data.studioId,
        user_id: auth.user.id,
        event_key: item.key,
        read_at: new Date().toISOString(),
      },
      { onConflict: "user_id,event_key" },
    );
  }
  async function clearAll() {
    const items = visibleFeed;
    if (!items.length) return;
    setRead(
      (current) => new Set([...current, ...items.map((item) => item.key)]),
    );
    if (!supabase) return;
    const { data: auth } = await supabase.auth.getUser();
    if (!auth.user) return;
    const readAt = new Date().toISOString();
    await supabase.from("notification_receipts").upsert(
      items.map((item) => ({
        studio_id: data.studioId,
        user_id: auth.user!.id,
        event_key: item.key,
        read_at: readAt,
      })),
      { onConflict: "user_id,event_key" },
    );
  }

  if (!activityData) return null;
  return (
    <div className="activity-center" ref={root}>
      <button
        ref={bell}
        type="button"
        className="activity-bell"
        aria-label={`${unread} unread notifications`}
        aria-expanded={open}
        onClick={() => {
          if (!open) {
            setHistory(false);
            setFilter("All");
            if (isSupabaseConfigured) void activity.refetch();
          }
          setOpen((value) => !value);
        }}
      >
        <Bell />
        {unread > 0 && <span>{unread > 9 ? "9+" : unread}</span>}
      </button>
      {open && (
        <section className="activity-menu" aria-label="Recent activity">
          <header>
            <div>
              <h2>Notifications</h2>
              {history && <small>Recent updates from the last 30 days</small>}
            </div>
            <button
              type="button"
              aria-label="Close notifications"
              onClick={close}
            >
              <X />
            </button>
          </header>
          <div
            className="activity-filters"
            role="group"
            aria-label="Filter by activity"
          >
            {Object.keys(categories).map((category) => (
              <button
                type="button"
                key={category}
                aria-pressed={filter === category}
                onClick={() => setFilter(category)}
              >
                {category}
              </button>
            ))}
          </div>
          <div className="activity-list">
            {rows.map((item) => {
              const Icon = icons[item.kind];
              return (
                <button
                  key={item.key}
                  type="button"
                  className={`${read.has(item.key) ? "read" : "unread"} ${item.priority}`}
                  aria-label={`${item.title}. ${item.detail}`}
                  onClick={() => {
                    void markRead(item);
                    setOpen(false);
                    navigate(item.route);
                  }}
                >
                  <Icon />
                  <span>
                    <strong>{item.title}</strong>
                    <small>{item.detail}</small>
                    <time dateTime={item.occurredAt}>
                      {formatStudioDateTime(
                        item.occurredAt,
                        data.settings.timezone,
                      )}
                    </time>
                  </span>
                </button>
              );
            })}
            {!rows.length && (
              <p>
                {history || filter !== "All"
                  ? "No matching notifications."
                  : "You’re all caught up."}
              </p>
            )}
          </div>
          <footer>
            {visibleFeed.length > 0 && (
              <button type="button" onClick={() => void clearAll()}>
                Mark all as read
              </button>
            )}
            <button type="button" onClick={() => setHistory(!history)}>
              {history ? "Show unread" : "View history"}
            </button>
          </footer>
        </section>
      )}
    </div>
  );
}
