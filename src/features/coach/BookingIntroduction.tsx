import { useState, type FormEvent } from "react";
import { Section, Toggle } from "../../components/Primitives";
import { useBookingPhoto } from "./useBookingPhoto";
import { publicIntroduction } from "../../domain/bookingPage";
import type { StudioSettings } from "../../domain/model";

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
  const image = useBookingPhoto(initial.photo, page.headshotStoragePath);
  const photo = image.preview;
  const [error, setError] = useState("");
  const [saving, setBusy] = useState(false);
  const busy = saving || image.reading;
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const upload = await image.save(studioId, isDemo);
      await onSave({
        ...page,
        showCoachIntro: shown,
        coachBio: bio.trim(),
        hideHeadshot: image.removed || (!photo && Boolean(page.hideHeadshot)),
        headshotStoragePath: upload.path,
        headshotUrl: isDemo ? upload.url : undefined,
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
      <form className="settings-form" onSubmit={submit} aria-busy={busy}>
        <div className="full">
          <Toggle
            label="Show my introduction"
            detail="Visitors see your name with the photo and bio you choose here."
            checked={shown}
            disabled={busy}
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
            onChange={image.select}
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
              onClick={image.remove}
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
            disabled={busy}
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
        {image.error && (
          <p className="full" role="alert">
            {image.error}
          </p>
        )}
        {error && (
          <p className="full" role="alert">
            {error}
          </p>
        )}
        <div className="full form-actions">
          <button className="primary" disabled={busy}>
            {image.reading ? "Reading photo…" : saving ? "Saving introduction…" : "Save introduction"}
          </button>
        </div>
      </form>
    </Section>
  );
}
