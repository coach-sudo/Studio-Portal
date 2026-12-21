import {
  BookOpen,
  FileText,
  Image,
  Music,
  Plus,
  Search,
  Video,
} from "lucide-react";
import type { ReactNode } from "react";
import { LessonFiles } from "./LessonFiles";
import { useSearchIdentity } from "../../data/globalSearch";
import { invalidateStudioDomains } from "../../hooks/useStudio";
import { recordLink } from "../../app/recordLinks";
import {
  useUrlValue,
  useWorkspaceNavigation,
} from "../../hooks/useWorkspaceLocation";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Link } from "react-router-dom";
import { ResourceWorkspace } from "./ResourceWorkspace";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Drawer,
  EmptyState,
  PageHeader,
  Section,
  Status,
} from "../../components/Primitives";
import { WritingArea } from "../../components/WritingArea";
import {
  metadataKinds,
  type LibraryResource,
  type ResourceDetail,
  type ResourceOption,
  type ResourceCollection,
} from "../../domain/library";
import type { StudioSnapshot } from "../../domain/model";
import {
  getResourceWorkspace,
  resourceCommand,
  useResourceSearch,
} from "../../data/library";
import { useStudioStore } from "../../state/StudioStore";
import { MetadataPicker } from "./MetadataPicker";
import { ResourceEditor } from "./ResourceEditor";
import { MetadataManager } from "./MetadataManager";
import { CollectionsManager } from "./CollectionsManager";
import { AssignmentEditor } from "./AssignmentEditor";
import { CollectionFilter } from "./CollectionFilter";
import "./Library.css";

function ResourceCover({ resource }: { resource: LibraryResource }) {
  const mime = resource.mimeType ?? "";
  const kind = resource.mediaKind ?? "";
  const Icon =
    mime.startsWith("image/") || kind === "image"
      ? Image
      : mime.startsWith("video/") || kind === "video"
        ? Video
        : mime.startsWith("audio/") || kind === "audio"
          ? Music
          : kind === "script"
            ? BookOpen
            : FileText;
  return (
    <span className="materials-resource-icon" aria-hidden="true">
      <Icon size={21} />
    </span>
  );
}

export function ResourceDetailView({
  resource,
  data,
  isDemo,
}: {
  resource: LibraryResource;
  data: StudioSnapshot;
  isDemo: boolean;
}) {
  const identity = useSearchIdentity(),
    [params] = useSearchParams();
  const studentId =
    params.get("student") ||
    resource.ownerStudentId ||
    (data.role === "student" ? data.students[0]?.id : undefined);
  const assignmentId = params.get("assignment") || resource.assignmentId;
  const full = useQuery({
    queryKey: [
      "resource-workspace",
      identity,
      data.role,
      studentId,
      resource.id,
      assignmentId,
    ],
    queryFn: ({ signal }) =>
      getResourceWorkspace(resource.id, studentId, assignmentId, signal),
    enabled: !isDemo && !!identity,
    staleTime: 0,
    gcTime: 0,
    retry: false,
    refetchInterval: 60000,
  });
  const original = data.materials.find(
    (m) => (m.resourceId || m.id) === resource.id,
  );
  const detail: ResourceDetail | null | undefined = isDemo
    ? {
        id: resource.id,
        title: resource.title,
        description: resource.description,
        source: resource.source,
        text: original?.textContent || "",
        storagePath: original?.storagePath,
        externalUrl: original?.externalUrl,
        keywords: original?.keywords || [],
        version: resource.version,
        mimeType: resource.mimeType,
        mediaKind: resource.mediaKind,
      }
    : full.data?.resource;
  if (!isDemo && (full.isPending || !identity))
    return <p role="status">Loading resource…</p>;
  if (!isDemo && (full.isError || !detail))
    return (
      <div role="alert">
        <p>
          This resource or assignment is unavailable in the selected student
          context.
        </p>
        <button onClick={() => void full.refetch()}>Retry access</button>
      </div>
    );
  if (!detail) return null;
  const assignment = full.data?.assignment;
  return (
    <div className="resource-detail">
      {detail.sharedInstructions && (
        <details open className="resource-instructions">
          <summary>Resource instructions</summary>
          <p>{detail.sharedInstructions}</p>
        </details>
      )}
      {(isDemo ? resource.instructions : assignment?.instructions) && (
        <details open className="resource-instructions">
          <summary>Assignment instructions</summary>
          <p>{isDemo ? resource.instructions : assignment?.instructions}</p>
        </details>
      )}
      {data.role === "coach" && assignment?.coachNotes && (
        <details>
          <summary>Private coach notes</summary>
          <p className="resource-instructions">{assignment.coachNotes}</p>
        </details>
      )}
      {(assignment?.lessonId || assignment?.noteId) && (
        <nav className="viewer-toolbar" aria-label="Resource context">
          {assignment.lessonId && (
            <Link
              to={recordLink(data.role, {
                kind: "lesson",
                id: assignment.lessonId,
                studentId: assignment.studentId,
              })}
            >
              Related lesson
            </Link>
          )}
          {assignment.noteId && (
            <Link
              to={recordLink(data.role, {
                kind: "note",
                id: assignment.noteId,
                studentId: assignment.studentId,
              })}
            >
              Related feedback
            </Link>
          )}
        </nav>
      )}
      {detail.description ||
      detail.source ||
      detail.keywords.length ||
      detail.options?.length ? (
        <details>
          <summary>About this resource</summary>
          <p className="resource-text">{detail.description}</p>
          {detail.source && <p>Source: {detail.source}</p>}
          {detail.keywords.length > 0 && <p>{detail.keywords.join(", ")}</p>}
          {!!detail.options?.length && (
            <div className="resource-tags">
              {detail.options.map((o) => (
                <span key={o.id}>{o.name}</span>
              ))}
            </div>
          )}
        </details>
      ) : null}
      <ResourceWorkspace
        key={identity + ":" + detail.id + ":" + detail.contentIdentity}
        resource={detail}
        studentId={studentId}
        assignmentId={assignmentId || undefined}
        identity={identity}
        allowStudy={data.role === "student"}
        isDemo={isDemo}
      />
    </div>
  );
}

