import { useState, useRef, useLayoutEffect, type ReactNode } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Camera,
  ChevronRight,
  Clapperboard,
  ContactRound,
  FileText,
  LayoutTemplate,
  NotebookPen,
} from "lucide-react";
import { WritingArea } from "./WritingArea";
import { Drawer, Status } from "./Primitives";
import { ActorProfilePreview } from "./ActorProfilePreview";
import {
  readActorLayout,
  moveActorSection,
  type ActorSectionId,
} from "../domain/actorLayout";
import { useUnsavedWorkspaceChanges } from "../hooks/useWorkspaceLocation";
import type { StudioSnapshot as Snapshot, ActorProfile } from "../domain/model";
const sections = [
  {
    id: "identity",
    title: "Identity & headshot",
    summary: "Name, headline and primary photo",
    icon: Camera,
  },
  {
    id: "bio",
    title: "Biography",
    summary: "Your story, training and focus",
    icon: NotebookPen,
  },
  {
    id: "credits",
    title: "Credits & experience",
    summary: "Roles, skills and professional details",
    icon: Clapperboard,
  },
  {
    id: "media",
    title: "Media & résumé",
    summary: "Headshots, reels and documents",
    icon: FileText,
  },
  {
    id: "appearance",
    title: "Appearance",
    summary: "Layout, accents and section order",
    icon: LayoutTemplate,
  },
  {
    id: "privacy",
    title: "Contact & privacy",
    summary: "What visitors can see",
    icon: ContactRound,
  },
] as const;
type BuilderSection = (typeof sections)[number]["id"];
type BuilderStage = "build" | "preview" | "review";

