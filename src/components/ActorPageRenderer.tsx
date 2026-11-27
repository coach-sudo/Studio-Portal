import { ArrowLeft, FileText, Mail, MapPin, Phone } from "lucide-react";
import { useEffect } from "react";
import { readActorLayout, type ActorLayout } from "../domain/actorLayout";
import { Link } from "react-router-dom";
import { applyStudioBranding } from "../lib/branding";
import "../features/public/PublicActorPage.css";
import "../styles/booking.css";
import { actorEmbedUrl } from "../security/actorEmbed";
type ActorMaterial = {
  id: string;
  title: string;
  category: string;
  caption?: string;
  url: string;
  mime_type?: string;
  media_kind?: "image" | "video" | "audio" | "document" | "link";
};
export interface PublicActor {
  studio: {
    name: string;
    branding: {
      primaryColor?: string;
      secondaryColor?: string;
      accentColor?: string;
      surfaceColor?: string;
      logoUrl?: string;
    };
    websiteUrl?: string;
    actorCta?: { label: string; url: string };
  };
  displayName: string;
  bio: string;
  focusArea?: string;
  profileLabel?: string;
  headline?: string;
  unionStatus?: string;
  location?: string;
  playingAge?: string;
  height?: string;
  eyeColor?: string;
  hairColor?: string;
  website?: string;
  representation?: string;
  accentColor?: string;
  contactEmail?: string;
  contactPhone?: string;
  showEmail?: boolean;
  showPhone?: boolean;
  primaryHeadshotMaterialId?: string;
  presentation?: ActorLayout;
  credits?: string;
  skills?: string;
  materials: ActorMaterial[];
}
function ActorMedia({ item }: { item: ActorMaterial }) {
  const embed = actorEmbedUrl(item.url);
  const kind =
    item.media_kind ||
    (item.mime_type?.startsWith("image/")
      ? "image"
      : item.mime_type?.startsWith("video/")
        ? "video"
        : item.mime_type?.startsWith("audio/")
          ? "audio"
          : "document");
  return (
    <article className={`actor-media-card actor-media-${kind}`}>
      {kind === "image" ? (
        <img
          src={item.url}
          alt={item.caption || item.title}
          loading="lazy"
          decoding="async"
        />
      ) : kind === "video" ? (
        <video
          src={item.url}
          controls
          preload="metadata"
          aria-label={item.title}
        />
      ) : kind === "audio" ? (
        <audio src={item.url} controls aria-label={item.title} />
      ) : embed ? (
        <iframe
          src={embed}
          title={item.title}
          loading="lazy"
          allow="fullscreen; picture-in-picture"
          allowFullScreen
        />
      ) : item.mime_type === "application/pdf" ||
        /\.pdf(?:$|\?)/i.test(item.url) ? (
        <div className="actor-document-preview">
          <iframe
            src={`${item.url}#toolbar=0&navpanes=0`}
            title={`${item.title} preview`}
            loading="lazy"
          />
          <a href={item.url} target="_blank" rel="noreferrer">
            <FileText />
            View or download résumé
          </a>
        </div>
      ) : (
        <a href={item.url} target="_blank" rel="noreferrer">
          <FileText />
          Open {item.title}
        </a>
      )}
      <div>
        <strong>{item.title}</strong>
        <small>{item.caption || item.category}</small>
      </div>
    </article>
  );
}