export function ResourceAssignmentForm({
  resource,
  data,
  isDemo,
  studentId,
  lessonId,
  noteId,
  collection = false,
  onSaved,
  onClose,
}: {
  resource: LibraryResource | ResourceCollection;
  collection?: boolean;
  data: StudioSnapshot;
  isDemo: boolean;
  studentId?: string;
  lessonId?: string;
  noteId?: string;
  onSaved: (assignment?: { studentId: string; id: string }) => void;
  onClose: () => void;
}) {
  const store = useStudioStore(),
    queryClient = useQueryClient();
  const [students, setStudents] = useState(studentId ? [studentId] : []),
    [search, setSearch] = useState(""),
    [limit, setLimit] = useState(25),
    [instructions, setInstructions] = useState(""),
    [coachNotes, setCoachNotes] = useState(""),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState("");
  const roster = data.students.filter((s) =>
    s.fullName.toLowerCase().includes(search.toLowerCase()),
  );
  const assign = async () => {
    setBusy(true);
    setNotice("");
    try {
      let assignment: { studentId: string; id: string } | undefined;
      if (isDemo)
        store.transact((draft) => {
          const resourceIds = collection
            ? (resource as ResourceCollection).resourceIds || []
            : [resource.id];
          for (const resourceId of resourceIds) {
            const original = draft.materials.find(
              (m) => (m.resourceId || m.id) === resourceId,
            );
            if (!original) throw new Error("Resource not found");
            for (const id of students) {
              const existing = draft.materials.find(
                (m) =>
                  (m.resourceId || m.id) === resourceId &&
                  m.studentId === id &&
                  m.lessonId === lessonId &&
                  m.noteId === noteId,
              );
              const linkId = existing?.id ?? crypto.randomUUID();
              if (!existing)
                draft.materials.push({
                  ...original,
                  id: linkId,
                  resourceId,
                  studentId: id,
                  lessonId,
                  noteId,
                  instructions,
                  pinned: false,
                  status: "active",
                  version: 1,
                  updatedAt: new Date().toISOString(),
                });
              if (!collection && students.length === 1)
                assignment = { studentId: id, id: linkId };
            }
          }
        });
      else {
        const result = await resourceCommand(
          collection ? "collection_assign" : "resource_assign",
          {
            studioId: data.studioId,
            id: resource.id,
            studentIds: students,
            lessonId,
            noteId,
            instructions,
            coachNotes,
          },
          collection ? resource.version : 0,
        );
        if (
          !collection &&
          students.length === 1 &&
          Array.isArray(result.assignments) &&
          result.assignments.length === 1 &&
          typeof result.assignments[0] === "string"
        ) {
          assignment = { studentId: students[0], id: result.assignments[0] };
        }
      }
      await invalidateStudioDomains(queryClient, ["work"]);
      onSaved(assignment);
    } catch (reason) {
      setNotice(
        reason instanceof Error ? reason.message : "Assignment failed.",
      );
    } finally {
      setBusy(false);
    }
  };
  return (
    <form
      className="workflow-form resource-form"
      onSubmit={(event) => {
        event.preventDefault();
        void assign();
      }}
    >
      <strong className="full">{resource.title}</strong>
      {!studentId && (
        <fieldset className="full resource-students">
          <legend>Assign to students ({students.length} selected)</legend>
          <input
            type="search"
            aria-label="Find students to assign"
            value={search}
            onKeyDown={(event) => {
              if (event.key === "Enter") event.preventDefault();
            }}
            onChange={(e) => {
              setSearch(e.target.value);
              setLimit(25);
            }}
          />
          {roster.slice(0, limit).map((student) => (
            <label key={student.id}>
              <input
                type="checkbox"
                checked={students.includes(student.id)}
                onChange={(e) =>
                  setStudents(
                    e.target.checked
                      ? [...students, student.id]
                      : students.filter((id) => id !== student.id),
                  )
                }
              />
              {student.fullName}
            </label>
          ))}
          {roster.length > limit && (
            <button type="button" onClick={() => setLimit(limit + 25)}>
              More students
            </button>
          )}
        </fieldset>
      )}
      <label className="full">
        Student-facing instructions
        <WritingArea
          maxLength={10000}
          value={instructions}
          onChange={(e) => setInstructions(e.target.value)}
        />
      </label>
      {data.role === "coach" && (
        <label className="full">
          Private coach notes
          <WritingArea
            maxLength={10000}
            value={coachNotes}
            onChange={(e) => setCoachNotes(e.target.value)}
          />
        </label>
      )}
      {noteId && (
        <p className="full">
          The attachment appears with the published note. Existing shared
          resources keep their access.
        </p>
      )}
      <p className="full">
        Existing assignments keep their status and instructions. No file is
        copied.
      </p>
      {notice && (
        <p className="full" role="alert">
          {notice}
        </p>
      )}
      <div className="form-actions full">
        <button type="button" onClick={onClose}>
          Cancel
        </button>
        <button
          className="primary"
          disabled={busy || !students.length || students.length > 100}
        >
          {busy
            ? "Assigning…"
            : `Assign${students.length > 1 ? ` to ${students.length} students` : " resource"}`}
        </button>
      </div>
    </form>
  );
}

