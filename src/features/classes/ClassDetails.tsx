import { MapPin, Navigation, FolderOpen } from "lucide-react";
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { FileDrop, SharedFiles } from "../../components/SharedFiles";
import { uploadShares } from "../../data/sharedFiles";
import { Section } from "../../components/Primitives";
import type { Classroom, ServiceOffering } from "../../domain/model";
import { supabase } from "../../lib/supabase";
import { invalidateStudioDomains } from "../../hooks/useStudio";
import { useStudioStore } from "../../state/StudioStore";
import "./ClassDetails.css";

export function ClassDetails({
  offering,
  coach,
  demo,
  inPerson,
  location,
}: {
  offering: ServiceOffering;
  coach: boolean;
  demo: boolean;
  inPerson: boolean;
  location?: string;
}) {
  const client = useQueryClient(),
    store = useStudioStore();
  const info = offering.classroom ?? {};
  const [description, setDescription] = useState("");
  const [draft, setDraft] = useState<Classroom>();
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [baseVersion, setBaseVersion] = useState(offering.version);
  async function save(details: Classroom, uploads: File[]) {
    if (busy || !coach) return;
    setBusy(true);
    setMessage("");
    try {
      const classroom = {
        ...details,
        files: [
          ...(details.files ?? []),
          ...(await uploadShares(uploads, offering.studioId, demo)),
        ],
      };
      const version = draft ? baseVersion : offering.version;
      if (demo) {
        store.transact((data) => {
          const row = data.serviceOfferings.find((o) => o.id === offering.id)!;
          if (draft) row.description = description;
          row.classroom = classroom;
          row.version++;
        });
      } else {
        if (!supabase) throw Error("Sign in to edit the classroom.");
        const { error, data } = await supabase
          .from("service_offerings")
          .update({
            classroom,
            ...(draft ? { description } : {}),
            version: version + 1,
            updated_at: new Date().toISOString(),
          })
          .eq("id", offering.id)
          .eq("version", version)
          .select("id")
          .maybeSingle();
        if (error)
          throw Error("Could not save class information. Please retry.");
        if (!data)
          throw Error("Class information changed. Refresh and try again.");
        await invalidateStudioDomains(client, [
          "lessons",
          "booking",
          "messaging",
        ]);
      }
      setDraft(undefined);
      setFiles([]);
      setMessage("Classroom updated.");
    } catch (e) {
      setMessage(
        e instanceof Error ? e.message : "Changes could not be saved.",
      );
    } finally {
      setBusy(false);
    }
  }
  const fields = [
    ["welcome", "Welcome and class plan"],
    ["preparation", "What to bring or prepare"],
    ["venue", "Venue and room"],
    ["address", "Street address, city and postal code"],
    ["arrival", "Arrival, parking and accessibility"],
  ] as const;
  return (
    <>
      <Section
        title="About this class"
        marked
        aside={
          coach && !draft ? (
            <button
              disabled={busy}
              onClick={() => {
                setBaseVersion(offering.version);
                setDescription(offering.description ?? "");
                setDraft(info);
                setMessage("");
              }}
            >
              Edit class guide
            </button>
          ) : undefined
        }
      >
        {draft ? (
          <form
            className="class-assignment-form"
            onSubmit={(e) => {
              e.preventDefault();
              void save(draft, []);
            }}
          >
            <label className="full" htmlFor="class-description">
              Classroom overview for registered students
              <textarea
                id="class-description"
                maxLength={4000}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
            </label>
            <p className="full">
              The fields below are visible to registered students and their
              linked guardians. An address adds a Google Maps link.
            </p>
            {fields.map(([key, label]) =>
              key === "venue" || key === "address" ? (
                <label htmlFor={key} key={key} className="full">
                  {label}
                  <input
                    id={key}
                    maxLength={300}
                    value={draft[key] ?? ""}
                    onChange={(e) =>
                      setDraft({ ...draft, [key]: e.target.value })
                    }
                  />
                </label>
              ) : (
                <label htmlFor={key} key={key} className="full">
                  {label}
                  <textarea
                    id={key}
                    rows={3}
                    maxLength={4000}
                    value={draft[key] ?? ""}
                    onChange={(e) =>
                      setDraft({ ...draft, [key]: e.target.value })
                    }
                  />
                </label>
              ),
            )}
            <button
              type="button"
              disabled={busy}
              onClick={() => setDraft(undefined)}
            >
              Cancel
            </button>
            <button className="primary" disabled={busy}>
              {busy ? "Saving…" : "Save guide"}
            </button>
          </form>
        ) : (
          <>
            <div className="class-guide">
              <div>
                <p>
                  {offering.description ||
                    (!info.welcome &&
                      "Your coach will share the class plan here.")}
                </p>
                {info.welcome && <p>{info.welcome}</p>}
                {info.preparation && (
                  <>
                    <h3>Before class</h3>
                    <p>{info.preparation}</p>
                  </>
                )}
              </div>
              {(inPerson || info.venue || info.address || info.arrival) && (
                <aside className="class-venue">
                  <span>
                    <MapPin /> In person
                  </span>
                  <h3>{info.venue || location || "Venue to be confirmed"}</h3>
                  {info.address?.trim() && <p>{info.address}</p>}
                  {info.arrival && <p>{info.arrival}</p>}
                  {info.address?.trim() && (
                    <a
                      className="button-link"
                      target="_blank"
                      rel="noreferrer"
                      href={
                        "https://www.google.com/maps/search/?api=1&query=" +
                        encodeURIComponent(info.address.trim())
                      }
                    >
                      <Navigation />
                      Open in Maps
                    </a>
                  )}
                </aside>
              )}
            </div>
          </>
        )}
        {message && <p role="status">{message}</p>}
      </Section>
      <Section title="Class materials">
        <SharedFiles
          demo={demo}
          files={info.files}
          remove={
            coach && !busy && !draft
              ? (path) =>
                  void save(
                    {
                      ...info,
                      files: info.files?.filter((f) => f.path !== path),
                    },
                    [],
                  )
              : undefined
          }
        />
        {coach ? (
          <>
            <FileDrop
              files={files}
              onChange={setFiles}
              disabled={busy || !!draft}
            />
            {files.length > 0 && (
              <button
                className="primary"
                disabled={busy || !!draft}
                onClick={() => void save(info, files)}
              >
                {busy ? "Sharing…" : "Share with class"}
              </button>
            )}
          </>
        ) : (
          !info.files?.length && (
            <p>
              <FolderOpen /> No files shared yet.
            </p>
          )
        )}
      </Section>
    </>
  );
}
