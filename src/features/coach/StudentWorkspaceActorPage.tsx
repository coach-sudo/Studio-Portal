import { ContextPhoto } from "../../components/ContextPhoto";
import { useQueryClient } from "@tanstack/react-query";
import { FolderOpen, Plus } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { ActorProfilePreview } from "../../components/ActorProfilePreview";
import { ActorBuilder } from "../../components/ActorBuilder";
import {
  Dialog,
  EmptyState,
  Section,
  Status,
} from "../../components/Primitives";
import { studioCommand } from "../../data/bookingCommands";
import type { Student } from "../../domain/model";
import { invalidateStudioDomains } from "../../hooks/useStudio";
import { useStudioStore } from "../../state/StudioStore";

import { now, uid, type Data } from "./StudentWorkspace.shared";
import "./ActorPublishing.css";

export function ActorPage({
  data,
  student,
  isDemo,
  onAddMaterial,
}: {
  data: Data;
  student: Student;
  isDemo: boolean;
  onAddMaterial: () => void;
}) {
  const store = useStudioStore();
  const queryClient = useQueryClient();
  const profile = data.actorProfiles.find((i) => i.studentId === student.id);
  const [previewing, setPreviewing] = useState(false);
  const [editing, setEditing] = useState(false),
    [notice, setNotice] = useState("");
  const save = async (
    displayName: string,
    bio: string,
    portfolio: NonNullable<NonNullable<typeof profile>["draftContent"]>,
    submit: boolean,
  ) => {
    if (!profile) return;
    if (isDemo)
      store.transact((draft) => {
        const p = draft.actorProfiles.find((x) => x.id === profile.id)!;
        Object.assign(p, {
          displayName,
          bio,
          draftContent: portfolio,
          draftStatus: submit ? "review_requested" : "draft",
          version: p.version + 1,
        });
      });
    else {
      await studioCommand("actor-pages", {
        command: "save",
        entityId: profile.id,
        expectedVersion: profile.version,
        payload: {
          displayName,
          bio,
          portfolio,
          status: submit ? "review_requested" : "draft",
        },
        reason: "Coach saved Actor Page draft",
      });
      await invalidateStudioDomains(queryClient, ["actorProfiles"]);
    }
    setEditing(false);
    setNotice("Draft saved. Published revision unchanged.");
  };
  const create = async () => {
    if (isDemo)
      store.transact((draft) => {
        const target = draft.students.find((item) => item.id === student.id)!;
        target.actorPageEligible = true;
        draft.actorProfiles.push({
          id: uid("actor"),
          studentId: student.id,
          slug: student.fullName
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, "-")
            .replace(/^-|-$/g, ""),
          displayName: student.fullName,
          bio: "",
          status: "draft",
          version: 1,
          updatedAt: now(),
        });
      });
    else {
      if (!student.actorPageEligible)
        await studioCommand("students", {
          command: "update",
          entityId: student.id,
          expectedVersion: student.version,
          payload: { actorPageEligible: true },
          reason: "Coach enabled actor page",
        });
      await studioCommand("actor-pages", {
        command: "create",
        expectedVersion: 0,
        payload: { studentId: student.id },
        reason: "Coach created actor page draft",
      });
      await invalidateStudioDomains(queryClient, ["students", "actorProfiles"]);
    }
  };
  const actorMaterials = data.materials.filter(
    (item) => item.studentId === student.id && item.role === "actor_material",
  );
  const portrait = actorMaterials.find(
    (item) => item.id === profile?.draftContent?.primaryHeadshotMaterialId,
  )?.externalUrl;
  const mediaPanel = (
    <Section
      title="Headshots, gallery, reel & résumé"
      aside={
        <button onClick={onAddMaterial}>
          <Plus />
          Add actor material
        </button>
      }
    >
      <p className="section-intro">
        Actor-page uploads require review before publication.
      </p>
      <div className="table-list">
        {actorMaterials.map((item) => (
          <article key={item.id}>
            <FolderOpen />
            <div>
              <strong>{item.title}</strong>
              <small>
                {item.category} · {item.approvalStatus.replaceAll("_", " ")}
              </small>
            </div>
            {item.externalUrl && (
              <a href={item.externalUrl} target="_blank" rel="noreferrer">
                Open
              </a>
            )}
          </article>
        ))}
        {!actorMaterials.length && (
          <EmptyState
            title="No actor-page media"
            detail="Add the main headshot, gallery photos, reel, and résumé here."
          />
        )}
      </div>
    </Section>
  );
  return (
    <div className="student-page">
      {notice && (
        <p role="status" className="portal-notice">
          {notice}
        </p>
      )}
      <Section title="Actor page" marked>
        {profile ? (
          <div
            className={`actor-coach-preview${portrait ? " has-portrait" : ""}`}
          >
            {portrait && <ContextPhoto src={portrait} />}
            <div>
              <h2>{profile.displayName}</h2>
              <Status
                tone={profile.status === "published" ? "good" : "neutral"}
              >
                {profile.status === "published"
                  ? "Live portfolio"
                  : "Private Actor Page"}
              </Status>
              <p>{profile.bio}</p>
            </div>
            <div className="actor-coach-links">
              <button className="primary" onClick={() => setEditing(true)}>
                Build page
              </button>
              <button
                className="text-button"
                onClick={() => setPreviewing(true)}
              >
                Preview draft
              </button>
              {profile.status === "published" && (
                <a
                  href={`/actors/${profile.slug}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  View live page
                </a>
              )}
              <Link to="/coach/actor-pages">Open publishing workflow</Link>
            </div>
          </div>
        ) : (
          <div>
            <EmptyState
              title="No actor page yet"
              detail="Start a private draft, then the student can add their bio and submit it for review."
            />
            <button className="primary-button" onClick={() => void create()}>
              <Plus />
              Create draft
            </button>
          </div>
        )}
      </Section>
      {!editing && mediaPanel}
      {previewing && profile && (
        <Dialog
          title="Private actor-page preview"
          onClose={() => setPreviewing(false)}
        >
          <ActorProfilePreview
            profile={profile}
            materials={actorMaterials}
            studioName={data.settings.studioName}
            logoUrl={data.settings.branding.logoUrl}
          />
        </Dialog>
      )}
      {editing && profile && (
        <ActorBuilder
          mediaWorkspace={mediaPanel}
          profile={profile}
          materials={actorMaterials}
          studioName={data.settings.studioName}
          logoUrl={data.settings.branding.logoUrl}
          onClose={() => setEditing(false)}
          onSave={save}
        />
      )}
    </div>
  );
}