export function ResourceBrowser({
  data,
  isDemo,
  studentId,
  lessonId,
  noteId,
  catalog = true,
  onChoose,
  showActions = true,
  title,
  excludeScripts = false,
  primaryAction,
  materialsWorkspace = false,
}: {
  data: StudioSnapshot;
  isDemo: boolean;
  studentId?: string;
  lessonId?: string;
  noteId?: string;
  catalog?: boolean;
  onChoose?: (resource: LibraryResource) => void;
  showActions?: boolean;
  title?: string;
  excludeScripts?: boolean;
  primaryAction?: ReactNode;
  materialsWorkspace?: boolean;
}) {
  const store = useStudioStore(),
    queryClient = useQueryClient(),
    coach = data.role === "coach";
  const source = isDemo && coach ? store.snapshot : data;
  const canManage =
    coach ||
    data.role === "student" ||
    !!data.linkedContacts.find(
      (contact) => contact.id === data.currentLinkedContactId,
    )?.canManageProfile;
  const workspace = useWorkspaceNavigation(
    data.role === "coach" ? "/coach/materials" : "/portal/materials",
  );
  const [search, setSearch] = useUrlValue("q"),
    [collectionId, setCollectionId] = useUrlValue("collection"),
    [visibility, setVisibility] = useUrlValue("access", "all"),
    [filterIds, setFilterIds] = useUrlValue("filters"),
    [status, setStatus] = useUrlValue("resourceStatus", "active"),
    [pinnedValue, setPinnedValue] = useUrlValue("pinned"),
    [sort, setSort] = useUrlValue("sort", "title"),
    [selectedId, setSelectedId] = useUrlValue("resource"),
    [editing, setEditing] = useState<LibraryResource>(),
    [editingAssignment, setEditingAssignment] = useState<LibraryResource>(),
    [assigning, setAssigning] = useState<LibraryResource>(),
    [adding, setAdding] = useState(false),
    [managing, setManaging] = useState(false),
    [collections, setCollections] = useState(false),
    [notice, setNotice] = useState(""),
    [busy, setBusy] = useState(""),
    [assignmentLink, setAssignmentLink] = useState("");
  const filters: ResourceOption[] = filterIds
    .split(",")
    .slice(0, 100)
    .flatMap((value) => {
      const [kind, id] = value.split(":");
      return metadataKinds.includes(kind as ResourceOption["kind"]) && id
        ? [
            source.materialOptions?.find(
              (o) => o.id === id && o.kind === kind,
            ) || {
              id,
              kind: kind as ResourceOption["kind"],
              name: `Selected ${kind}`,
              archived: false,
            },
          ]
        : [];
    });
  const setFilters = (next: ResourceOption[]) =>
    setFilterIds(next.map((o) => `${o.kind}:${o.id}`).join(","));
  const pinned = pinnedValue === "true",
    setPinned = (value: boolean) => setPinnedValue(value ? "true" : "");
  const query = useResourceSearch(
    {
      studioId: data.studioId,
      studentId,
      catalog,
      search,
      visibility,
      filters: Object.fromEntries(
        metadataKinds.map((kind) => [
          kind,
          filters.filter((o) => o.kind === kind).map((o) => o.id),
        ]),
      ),
      status,
      pinned,
      sort,
      lessonId,
      collectionId,
      excludeScripts,
    },
    source,
    isDemo,
  );
  const resources = query.data?.pages.flatMap((page) => page.items) || [],
    total = query.data?.pages[0]?.total;
  const selected = materialsWorkspace
    ? resources.find((resource) => resource.id === selectedId)
    : undefined;
  const selectedHeading = useRef<HTMLHeadingElement>(null);
  const returnToSelection = useRef("");
  const focusSelection = useRef(false);
  useLayoutEffect(() => {
    if (selected && focusSelection.current) {
      selectedHeading.current?.focus();
      focusSelection.current = false;
    }
    if (!selectedId && returnToSelection.current) {
      document
        .getElementById(`library-resource-${returnToSelection.current}`)
        ?.focus();
      returnToSelection.current = "";
    }
  }, [selected, selectedId]);
  const closeSelection = () => {
    returnToSelection.current = selectedId;
    setSelectedId("", true);
  };
  const resourceTarget = (resource: LibraryResource) =>
    recordLink(
      data.role,
      {
        kind: "resource",
        id: resource.id,
        studentId: studentId || resource.ownerStudentId,
        assignmentId: resource.assignmentId,
      },
      studentId,
    );
  const update = async (
    resource: LibraryResource,
    action: "status" | "pin" | "remove" | "archive",
  ) => {
    if (
      action === "remove" &&
      !window.confirm(
        `Remove “${resource.title}” from this student's materials? The Library resource and other assignments remain available.`,
      )
    )
      return;
    setBusy(resource.assignmentId || resource.id);
    setNotice("");
    setAssignmentLink("");
    try {
      if (isDemo)
        store.transact((draft) => {
          if (action === "archive")
            draft.materials
              .filter((m) => (m.resourceId || m.id) === resource.id)
              .forEach((m) => {
                m.status = m.status === "active" ? "archived" : "active";
                m.version += 1;
              });
          else {
            const item = draft.materials.find(
              (m) => m.id === resource.assignmentId,
            );
            if (!item) return;
            if (action === "status")
              item.status = item.status === "active" ? "vaulted" : "active";
            if (action === "pin") item.pinned = !item.pinned;
            if (action === "remove") {
              if (item.inLibrary && item.id === (item.resourceId || item.id)) {
                item.studentId = "";
                item.lessonId = undefined;
                item.noteId = undefined;
              } else
                draft.materials = draft.materials.filter(
                  (m) => m.id !== item.id,
                );
            } else item.version += 1;
          }
        });
      else
        await resourceCommand(
          action === "archive"
            ? "resource_archive"
            : action === "remove"
              ? "assignment_remove"
              : "assignment_update",
          {
            id: action === "archive" ? resource.id : resource.assignmentId,
            ...(action === "status"
              ? { status: resource.status === "active" ? "vaulted" : "active" }
              : action === "pin"
                ? { pinned: !resource.pinned }
                : {}),
          },
          action === "archive"
            ? resource.version
            : resource.assignmentVersion || 1,
        );
      await invalidateStudioDomains(queryClient, ["work"]);
      setNotice("Materials updated.");
    } catch (reason) {
      setNotice(reason instanceof Error ? reason.message : "Update failed.");
    } finally {
      setBusy("");
    }
  };
  const canAdd = showActions && canManage;
  const addMaterial = canAdd && (
    <button className="primary" type="button" onClick={() => setAdding(true)}>
      {materialsWorkspace && <Plus size={18} aria-hidden="true" />}
      {lessonId ? "Attach resource" : "Add material"}
    </button>
  );
  const librarySettings = (
    <>
      <button type="button" onClick={() => setCollections(true)}>
        Collections
      </button>
      <button type="button" onClick={() => setManaging(true)}>
        Manage classifications
      </button>
    </>
  );
  const accessFilter = (
    <label>
      Access
      <select
        value={visibility}
        onChange={(e) => setVisibility(e.target.value)}
      >
        <option value="all">All access</option>
        <option value="assigned">Assigned students</option>
        <option value="studio">Shared student catalog</option>
      </select>
    </label>
  );
  const sortControl = (
    <label>
      Sort
      <select
        aria-label="Sort"
        value={sort}
        onChange={(e) => setSort(e.target.value)}
      >
        <option value="title">Title</option>
        <option value="date">Date added</option>
        {!catalog && <option value="pinned">Pinned first</option>}
      </select>
    </label>
  );
  const catalogState = (
    <label>
      {catalog ? "Catalog state" : "Materials"}
      <select
        aria-label={catalog ? "Catalog state" : "Materials"}
        value={status}
        onChange={(e) => setStatus(e.target.value)}
      >
        <option value="active">{catalog ? "Active" : "Current"}</option>
        <option value="vaulted">Vaulted</option>
        <option value="archived">Archived</option>
        <option value="all">All</option>
      </select>
    </label>
  );
  const searchBar = (
    <div className="resource-search">
      <label>
        Search resources
        {materialsWorkspace && <Search size={17} aria-hidden="true" />}
        <input
          type="search"
          value={search}
          placeholder="Title, topic, level, or keyword"
          onKeyDown={(event) => {
            if (event.key === "Enter") event.preventDefault();
          }}
          onChange={(e) => setSearch(e.target.value)}
        />
      </label>
      {!materialsWorkspace && coach && catalog && accessFilter}
      {!materialsWorkspace && sortControl}
      {!materialsWorkspace && catalogState}
      {!catalog && (
        <label className="check-row">
          <input
            type="checkbox"
            checked={pinned}
            onChange={(e) => setPinned(e.target.checked)}
          />
          Pinned only
        </label>
      )}
    </div>
  );
  const filterCount =
    filters.length +
    (materialsWorkspace
      ? Number(!!collectionId) +
        Number(visibility !== "all") +
        Number(status !== "active")
      : 0);
  const advancedFilters = (
    <details className="resource-advanced">
      <summary>Filters{filterCount ? ` (${filterCount})` : ""}</summary>
      <div className="resource-filters">
        {materialsWorkspace && (
          <div className="materials-access-filters">
            {accessFilter}
            {catalogState}
          </div>
        )}
        <CollectionFilter
          data={source}
          isDemo={isDemo}
          value={collectionId}
          onChange={setCollectionId}
        />
        {metadataKinds.map((kind) => (
          <MetadataPicker
            key={kind}
            data={source}
            isDemo={isDemo}
            kind={kind}
            label={
              kind === "category"
                ? "Categories"
                : kind === "medium"
                  ? "Mediums"
                  : `${kind[0].toUpperCase()}${kind.slice(1)}s`
            }
            selected={filters.filter((o) => o.kind === kind)}
            onChange={(next) =>
              setFilters([...filters.filter((o) => o.kind !== kind), ...next])
            }
          />
        ))}
      </div>
    </details>
  );
  const resourceResults = (
    <>
      <div className="resource-result-status">
        <span aria-live="polite">
          {query.isFetching
            ? "Searching…"
            : total === undefined
              ? ""
              : `${total} resource${total === 1 ? "" : "s"}`}
        </span>
        {materialsWorkspace && sortControl}
        {(search ||
          collectionId ||
          filters.length ||
          pinned ||
          status !== "active" ||
          visibility !== "all") && (
          <button
            type="button"
            onClick={() => {
              setSearch("");
              setCollectionId("");
              setFilters([]);
              setStatus("active");
              setPinned(false);
              setVisibility("all");
              if (materialsWorkspace) setSelectedId("");
            }}
          >
            Clear filters
          </button>
        )}
      </div>
      {notice && (
        <p role="status">
          {notice}
          {assignmentLink && (
            <>
              {" "}
              <Link to={assignmentLink} state={workspace.returnState()}>
                View assigned resource
              </Link>
            </>
          )}
        </p>
      )}
      {query.isError && (
        <p role="alert">
          {query.error.message}
          <button type="button" onClick={() => void query.refetch()}>
            Retry search
          </button>
        </p>
      )}
      <div className="resource-results" aria-busy={query.isFetching}>
        {resources.map((resource) => (
          <article
            key={resource.assignmentId || resource.id}
            data-selected={
              materialsWorkspace && resource.id === selected?.id
                ? "true"
                : undefined
            }
          >
            <div>
              {materialsWorkspace && <ResourceCover resource={resource} />}
              {materialsWorkspace ? (
                <button
                  id={`library-resource-${resource.id}`}
                  type="button"
                  className="materials-resource-title"
                  aria-controls="selected-library-resource"
                  aria-expanded={selected?.id === resource.id}
                  onClick={() => {
                    if (selected?.id === resource.id) {
                      selectedHeading.current?.focus();
                    } else {
                      focusSelection.current = true;
                      setSelectedId(resource.id);
                    }
                  }}
                >
                  {resource.title}
                </button>
              ) : (
                <strong>{resource.title}</strong>
              )}
              <small>
                {resource.mimeType || resource.mediaKind || "Resource"}
                {resource.pinned ? " · Pinned" : ""}
              </small>
              {materialsWorkspace && (
                <Status
                  tone={resource.visibility === "studio" ? "good" : "neutral"}
                >
                  {resource.visibility === "studio"
                    ? "Student catalog"
                    : "By assignment"}
                </Status>
              )}
              <div className="resource-tags">
                {resource.options.map((option) => (
                  <span key={option.id}>{option.name}</span>
                ))}
              </div>
              {!materialsWorkspace && resource.hasInstructions && (
                <small>Instructions available in Details</small>
              )}
            </div>
            <div className="resource-actions">
              <button
                type="button"
                onClick={() => workspace.open(resourceTarget(resource))}
              >
                Details
              </button>
              {materialsWorkspace && coach ? (
                <details className="materials-row-actions">
                  <summary aria-label={`Actions for ${resource.title}`}>
                    More
                  </summary>
                  <div className="page-actions">
                    <button
                      type="button"
                      disabled={resource.resourceStatus !== "active"}
                      onClick={() => setAssigning(resource)}
                    >
                      Assign
                    </button>
                    <button type="button" onClick={() => setEditing(resource)}>
                      Edit
                    </button>
                    <button
                      type="button"
                      disabled={!!busy}
                      onClick={() => void update(resource, "archive")}
                    >
                      {resource.resourceStatus === "active"
                        ? "Archive"
                        : "Restore"}
                    </button>
                  </div>
                </details>
              ) : onChoose ? (
                <button type="button" onClick={() => onChoose(resource)}>
                  Choose resource
                </button>
              ) : catalog ? (
                <>
                  {canManage && (coach || studentId) && (
                    <button
                      type="button"
                      disabled={resource.resourceStatus !== "active"}
                      onClick={() => setAssigning(resource)}
                    >
                      Assign
                    </button>
                  )}
                  {coach && (
                    <>
                      <button
                        type="button"
                        onClick={() => setEditing(resource)}
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        disabled={!!busy}
                        onClick={() => void update(resource, "archive")}
                      >
                        {resource.resourceStatus === "active"
                          ? "Archive"
                          : "Restore"}
                      </button>
                    </>
                  )}
                </>
              ) : canManage ? (
                <>
                  <button
                    type="button"
                    disabled={!!busy}
                    onClick={() => void update(resource, "pin")}
                  >
                    {resource.pinned ? "Unpin" : "Pin"}
                  </button>
                  <button
                    type="button"
                    disabled={!!busy}
                    onClick={() => void update(resource, "status")}
                  >
                    {resource.status === "active" ? "Vault" : "Restore"}
                  </button>
                  <button
                    type="button"
                    disabled={!!busy}
                    onClick={() => void update(resource, "remove")}
                  >
                    Remove assignment
                  </button>
                  {coach && (
                    <button
                      type="button"
                      onClick={() => setEditingAssignment(resource)}
                    >
                      Edit assignment
                    </button>
                  )}
                  {coach && (
                    <button type="button" onClick={() => setEditing(resource)}>
                      Edit resource
                    </button>
                  )}
                </>
              ) : null}
            </div>
          </article>
        ))}
      </div>
      {query.isSuccess && !resources.length && (
        <EmptyState
          title="No resources found"
          detail={
            search || filters.length
              ? "Try another search or clear filters."
              : catalog
                ? "Add a reusable resource to the Studio Library."
                : "Your assigned resources will appear here."
          }
        />
      )}
      {query.hasNextPage && (
        <button
          type="button"
          disabled={query.isFetchingNextPage}
          onClick={() => void query.fetchNextPage()}
        >
          {query.isFetchingNextPage ? "Loading…" : "Load More"}
        </button>
      )}
    </>
  );
  const resourceDialogs = (
    <>
      {adding && (
        <AddResourceFlow
          data={data}
          isDemo={isDemo}
          studentId={studentId}
          lessonId={lessonId}
          noteId={noteId}
          onClose={() => setAdding(false)}
        />
      )}
      {editing && (
        <ResourceEditor
          data={data}
          isDemo={isDemo}
          resource={editing}
          studentId={editing.ownerStudentId || studentId}
          onClose={() => setEditing(undefined)}
          onSaved={() => setEditing(undefined)}
        />
      )}
      {editingAssignment && (
        <AssignmentEditor
          resource={editingAssignment}
          isDemo={isDemo}
          onClose={() => setEditingAssignment(undefined)}
        />
      )}
      {assigning && (
        <Drawer title="Assign resource" onClose={() => setAssigning(undefined)}>
          <ResourceAssignmentForm
            resource={assigning}
            data={data}
            isDemo={isDemo}
            studentId={studentId}
            lessonId={lessonId}
            noteId={noteId}
            onClose={() => setAssigning(undefined)}
            onSaved={(assignment) => {
              if (materialsWorkspace) {
                setNotice("Resource assigned.");
                setAssignmentLink(
                  assignment
                    ? recordLink("coach", {
                        kind: "resource",
                        id: assigning.id,
                        studentId: assignment.studentId,
                        assignmentId: assignment.id,
                      })
                    : "",
                );
              }
              setAssigning(undefined);
            }}
          />
        </Drawer>
      )}
      {managing && (
        <MetadataManager
          data={source}
          isDemo={isDemo}
          onClose={() => setManaging(false)}
        />
      )}
      {collections && (
        <CollectionsManager
          data={source}
          isDemo={isDemo}
          onClose={() => setCollections(false)}
        />
      )}
    </>
  );
  return (
    <>
      {materialsWorkspace && (
        <PageHeader title="Materials" action={addMaterial} />
      )}
      <Section
        title={title || (catalog ? "Studio Library" : "My Materials")}
        flush={materialsWorkspace}
        aside={
          primaryAction ||
          (canAdd && (!materialsWorkspace || (coach && catalog)) && (
            <div className="page-actions">
              {!materialsWorkspace && addMaterial}
              {coach &&
                catalog &&
                (materialsWorkspace ? (
                  <details className="materials-library-options">
                    <summary>Library options</summary>
                    <div className="page-actions">{librarySettings}</div>
                  </details>
                ) : (
                  librarySettings
                ))}
            </div>
          ))
        }
      >
        {materialsWorkspace ? (
          <div
            className="materials-workspace"
            data-detail={selected ? "true" : undefined}
          >
            <div className="materials-search-tools">
              {searchBar}
              {filterCount > 0 && (
                <div
                  className="materials-active-filters"
                  aria-label="Active filters"
                >
                  {filters.map((filter) => (
                    <button
                      key={`${filter.kind}:${filter.id}`}
                      type="button"
                      aria-label={`Remove ${filter.name} filter`}
                      onClick={() =>
                        setFilters(filters.filter((item) => item !== filter))
                      }
                    >
                      {filter.name} ×
                    </button>
                  ))}
                  {visibility !== "all" && (
                    <button
                      type="button"
                      aria-label="Remove access filter"
                      onClick={() => setVisibility("all")}
                    >
                      {visibility === "studio"
                        ? "Shared student catalog"
                        : "Assigned students"}{" "}
                      ×
                    </button>
                  )}
                  {status !== "active" && (
                    <button
                      type="button"
                      aria-label="Remove catalog state filter"
                      onClick={() => setStatus("active")}
                    >
                      {status} ×
                    </button>
                  )}
                  {collectionId && (
                    <button
                      type="button"
                      aria-label="Remove collection filter"
                      onClick={() => setCollectionId("")}
                    >
                      Collection ×
                    </button>
                  )}
                </div>
              )}
            </div>
            <div className="materials-browse">
              <aside className="materials-refine" aria-label="Refine library">
                {advancedFilters}
              </aside>
              <div className="materials-browse-results">{resourceResults}</div>
              <aside
                id="selected-library-resource"
                className="materials-detail"
                hidden={!selected}
                aria-labelledby={
                  selected ? "selected-resource-title" : undefined
                }
              >
                {selected && (
                  <>
                    <button
                      type="button"
                      className="text-button"
                      onClick={closeSelection}
                    >
                      Back to results
                    </button>
                    <ResourceCover resource={selected} />
                    <h3
                      id="selected-resource-title"
                      tabIndex={-1}
                      ref={selectedHeading}
                    >
                      {selected.title}
                    </h3>
                    <Status
                      tone={
                        selected.visibility === "studio" ? "good" : "neutral"
                      }
                    >
                      {selected.visibility === "studio"
                        ? "Student catalog"
                        : "By assignment"}
                    </Status>
                    {selected.source && <small>{selected.source}</small>}
                    {selected.description && <p>{selected.description}</p>}
                    <div className="page-actions">
                      <Link
                        className="button-link"
                        to={resourceTarget(selected)}
                        state={workspace.returnState()}
                      >
                        Open resource
                      </Link>
                      {coach && selected.resourceStatus === "active" && (
                        <button
                          className="primary"
                          type="button"
                          onClick={() => setAssigning(selected)}
                        >
                          Assign resource
                        </button>
                      )}
                    </div>
                  </>
                )}
              </aside>
            </div>
          </div>
        ) : (
          <>
            {searchBar}
            {advancedFilters}
            {resourceResults}
          </>
        )}
        {resourceDialogs}
      </Section>
    </>
  );
}

