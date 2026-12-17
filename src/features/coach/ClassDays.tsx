import type { Day } from "../../domain/classDays";
export function ClassDays({
  rows,
  zone,
  onChange,
}: {
  rows: Day[];
  zone: string;
  onChange: (rows: Day[]) => void;
}) {
  const last = rows[rows.length - 1];
  return (
    <div className="full class-day-editor">
      <strong>Class schedule</strong>
      <small>One registration covers every day. Times are in {zone}.</small>
      {rows.map((row, index) => (
        <fieldset key={index}>
          <legend>Day {index + 1}</legend>
          {(["date", "start", "end"] as const).map((key) => {
            const id = "class-" + key + "-" + index;
            return (
              <label key={key} htmlFor={id}>
                {key === "date" ? "Date" : key === "start" ? "Start" : "End"}
                <input
                  id={id}
                  aria-label={"Day " + (index + 1) + " " + key}
                  type={key === "date" ? "date" : "time"}
                  required
                  value={row[key]}
                  onChange={(e) =>
                    onChange(
                      rows.map((day, i) =>
                        index === i ? { ...day, [key]: e.target.value } : day,
                      ),
                    )
                  }
                />
              </label>
            );
          })}
          {rows.length > 1 && (
            <button
              type="button"
              onClick={() => onChange(rows.filter((_, i) => i !== index))}
            >
              Remove day {index + 1}
            </button>
          )}
        </fieldset>
      ))}
      <button
        type="button"
        className="button-link"
        disabled={!last.date || rows.length >= 52}
        onClick={() => {
          const next = new Date(last.date + "T12:00:00Z");
          next.setUTCDate(next.getUTCDate() + 1);
          onChange([
            ...rows,
            { ...last, date: next.toISOString().slice(0, 10) },
          ]);
        }}
      >
        + Add day
      </button>
    </div>
  );
}