type ActorPortfolioDraft = NonNullable<ActorProfile["draftContent"]>;
import "../features/student/ActorBuilder.css";
export function ActorBuilder({
  profile,
  onClose,
  onSave,
  materials,
  studioName,
  logoUrl,
  mediaWorkspace,
}: {
  profile: Snapshot["actorProfiles"][number];
  onClose: () => void;
  onSave: (
    name: string,
    bio: string,
    portfolio: ActorPortfolioDraft,
    submit: boolean,
  ) => Promise<void>;
  materials: Snapshot["materials"];
  studioName: string;
  logoUrl?: string;
  mediaWorkspace?: ReactNode;
}) {
  const [name, setName] = useState(profile.displayName);
  const [bio, setBio] = useState(profile.bio);
  const [portfolio, setPortfolio] = useState({
    presentation: readActorLayout(profile.draftContent?.presentation),
    credits: profile.draftContent?.credits || "",
    skills: profile.draftContent?.skills || "",
    profileLabel: profile.draftContent?.profileLabel || "",
    headline: profile.draftContent?.headline || "",
    unionStatus: profile.draftContent?.unionStatus || "Non-union",
    location: profile.draftContent?.location || "",
    playingAge: profile.draftContent?.playingAge || "",
    height: profile.draftContent?.height || "",
    eyeColor: profile.draftContent?.eyeColor || "",
    hairColor: profile.draftContent?.hairColor || "",
    website: profile.draftContent?.website || "",
    representation: profile.draftContent?.representation || "",
    accentColor: profile.draftContent?.accentColor || "#c46b56",
    contactEmail: profile.draftContent?.contactEmail || "",
    contactPhone: profile.draftContent?.contactPhone || "",
    showEmail: Boolean(profile.draftContent?.showEmail),
    showPhone: Boolean(profile.draftContent?.showPhone),
    primaryHeadshotMaterialId:
      profile.draftContent?.primaryHeadshotMaterialId || "",
  });
  const [stage, setStage] = useState<BuilderStage>("build");
  const [selected, setSelected] = useState<BuilderSection | null>(null);
  const [viewport, setViewport] = useState<"desktop" | "mobile">("desktop");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const layout = useRef<HTMLDivElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const saving = useRef(false);
  const initial = useRef(JSON.stringify({ name, bio, portfolio }));
  const changed = initial.current !== JSON.stringify({ name, bio, portfolio });
  const confirmDiscard = useUnsavedWorkspaceChanges(changed);
  const heading = useRef<HTMLHeadingElement>(null);
  const focusWorkspace = useRef(false);
  const selectedSection = sections.find(({ id }) => id === selected);
  const selectedHeadshot = materials.find(
    ({ id }) => id === portfolio.primaryHeadshotMaterialId,
  );
  const visibleHeadshots = materials.filter(
    (material) =>
      material.approvalStatus === "approved" &&
      material.publicEmbed &&
      material.externalUrl &&
      (material.mediaKind === "image" ||
        material.mimeType?.startsWith("image/")),
  );
  const previewHeadshot =
    visibleHeadshots.find((material) => material.id === selectedHeadshot?.id) ??
    visibleHeadshots.find((material) =>
      material.category.toLowerCase().includes("headshot"),
    ) ??
    visibleHeadshots[0];
  const draftStatus = profile.draftStatus ?? profile.status;
  useLayoutEffect(() => {
    if (!focusWorkspace.current) return;
    if (layout.current) layout.current.scrollTop = 0;
    heading.current?.focus({ preventScroll: true });
    focusWorkspace.current = false;
  }, [stage, selected]);

  const chooseStage = (next: BuilderStage) => {
    if (saving.current || next === stage) return;
    focusWorkspace.current = true;
    setStage(next);
  };
  const chooseSection = (id: BuilderSection | null) => {
    if (selected === id) return;
    focusWorkspace.current = true;
    setSelected(id);
  };
  const close = () => {
    if (!saving.current && confirmDiscard()) onClose();
  };
  const move = (id: ActorSectionId, to: number) =>
    setPortfolio((p) => ({
      ...p,
      presentation: {
        ...p.presentation,
        sections: moveActorSection(p.presentation.sections, id, to),
      },
    }));
  const save = async (submit: boolean) => {
    if (saving.current) return;
    const invalid = form.current?.querySelector<
      HTMLInputElement | HTMLTextAreaElement
    >("input:invalid, textarea:invalid, select:invalid");
    if (invalid || !name.trim() || !bio.trim()) {
      const section = invalid?.closest<HTMLElement>("[data-actor-section]")
        ?.dataset.actorSection as BuilderSection | undefined;
      chooseSection(section ?? (!name.trim() ? "identity" : "bio"));
      chooseStage("build");
      setError(
        invalid?.validationMessage ||
          "Enter a display name and biography before saving.",
      );
      return;
    }
    saving.current = true;
    setBusy(true);
    setError("");
    try {
      await onSave(name, bio, portfolio, submit);
      initial.current = JSON.stringify({ name, bio, portfolio });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Draft could not be saved.");
    } finally {
      saving.current = false;
      setBusy(false);
    }
  };

  return (
    <Drawer
      title="My Actor Page"
      className="actor-builder-dialog"
      onClose={close}
    >
      <div
        className="actor-builder-layout"
        ref={layout}
        data-editor-view={stage}
      >
        <nav className="actor-builder-stages" aria-label="Actor builder stage">
          {(["build", "preview", "review"] as const).map((item) => (
            <button
              key={item}
              type="button"
              aria-current={stage === item ? "step" : undefined}
              disabled={busy}
              onClick={() => chooseStage(item)}
            >
              {item === "build"
                ? "Build"
                : item === "preview"
                  ? "Preview"
                  : "Review"}
            </button>
          ))}
          <Status>
            {draftStatus === "review_requested"
              ? "In review"
              : draftStatus.replaceAll("_", " ")}
          </Status>
        </nav>
        {error && (
          <p role="alert" className="actor-builder-error">
            {error}
          </p>
        )}
        <div className="actor-build-shell" hidden={stage !== "build"}>
          <nav
            className="actor-builder-sections"
            aria-label="Build your page"
            data-has-selection={!!selected}
          >
            <h2
              ref={!selected && stage === "build" ? heading : undefined}
              tabIndex={-1}
            >
              Build your page
            </h2>
            {sections.map(({ id, title, summary, icon: Icon }) => (
              <button
                key={id}
                type="button"
                aria-pressed={selected === id}
                disabled={busy}
                onClick={() => chooseSection(id)}
              >
                <span className="actor-builder-section-icon">
                  <Icon size={19} aria-hidden="true" />
                </span>
                <span className="actor-builder-section-label">
                  <strong>{title}</strong>
                  <small>{summary}</small>
                </span>
                <ChevronRight size={18} aria-hidden="true" />
              </button>
            ))}
          </nav>
          <aside
            className="actor-builder-overview-preview"
            aria-label="Private draft summary"
          >
            <div className="actor-builder-preview-heading">
              <h2>Draft preview</h2>
              <button type="button" onClick={() => chooseStage("preview")}>
                Open full preview <ArrowRight size={16} aria-hidden="true" />
              </button>
            </div>
            <div className="actor-builder-portrait-card">
              <span>Private draft</span>
              {previewHeadshot ? (
                <img src={previewHeadshot.externalUrl} alt="" />
              ) : null}
              <strong>{name || "Display name"}</strong>
              {portfolio.headline && <small>{portfolio.headline}</small>}
              {bio && <p>{bio}</p>}
            </div>
          </aside>
          <section className="actor-builder-workspace" hidden={!selected}>
            <div className="actor-builder-section-heading">
              <button type="button" onClick={() => chooseSection(null)}>
                <ArrowLeft size={16} aria-hidden="true" /> All sections
              </button>
              <h2
                ref={selected && stage === "build" ? heading : undefined}
                tabIndex={-1}
              >
                {selectedSection?.title}
              </h2>
            </div>
            <form
              ref={form}
              className="workflow-form"
              noValidate
              onSubmit={(event) => event.preventDefault()}
            >
              <div
                className="actor-builder-fields"
                data-actor-section="identity"
                hidden={selected !== "identity"}
              >
                <label className="full">
                  Display name
                  <input
                    required
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                  />
                </label>
                <label className="full">
                  Short header label
                  <input
                    value={portfolio.profileLabel}
                    onChange={(event) =>
                      setPortfolio({
                        ...portfolio,
                        profileLabel: event.target.value,
                      })
                    }
                    maxLength={80}
                    placeholder="Optional — e.g. Actor · Voice artist"
                  />
                  <small>Leave blank to show no label above your name.</small>
                </label>
                <label className="full">
                  Professional headline
                  <input
                    value={portfolio.headline}
                    onChange={(event) =>
                      setPortfolio({
                        ...portfolio,
                        headline: event.target.value,
                      })
                    }
                    placeholder="Actor · Singer · Teaching artist"
                  />
                </label>
                <label>
                  Union status
                  <select
                    value={portfolio.unionStatus}
                    onChange={(event) =>
                      setPortfolio({
                        ...portfolio,
                        unionStatus: event.target.value,
                      })
                    }
                  >
                    <option>Non-union</option>
                    <option>SAG-AFTRA Eligible</option>
                    <option>SAG-AFTRA</option>
                    <option>AEA Candidate</option>
                    <option>AEA</option>
                    <option>Other</option>
                  </select>
                </label>
                <label className="full">
                  Main headshot
                  <select
                    value={portfolio.primaryHeadshotMaterialId}
                    onChange={(event) =>
                      setPortfolio({
                        ...portfolio,
                        primaryHeadshotMaterialId: event.target.value,
                      })
                    }
                  >
                    <option value="">Use first approved headshot</option>
                    {materials
                      .filter(
                        (m) =>
                          m.approvalStatus === "approved" &&
                          m.publicEmbed &&
                          (m.mediaKind === "image" ||
                            m.mimeType?.startsWith("image/")),
                      )
                      .map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.title}
                        </option>
                      ))}
                  </select>
                  <small>
                    All other approved photos appear in the gallery.
                  </small>
                </label>
              </div>
              <div
                className="actor-builder-fields"
                data-actor-section="bio"
                hidden={selected !== "bio"}
              >
                <label className="full">
                  Bio
                  <WritingArea
                    writingSize="long"
                    required
                    value={bio}
                    onChange={(event) => setBio(event.target.value)}
                  />
                </label>
              </div>
              <div
                className="actor-builder-fields"
                data-actor-section="credits"
                hidden={selected !== "credits"}
              >
                <label>
                  Base location
                  <input
                    value={portfolio.location}
                    onChange={(event) =>
                      setPortfolio({
                        ...portfolio,
                        location: event.target.value,
                      })
                    }
                    placeholder="New York, NY"
                  />
                </label>
                <label>
                  Playing age
                  <input
                    value={portfolio.playingAge}
                    onChange={(event) =>
                      setPortfolio({
                        ...portfolio,
                        playingAge: event.target.value,
                      })
                    }
                    placeholder="18–25"
                  />
                </label>
                <label>
                  Height
                  <input
                    value={portfolio.height}
                    onChange={(event) =>
                      setPortfolio({ ...portfolio, height: event.target.value })
                    }
                    placeholder={`5' 8\"`}
                  />
                </label>
                <label>
                  Eye color
                  <input
                    value={portfolio.eyeColor}
                    onChange={(event) =>
                      setPortfolio({
                        ...portfolio,
                        eyeColor: event.target.value,
                      })
                    }
                  />
                </label>
                <label>
                  Hair color
                  <input
                    value={portfolio.hairColor}
                    onChange={(event) =>
                      setPortfolio({
                        ...portfolio,
                        hairColor: event.target.value,
                      })
                    }
                  />
                </label>
                <label>
                  Representation
                  <input
                    value={portfolio.representation}
                    onChange={(event) =>
                      setPortfolio({
                        ...portfolio,
                        representation: event.target.value,
                      })
                    }
                  />
                </label>
                <label className="full">
                  Résumé / credits
                  <WritingArea
                    writingSize="long"
                    value={portfolio.credits}
                    onChange={(e) =>
                      setPortfolio({ ...portfolio, credits: e.target.value })
                    }
                  />
                </label>
                <label className="full">
                  Skills
                  <WritingArea
                    value={portfolio.skills}
                    onChange={(e) =>
                      setPortfolio({ ...portfolio, skills: e.target.value })
                    }
                  />
                </label>
              </div>
              <div
                className="actor-builder-fields"
                data-actor-section="appearance"
                hidden={selected !== "appearance"}
              >
                <label className="full">
                  Layout
                  <select
                    value={portfolio.presentation.layout}
                    onChange={(e) =>
                      setPortfolio({
                        ...portfolio,
                        presentation: {
                          ...portfolio.presentation,
                          layout: e.target.value as "classic" | "spotlight",
                        },
                      })
                    }
                  >
                    <option value="classic">Classic</option>
                    <option value="spotlight">Spotlight</option>
                  </select>
                </label>
                <fieldset className="full actor-section-order">
                  <legend>Page sections</legend>
                  <p>
                    Identity and studio attribution stay fixed. Only approved,
                    public media appears in the preview.
                  </p>
                  {portfolio.presentation.sections.map((id, index) => (
                    <div
                      key={id}
                      draggable
                      onDragStart={(e) =>
                        e.dataTransfer.setData(
                          "application/x-actor-section",
                          id,
                        )
                      }
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={(e) => {
                        e.preventDefault();
                        const from = e.dataTransfer.getData(
                          "application/x-actor-section",
                        ) as ActorSectionId;
                        if (portfolio.presentation.sections.includes(from))
                          move(from, index);
                      }}
                    >
                      <strong>{id}</strong>
                      <button
                        type="button"
                        disabled={index === 0}
                        aria-label={`Move ${id} up`}
                        onClick={() => move(id, index - 1)}
                      >
                        Move up
                      </button>
                      <button
                        type="button"
                        disabled={index === 4}
                        aria-label={`Move ${id} down`}
                        onClick={() => move(id, index + 1)}
                      >
                        Move down
                      </button>
                    </div>
                  ))}
                </fieldset>
                <label>
                  Personal accent color
                  <input
                    type="color"
                    value={portfolio.accentColor}
                    onChange={(event) =>
                      setPortfolio({
                        ...portfolio,
                        accentColor: event.target.value,
                      })
                    }
                  />
                </label>
              </div>
              <div
                className="actor-builder-fields"
                data-actor-section="privacy"
                hidden={selected !== "privacy"}
              >
                <label className="full">
                  Professional website
                  <input
                    type="url"
                    value={portfolio.website}
                    onChange={(event) =>
                      setPortfolio({
                        ...portfolio,
                        website: event.target.value,
                      })
                    }
                    placeholder="https://…"
                  />
                </label>
                <label>
                  Public email
                  <input
                    type="email"
                    value={portfolio.contactEmail}
                    onChange={(event) =>
                      setPortfolio({
                        ...portfolio,
                        contactEmail: event.target.value,
                      })
                    }
                  />
                </label>
                <label>
                  Public phone
                  <input
                    type="tel"
                    value={portfolio.contactPhone}
                    onChange={(event) =>
                      setPortfolio({
                        ...portfolio,
                        contactPhone: event.target.value,
                      })
                    }
                  />
                </label>
                <label className="check-row">
                  <input
                    type="checkbox"
                    checked={portfolio.showEmail}
                    onChange={(event) =>
                      setPortfolio({
                        ...portfolio,
                        showEmail: event.target.checked,
                      })
                    }
                  />
                  Show Email button
                </label>
                <label className="check-row">
                  <input
                    type="checkbox"
                    checked={portfolio.showPhone}
                    onChange={(event) =>
                      setPortfolio({
                        ...portfolio,
                        showPhone: event.target.checked,
                      })
                    }
                  />
                  Show Call button
                </label>
              </div>
            </form>
            {selected === "media" && mediaWorkspace}
          </section>
        </div>
        {stage === "preview" && (
          <>
            <div className="actor-stage-heading">
              <button type="button" onClick={() => chooseStage("build")}>
                Back to Edit
              </button>
              <h2 ref={heading} tabIndex={-1}>
                Private preview
              </h2>
            </div>
            <aside className="actor-builder-preview">
              <div className="form-actions actor-builder-viewport-controls">
                <button
                  type="button"
                  aria-pressed={viewport === "desktop"}
                  onClick={() => setViewport("desktop")}
                >
                  Desktop preview
                </button>
                <button
                  type="button"
                  aria-pressed={viewport === "mobile"}
                  onClick={() => setViewport("mobile")}
                >
                  Mobile preview
                </button>
              </div>
              <div className={`actor-builder-viewport ${viewport}`}>
                <ActorProfilePreview
                  profile={{
                    ...profile,
                    displayName: name,
                    bio,
                    draftContent: portfolio,
                  }}
                  materials={materials}
                  studioName={studioName}
                  logoUrl={logoUrl}
                />
              </div>
            </aside>
          </>
        )}
        {stage === "review" && (
          <section
            className="actor-builder-review"
            aria-labelledby="actor-review-title"
          >
            <button type="button" onClick={() => chooseStage("build")}>
              Back to Build
            </button>
            <h2 id="actor-review-title" ref={heading} tabIndex={-1}>
              Review your Actor Page
            </h2>
            <div className="actor-review-status">
              <Status tone="warn">Private draft</Status>
              {profile.publishedRevisionId && (
                <Status tone="good">Public page live</Status>
              )}
            </div>
            <p>
              {profile.publishedRevisionId
                ? "The current public page stays live during review."
                : "This draft is private. Only an approved, published revision is public."}
            </p>
            <dl>
              <div>
                <dt>Display name</dt>
                <dd>{name || "Missing"}</dd>
              </div>
              <div>
                <dt>Headshot</dt>
                <dd>
                  {selectedHeadshot?.title ||
                    "First approved headshot, if available"}
                </dd>
              </div>
              <div>
                <dt>Biography</dt>
                <dd className="actor-review-writing">{bio || "Missing"}</dd>
              </div>
              <div>
                <dt>Credits</dt>
                <dd className="actor-review-writing">
                  {portfolio.credits || "None entered"}
                </dd>
              </div>
              <div>
                <dt>Portfolio sections</dt>
                <dd>{portfolio.presentation.sections.join(" · ")}</dd>
              </div>
              <div>
                <dt>Public contact requested</dt>
                <dd>
                  {[
                    portfolio.showEmail && portfolio.contactEmail,
                    portfolio.showPhone && portfolio.contactPhone,
                  ]
                    .filter(Boolean)
                    .join(" · ") || "None"}
                </dd>
              </div>
            </dl>
            <p>
              Your coach reviews the page and any media or consent requirements
              before publication.
            </p>
          </section>
        )}
      </div>
      <footer className="actor-builder-actions">
        <span role="status">
          {busy
            ? "Saving…"
            : changed
              ? "Unsaved changes"
              : "No unsaved changes"}
        </span>
        <div className="form-actions">
          <button
            type="button"
            disabled={busy}
            onClick={() => void save(false)}
          >
            Save draft
          </button>
          {stage === "review" ? (
            <button
              type="button"
              className="primary"
              disabled={busy}
              onClick={() => void save(true)}
            >
              Submit for coach review
            </button>
          ) : (
            <button
              type="button"
              className="primary"
              disabled={busy}
              onClick={() =>
                chooseStage(stage === "build" ? "preview" : "review")
              }
            >
              {stage === "build" ? "Preview page" : "Review submission"}
            </button>
          )}
        </div>
      </footer>
    </Drawer>
  );
}