function MaterialChoice({
  label,
  detail,
  onClick,
  selected,
}: {
  label: string;
  detail?: string;
  onClick: () => void;
  selected?: boolean;
}) {
  const id = useId();
  return (
    <button
      type="button"
      aria-label={label}
      aria-describedby={detail ? id : undefined}
      aria-pressed={selected}
      onClick={onClick}
    >
      {label}
      {detail && <small id={id}>{detail}</small>}
    </button>
  );
}

export function AddResourceFlow({
  data,
  isDemo,
  studentId,
  lessonId,
  noteId,
  onClose,
  initialMode = "options",
}: {
  data: StudioSnapshot;
  isDemo: boolean;
  studentId?: string;
  lessonId?: string;
  noteId?: string;
  onClose: () => void;
  initialMode?: "options" | "upload";
}) {
  const [mode, setMode] = useState<"options" | "choose" | "upload" | "new">(
      initialMode,
    ),
    [chosen, setChosen] = useState<LibraryResource>();
  if (mode === "upload" && studentId)
    return (
      <LessonFiles
        data={data}
        isDemo={isDemo}
        studentId={studentId}
        lessonId={lessonId}
        noteId={noteId}
        onClose={onClose}
      />
    );
  if (mode === "new")
    return (
      <ResourceEditor
        data={data}
        isDemo={isDemo}
        studentId={studentId}
        lessonId={lessonId}
        noteId={noteId}
        onClose={onClose}
        onSaved={onClose}
      />
    );
  const picking = mode === "options";
  return (
    <Drawer
      title={noteId ? "Attach resource" : "Add material"}
      className={picking ? "material-chooser" : ""}
      returnFocusId={lessonId && !noteId ? `lesson-material-${lessonId}` : undefined}
      onClose={onClose}
    >
      <div className="page-actions resource-flow-choices">
        {studentId && (
          <MaterialChoice
            label="Upload files"
            detail={picking ? "Attach files from this device." : undefined}
            onClick={() => setMode("upload")}
          />
        )}
        <MaterialChoice
          label="Choose from library"
          detail={picking ? "Reuse a saved resource without uploading it again." : undefined}
          selected={mode === "choose"}
          onClick={() => {
            setMode("choose");
            setChosen(undefined);
          }}
        />
        <MaterialChoice
          label="Add new resource"
          detail={picking ? "Create a library item with a title and details." : undefined}
          onClick={() => setMode("new")}
        />
      </div>
      {chosen && (
        <ResourceAssignmentForm
          resource={chosen}
          data={data}
          isDemo={isDemo}
          studentId={studentId}
          lessonId={lessonId}
          noteId={noteId}
          onClose={() => setChosen(undefined)}
          onSaved={onClose}
        />
      )}
      {mode === "choose" && (
        <div hidden={!!chosen}>
          <ResourceBrowser
            data={data}
            isDemo={isDemo}
            studentId={studentId}
            catalog
            onChoose={setChosen}
            showActions={false}
          />
        </div>
      )}
    </Drawer>
  );
}
