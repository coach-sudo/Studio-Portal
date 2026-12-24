import { ContextPhoto } from "../../components/ContextPhoto";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowUpRight } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import {
  EmptyState,
  Section,
  Status,
  Dialog,
} from "../../components/Primitives";
import { ActorProfilePreview } from "../../components/ActorProfilePreview";
import type { ActorProfile } from "../../domain/model";
import { studioCommand } from "../../data/bookingCommands";
import type { StudioSnapshot } from "../../domain/model";
import { invalidateStudioDomains } from "../../hooks/useStudio";
import { useStudioStore } from "../../state/StudioStore";

import { studentName } from "./StudioOperations.shared";
import "./ActorPublishing.css";

type ReviewIntent = "approved" | "published" | "request_changes" | "unpublish";

export function ActorPagesView({
  data,
  isDemo,
}: {
  data: StudioSnapshot;
  isDemo: boolean;
}) {
  const store = useStudioStore(),
    queryClient = useQueryClient(),
    [notice, setNotice] = useState(""),
    [reviewError, setReviewError] = useState(""),
    [review, setReview] = useState<{
      profile: ActorProfile;
      status: ReviewIntent;
    }>(),
    [busy, setBusy] = useState(false);
  const closeReview = () => {
    setReview(undefined);
    setReviewError("");
  };
  const change = async (id: string, status: ReviewIntent, version: number) => {
    if (busy) return;
    setBusy(true);
    setReviewError("");
    try {
      if (isDemo)
        store.transact((draft) => {
          const item = draft.actorProfiles.find((i) => i.id === id)!;
          if (status === "request_changes") {
            item.draftStatus = "changes_requested";
            if (item.status !== "published") item.status = "changes_requested";
          } else if (status === "unpublish") {
            item.status = "changes_requested";
            item.draftStatus = "changes_requested";
          } else if (status === "approved") {
            if (item.status !== "published") item.status = "approved";
            item.draftStatus = "approved";
          } else {
            item.status = status;
            item.draftStatus = undefined;
          }
          item.version += 1;
          item.updatedAt = new Date().toISOString();
        });
      else {
        await studioCommand("actor-pages", {
          command: "review",
          entityId: id,
          expectedVersion: version,
          payload: { status },
          reason: "Coach reviewed actor page",
        });
        await invalidateStudioDomains(queryClient, ["actorProfiles"]);
      }
      setNotice(
        status === "request_changes"
          ? "Draft returned for changes."
          : status === "unpublish"
            ? "Actor Page unpublished."
            : `Actor page marked ${status}.`,
      );
      closeReview();
    } catch (reason) {
      setReviewError(
        reason instanceof Error
          ? reason.message
          : "Actor page could not be updated.",
      );
    } finally {
      setBusy(false);
    }
  };
  const latestReviewProfile = review
    ? data.actorProfiles.find((profile) => profile.id === review.profile.id)
    : undefined;
  const reviewIsStale =
    !!review && latestReviewProfile?.version !== review.profile.version;
  return (
    <div className="actor-publishing">
      {notice && (
        <p className="portal-notice" role="status">
          {notice}
        </p>
      )}
      <Section title="Publishing workflow">
        {data.actorProfiles.length ? (
          <ul className="actor-publishing-list">
            {data.actorProfiles.map((profile) => {
              const learner = studentName(data, profile.studentId);
              const live = profile.status === "published";
              const draft = profile.draftStatus || profile.status;
              const portrait = data.materials.find(
                (item) =>
                  item.studentId === profile.studentId &&
                  item.role === "actor_material" &&
                  item.id === profile.draftContent?.primaryHeadshotMaterialId,
              )?.externalUrl;
              return (
                <li key={profile.id}>
                  <div className="actor-publishing-identity">
                    {portrait && <ContextPhoto src={portrait} />}
                    <div>
                      <h3>{profile.displayName}</h3>
                      {learner !== profile.displayName && <p>{learner}</p>}
                      <div className="actor-publishing-states">
                        <Status tone={live ? "good" : "neutral"}>
                          {live ? "published" : "private"}
                        </Status>
                        {(profile.draftStatus ||
                          (!live && draft !== "archived")) && (
                          <Status
                            tone={draft === "approved" ? "good" : "neutral"}
                          >
                            {draft === "draft"
                              ? "Draft in progress"
                              : `Draft: ${draft.replaceAll("_", " ")}`}
                          </Status>
                        )}
                      </div>
                    </div>
                  </div>
                  <div className="actor-publishing-actions">
                    <button
                      className="primary"
                      onClick={() =>
                        setReview({
                          profile,
                          status:
                            draft === "approved" ? "published" : "approved",
                        })
                      }
                    >
                      {draft === "approved"
                        ? "Review & publish"
                        : "Review draft"}
                    </button>
                    {live && (
                      <a
                        href={`/actors/${profile.slug}`}
                        target="_blank"
                        rel="noreferrer"
                        className="actor-live-link"
                      >
                        View live page{" "}
                        <ArrowUpRight size={16} aria-hidden="true" />
                      </a>
                    )}
                    <Link
                      className="actor-live-link"
                      to={`/coach/students/${profile.studentId}/actor-page`}
                    >
                      Open actor workspace
                    </Link>
                    {(live ||
                      ["review_requested", "approved"].includes(draft)) && (
                      <details className="actor-publishing-more">
                        <summary>More actions</summary>
                        <div>
                          {["review_requested", "approved"].includes(draft) && (
                            <button
                              onClick={() =>
                                setReview({
                                  profile,
                                  status: "request_changes",
                                })
                              }
                            >
                              Request changes
                            </button>
                          )}
                          {live && (
                            <button
                              onClick={() =>
                                setReview({ profile, status: "unpublish" })
                              }
                            >
                              Unpublish
                            </button>
                          )}
                        </div>
                      </details>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        ) : (
          <EmptyState
            title="No actor pages"
            detail="Create a draft from an eligible student record."
          />
        )}
      </Section>
      {review && (
        <Dialog
          className="actor-review-dialog"
          title={
            review.status === "published"
              ? "Publish reviewed revision"
              : review.status === "approved"
                ? "Approve draft"
                : review.status === "request_changes"
                  ? "Request draft changes"
                  : "Unpublish Actor Page"
          }
          onClose={() => !busy && closeReview()}
        >
          <div className="actor-review-content">
            <p>
              {review.status === "published"
                ? "The approved content and approved media below will replace the public revision."
                : review.status === "approved"
                  ? "Approval records this draft version. Publication remains a separate action."
                  : review.status === "request_changes"
                    ? "Return this draft to the actor. Any current public revision stays live."
                    : "The public URL becomes unavailable. Revisions and authored content remain in history."}
            </p>
            <ActorProfilePreview
              profile={review.profile}
              materials={data.materials.filter(
                (m) =>
                  m.studentId === review.profile.studentId &&
                  m.role === "actor_material",
              )}
              studioName={data.settings.studioName}
              logoUrl={data.settings.branding.logoUrl}
            />
          </div>
          <div className="form-actions">
            {reviewError && <p role="alert">{reviewError}</p>}
            {reviewIsStale && (
              <p role="status">
                This draft changed. Close and reopen the review to inspect the
                latest revision.
              </p>
            )}
            <button type="button" disabled={busy} onClick={closeReview}>
              {reviewIsStale ? "Close review" : "Cancel"}
            </button>
            <button
              type="button"
              className="primary"
              disabled={busy || reviewIsStale}
              onClick={() =>
                void change(
                  review.profile.id,
                  review.status,
                  review.profile.version,
                )
              }
            >
              {busy
                ? "Saving…"
                : review.status === "published"
                  ? "Confirm publication"
                  : review.status === "approved"
                    ? "Confirm approval"
                    : review.status === "request_changes"
                      ? "Confirm changes request"
                      : "Confirm unpublish"}
            </button>
          </div>
        </Dialog>
      )}
    </div>
  );
}
