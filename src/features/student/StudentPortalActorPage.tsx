import { useQueryClient } from "@tanstack/react-query";
import { ArrowUpRight, Pencil } from "lucide-react";
import { useState } from "react";
import { ActorProfilePreview } from "../../components/ActorProfilePreview";
import "../../components/IdentityActions.css";
import { Drawer, Status } from "../../components/Primitives";
import { studioCommand } from "../../data/bookingCommands";
import { invalidateStudioDomains } from "../../hooks/useStudio";
import { useStudioStore } from "../../state/StudioStore";

import {
  type ActorPortfolioDraft,
  type Snapshot,
} from "./StudentPortal.shared";

import { PortalList } from "./StudentPortalList";
import { Materials } from "./StudentPortalWorkContent";
import { ContextPhoto } from "../../components/ContextPhoto";
import { ActorBuilder } from "../../components/ActorBuilder";

export function ActorPage({
  data,
  isDemo,
}: {
  data: Snapshot;
  isDemo: boolean;
}) {
  const store = useStudioStore();
  const queryClient = useQueryClient();
  const profile = data.actorProfiles[0];
  const [editing, setEditing] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [notice, setNotice] = useState("");
  if (!profile)
    return (
      <PortalList
        title="Actor Page"
        description="Create and submit a profile for coach review."
        items={[]}
      />
    );
  const save = async (
    displayName: string,
    bio: string,
    portfolio: ActorPortfolioDraft,
    submit: boolean,
  ) => {
    try {
      if (isDemo)
        store.transact((draft) => {
          const item = draft.actorProfiles.find(
            (row) => row.id === profile.id,
          )!;
          item.displayName = displayName;
          item.bio = bio;
          item.draftContent = portfolio;
          item.draftStatus = submit ? "review_requested" : "draft";
          if (item.status !== "published") item.status = item.draftStatus;
          item.version += 1;
          item.updatedAt = new Date().toISOString();
        });
      else {
        await studioCommand("actor-pages", {
          command: "save",
          entityId: profile.id,
          expectedVersion: profile.version,
          reason: submit
            ? "Student submitted actor profile"
            : "Student saved actor profile",
          payload: {
            displayName,
            bio,
            portfolio,
            status: submit ? "review_requested" : "draft",
          },
        });
        void invalidateStudioDomains(queryClient, ["actorProfiles"]);
      }
      setEditing(false);
      setNotice(
        submit
          ? "Actor page submitted for coach review."
          : "Actor page draft saved.",
      );
    } catch (reason) {
      setNotice(
        reason instanceof Error ? reason.message : "Actor page save failed.",
      );
      throw reason;
    }
  };
  const actorMaterials = data.materials.filter(
    (item) =>
      item.studentId === profile.studentId && item.role === "actor_material",
  );
  const headshot = actorMaterials.find(
    (item) => item.id === profile.draftContent?.primaryHeadshotMaterialId,
  )?.externalUrl;
  const published = profile.status === "published";
  return (
    <div className="student-page actor-workspace-entry">
      <header className="student-header">
        <h1>Actor Page</h1>
      </header>
      {notice && (
        <p className="portal-notice" role="status">
          {notice}
        </p>
      )}
      <section
        className="actor-workspace-identity"
        aria-labelledby="actor-workspace-name"
      >
        {headshot && (
          <ContextPhoto className="actor-workspace-headshot" src={headshot} />
        )}
        <div>
          <div className="actor-workspace-states">
            <Status tone={published ? "good" : "neutral"}>
              {published ? "Published" : profile.status.replaceAll("_", " ")}
            </Status>
            {published && profile.draftStatus && (
              <Status>
                {profile.draftStatus === "draft"
                  ? "Private draft"
                  : profile.draftStatus.replaceAll("_", " ")}
              </Status>
            )}
          </div>
          <h2 id="actor-workspace-name">{profile.displayName}</h2>
          <div className="actor-workspace-actions">
            <button
              className="primary"
              type="button"
              onClick={() => setEditing(true)}
            >
              <Pencil size={16} aria-hidden="true" />
              Edit
            </button>
            <button type="button" onClick={() => setPreviewing(true)}>
              Preview draft
            </button>
            {published && (
              <a
                href={"/actors/" + profile.slug}
                target="_blank"
                rel="noreferrer"
              >
                View live page <ArrowUpRight size={16} aria-hidden="true" />
              </a>
            )}
          </div>
        </div>
      </section>
      {!editing && <Materials data={data} isDemo={isDemo} embedded actorOnly />}
      {previewing && (
        <Drawer
          title="Private actor-page preview"
          onClose={() => setPreviewing(false)}
        >
          <ActorProfilePreview
            profile={profile}
            materials={actorMaterials}
            studioName={data.settings.studioName}
            logoUrl={data.settings.branding.logoUrl}
          />
        </Drawer>
      )}
      {editing && (
        <ActorBuilder
          mediaWorkspace={
            <Materials data={data} isDemo={isDemo} embedded actorOnly />
          }
          profile={profile}
          onClose={() => setEditing(false)}
          onSave={(displayName, bio, portfolio, submit) =>
            save(displayName, bio, portfolio, submit)
          }
          materials={actorMaterials}
          studioName={data.settings.studioName}
          logoUrl={data.settings.branding.logoUrl}
        />
      )}
    </div>
  );
}