export function ActorPageContent({
  actor,
  loading = false,
  preview = false,
}: {
  actor?: PublicActor;
  loading?: boolean;
  preview?: boolean;
}) {
  useEffect(() => {
    if (!actor || preview) return;
    const b = actor.studio.branding,
      root = document.documentElement;
    document.title = `${actor.displayName} — ${actor.studio.name} · Coach’D`;
    applyStudioBranding(b);
    if (actor.accentColor)
      root.style.setProperty("--actor-accent", actor.accentColor);
  }, [actor, preview]);
  if (loading) return <div className="loading">Opening actor page…</div>;
  if (!actor)
    return (
      <main className="public-empty">
        <div className="wordmark">Studio Portal</div>
        <h1>Actor page unavailable</h1>
        <p>This profile is not currently published.</p>
        <Link to="/">
          <ArrowLeft />
          Studio portal
        </Link>
      </main>
    );
  const imageMaterials = actor.materials.filter(
    (item) =>
      item.media_kind === "image" || item.mime_type?.startsWith("image/"),
  );
  const headshot =
    imageMaterials.find(
      (item) => item.id === actor.primaryHeadshotMaterialId,
    ) ||
    imageMaterials.find((item) =>
      item.category.toLowerCase().includes("headshot"),
    ) ||
    imageMaterials[0];
  const gallery = imageMaterials.filter((item) => item.id !== headshot?.id);
  const reel = actor.materials.filter(
    (item) =>
      item.id !== headshot?.id &&
      (item.media_kind === "video" ||
        /(reel|performance|clip)/i.test(item.category)),
  );
  const documents = actor.materials.filter(
    (item) =>
      item.id !== headshot?.id &&
      !gallery.some((photo) => photo.id === item.id) &&
      !reel.some((video) => video.id === item.id),
  );
  const legacySections = [
    {
      key: "gallery",
      title: "Gallery",
      items: gallery,
      className: "actor-gallery",
    },
    { key: "reel", title: "Reel & performance", items: reel, className: "" },
    {
      key: "documents",
      title: "Résumé & selected work",
      items: documents,
      className: "actor-documents",
    },
  ].filter((section) => section.items.length > 0);
  const layout = readActorLayout(actor.presentation);
  const candidates: Record<
    string,
    {
      key: string;
      title: string;
      items: ActorMaterial[];
      className: string;
      body?: string;
    }
  > = {
    biography: {
      key: "biography",
      title: "Biography",
      items: [],
      className: "",
      body: actor.bio,
    },
    headshots: {
      key: "headshots",
      title: "Headshots",
      items: gallery,
      className: "actor-gallery",
    },
    credits: {
      key: "credits",
      title: "Résumé & credits",
      items: documents.filter((d) => d.media_kind !== "audio"),
      className: "actor-documents",
      body: actor.credits,
    },
    skills: {
      key: "skills",
      title: "Skills",
      items: [],
      className: "",
      body: actor.skills,
    },
    media: {
      key: "media",
      title: "Reel & media",
      items: [...reel, ...documents.filter((d) => d.media_kind === "audio")],
      className: "",
    },
  };
  const sections: (typeof candidates)[string][] = actor.presentation
    ? layout.sections
        .map((id) => candidates[id])
        .filter((s) => s.items.length || s.body)
    : legacySections;
  const heroBiography =
    !actor.presentation || layout.sections[0] === "biography";
  return (
    <main
      className={`actor-public actor-layout-${layout.layout} ${preview ? "actor-render-preview" : "actor-portfolio"}`}
    >
      <header className="actor-public-kicker">
        {preview ? (
          <span>{actor.displayName} · Actor</span>
        ) : (
          <>
            <span className="actor-portfolio-studio">{actor.studio.name}</span>
            {sections.length > 0 && (
              <nav aria-label="Portfolio sections">
                {sections.map(({ key, title }) => (
                  <a key={key} href={`#portfolio-${key}`}>
                    {title}
                  </a>
                ))}
              </nav>
            )}
          </>
        )}
      </header>
      <article
        className={`actor-public-hero ${headshot ? "" : "actor-public-hero-sparse"}`}
        id={
          !preview && heroBiography && actor.bio
            ? "portfolio-biography"
            : undefined
        }
      >
        {headshot ? (
          <img
            className="actor-headshot"
            src={headshot.url}
            alt={`${actor.displayName} headshot`}
            fetchPriority="high"
          />
        ) : (
          <div className="actor-monogram">
            {actor.displayName
              .split(" ")
              .map((part) => part[0])
              .join("")}
          </div>
        )}
        <div className="actor-public-intro">
          {actor.profileLabel && (
            <span className="actor-eyebrow">{actor.profileLabel}</span>
          )}
          <h1>{actor.displayName}</h1>
          {actor.headline && <h2>{actor.headline}</h2>}
          {(actor.showPhone || actor.showEmail) && (
            <div className="actor-contact-actions">
              {actor.showPhone && actor.contactPhone && (
                <a href={`tel:${actor.contactPhone}`}>
                  <Phone />
                  Call
                </a>
              )}
              {actor.showEmail && actor.contactEmail && (
                <a href={`mailto:${actor.contactEmail}`}>
                  <Mail />
                  Email
                </a>
              )}
            </div>
          )}
          {heroBiography && actor.bio && (
            <p className="actor-hero-biography">{actor.bio}</p>
          )}
          {actor.location && (
            <span>
              <MapPin />
              {actor.location}
            </span>
          )}
          <dl className="actor-stats">
            {actor.unionStatus && (
              <div>
                <dt>Union</dt>
                <dd>{actor.unionStatus}</dd>
              </div>
            )}
            {actor.playingAge && (
              <div>
                <dt>Playing age</dt>
                <dd>{actor.playingAge}</dd>
              </div>
            )}
            {actor.height && (
              <div>
                <dt>Height</dt>
                <dd>{actor.height}</dd>
              </div>
            )}
            {actor.eyeColor && (
              <div>
                <dt>Eyes</dt>
                <dd>{actor.eyeColor}</dd>
              </div>
            )}
            {actor.hairColor && (
              <div>
                <dt>Hair</dt>
                <dd>{actor.hairColor}</dd>
              </div>
            )}
            {actor.representation && (
              <div>
                <dt>Representation</dt>
                <dd>{actor.representation}</dd>
              </div>
            )}
          </dl>
          {actor.website && (
            <a
              className="actor-website"
              href={actor.website}
              target="_blank"
              rel="noreferrer"
            >
              Official website
            </a>
          )}
        </div>
      </article>
      {sections
        .filter((section) => section.key !== "biography" || !heroBiography)
        .map((section) => (
          <section
            key={section.key}
            id={preview ? undefined : `portfolio-${section.key}`}
            className={`actor-public-section ${section.key === "reel" ? "actor-reel-section" : ""}`}
          >
            <div className="actor-section-heading">
              <h2>{section.title}</h2>
            </div>
            <div className={`actor-media-grid ${section.className}`}>
              {section.key === "credits" && section.body ? (
                <ul className="actor-credit-list">
                  {section.body
                    .split(/\r?\n/)
                    .map((line, index) =>
                      line.trim() ? <li key={index}>{line}</li> : null,
                    )}
                </ul>
              ) : (
                section.body && (
                  <p className="actor-section-prose">{section.body}</p>
                )
              )}
              {section.items.map((item) => (
                <ActorMedia key={item.id} item={item} />
              ))}
            </div>
          </section>
        ))}
      <footer className="actor-footer">
        {actor.studio.branding.logoUrl ? (
          <img
            className="booking-logo"
            src={actor.studio.branding.logoUrl}
            alt={actor.studio.name}
          />
        ) : (
          <div className="wordmark">{actor.studio.name}</div>
        )}
        <div>
          {actor.studio.actorCta?.url && (
            <a className="actor-coaching-cta" href={actor.studio.actorCta.url}>
              {actor.studio.actorCta.label || "Book coaching"}
            </a>
          )}
          {actor.studio.websiteUrl && (
            <a href={actor.studio.websiteUrl} target="_blank" rel="noreferrer">
              Visit {actor.studio.name}
            </a>
          )}
        </div>
      </footer>
    </main>
  );
}
