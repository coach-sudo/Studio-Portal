import { usePublicView } from "../../hooks/usePublicView";
import "../../styles/public.css";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { safeResourceUrl } from "../../domain/resourceViewer";
import terms from "../../content/terms.md?raw";
import { applyStudioBranding } from "../../lib/branding";

function inline(value: string): ReactNode[] {
  return value
    .split(/(\*\*[^*]+\*\*)/g)
    .filter(Boolean)
    .map((part, index) =>
      part.startsWith("**") && part.endsWith("**") ? (
        <strong key={index}>{part.slice(2, -2)}</strong>
      ) : (
        part
      ),
    );
}

export function TermsPage() {
  usePublicView("/terms");
  const [studio, setStudio] = useState<{ name: string; website?: string }>({
    name: "Coach’D",
  });
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/v2/public/booking/services", { signal: controller.signal })
      .then((response) => (response.ok ? response.json() : undefined))
      .then((payload) => {
        const data = payload?.studio;
        if (
          controller.signal.aborted ||
          typeof data?.name !== "string" ||
          !data.name.trim()
        )
          return;
        const website = data.bookingPage?.footerWebsiteUrl;
        setStudio({
          name: data.name.trim(),
          website:
            typeof website === "string" && safeResourceUrl(website)
              ? website
              : undefined,
        });
        applyStudioBranding(data.branding);
      })
      .catch(() => {
        // The legal text remains available without public navigation data.
      });
    return () => controller.abort();
  }, []);
  useEffect(() => {
    document.title =
      studio.name === "Coach’D"
        ? "Terms · Coach’D"
        : `Terms · Coach’D — ${studio.name}`;
  }, [studio.name]);
  const blocks = useMemo(() => terms.split(/\r?\n/), []);
  return (
    <main className="legal-page">
      <header>
        <Link to="/book" className="wordmark">
          {studio.name}
        </Link>
        <Link to="/book">Return to booking</Link>
      </header>
      <article>
        {blocks.map((line, index) => {
          if (!line.trim()) return null;
          if (line.startsWith("# "))
            return <h1 key={index}>{line.slice(2)}</h1>;
          if (line.startsWith("## "))
            return <h2 key={index}>{line.slice(3)}</h2>;
          if (line.startsWith("* "))
            return (
              <p className="legal-bullet" key={index}>
                • {inline(line.slice(2))}
              </p>
            );
          return <p key={index}>{inline(line)}</p>;
        })}
      </article>
      <footer>
        <span>{studio.name}</span>
        {studio.website && (
          <a href={studio.website} target="_blank" rel="noreferrer">
            Website
          </a>
        )}
      </footer>
    </main>
  );
}
