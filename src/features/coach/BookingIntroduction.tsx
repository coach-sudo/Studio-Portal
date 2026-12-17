import { useState, type FormEvent } from "react";
import { Section, Toggle } from "../../components/Primitives";
import { uploadStudioFile } from "../../data/uploads";
import { publicIntroduction } from "../../domain/bookingPage";
import type { StudioSettings } from "../../domain/model";
import { validateStudioImage } from "../../domain/settingsAssets";

export function BookingIntroduction({
  value,
  studioId,
  isDemo,
  onSave,
}: {
  value: StudioSettings;
  studioId: string;
  isDemo: boolean;
  onSave: (bookingPage: StudioSettings["bookingPage"]) => Promise<void>;
}) {
  const page = value.bookingPage;
  const initial = publicIntroduction(value);
  const [shown, setShown] = useState(page.showCoachIntro !== false);
  const [bio, setBio] = useState(initial.bio);
  const [file, setFile] = useState<File>();
  const [photo, setPhoto] = useState(initial.photo);
  const [removed, setRemoved] = useState(Boolean(page.hideHeadshot));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const upload =
        file && !isDemo
          ? await uploadStudioFile({
              studioId,
              entityType: "studio",
              visibility: "public_actor",
              file,
            })
          : undefined;
      await onSave({
        ...page,
        showCoachIntro: shown,
        coachBio: bio.trim(),
        hideHeadshot: removed,
        headshotStoragePath: removed
          ? undefined
          : (upload?.storagePath ??
            (file && isDemo ? "demo" : page.headshotStoragePath)),
        headshotUrl: isDemo ? photo : undefined,
      });
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "Could not save your introduction.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <Section title="Meet your coach" marked>
      <p className="section-intro">
        This short introduction appears below the choices on both booking pages.
        Your private portal photo stays separate.
      </p>
      <form className="settings-form" onSubmit={submit}>
        <div className="full">
          <Toggle
            label="Show my introduction"
            detail="Visitors see your name with the photo and bio you choose here."
            checked={shown}
            onChange={setShown}
          />
        </div>
        <label className="full" htmlFor="booking-photo">
          Public headshot
          <input
            type="file"
            id="booking-photo"
            accept="image/png,image/jpeg,image/webp"
            disabled={busy}
            onChange={(e) => {
              const image = e.target.files?.[0];
              if (!image) return;
              e.target.value = "";
              try {
                validateStudioImage(image);
                setBusy(true);
                const reader = new FileReader();
                reader.onload = () => {
                  setPhoto(String(reader.result));
                  setRemoved(false);
                  setFile(image);
                  setError("");
                };
                reader.onerror = () => setError("Could not read the image.");
                reader.onloadend = () => setBusy(false);
                reader.readAsDataURL(image);
              } catch (reason) {
                setError((reason as Error).message);
              }
            }}
          />
          <small>
            PNG, JPEG or WebP, up to 5 MB. A vertical portrait works best.
          </small>
        </label>
        {photo && (
          <div className="full">
            <button
              type="button"
              disabled={busy}
              className="toggle-button"
              onClick={() => {
                setPhoto(undefined);
                setFile(undefined);
                setRemoved(true);
              }}
            >
              Remove headshot
            </button>
          </div>
        )}
        <label className="full" htmlFor="booking-bio">
          Short bio
          <textarea
            id="booking-bio"
            value={bio}
            rows={5}
            maxLength={700}
            onChange={(e) => setBio(e.target.value)}
          />
          <small>
            A couple of sentences about your background and what students can
            expect is plenty.
          </small>
        </label>
        {shown && (photo || bio.trim()) && (
          <div className="full booking-introduction">
            {photo && (
              <img
                src={photo}
                alt="Public headshot preview"
                width={120}
                height={150}
              />
            )}
            <div>
              <span className="eyebrow">Meet your coach</span>
              <h3>{value.coachName || value.studioName}</h3>
              <p>{bio}</p>
            </div>
          </div>
        )}
        {error && (
          <p className="full" role="alert">
            {error}
          </p>
        )}
        <div className="full form-actions">
          <button className="primary" disabled={busy}>
            {busy ? "Please wait…" : "Save introduction"}
          </button>
        </div>
      </form>
    </Section>
  );
}
