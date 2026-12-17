import { lessonPaymentEmail } from "../../domain/lessonPaymentLink";
import { invoiceBilling } from "../../domain/invoiceBilling";
import { FileDrop, SharedFiles } from "../../components/SharedFiles";
import { uploadShares } from "../../data/sharedFiles";
import { useUrlValue, useUrlChoice } from "../../hooks/useWorkspaceLocation";
import { WritingArea } from "../../components/WritingArea";
import {
  ArrowLeft,
  Mail,
  MessageSquare,
  Plus,
  RotateCcw,
  Search,
  Send,
  Users,
} from "lucide-react";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import { WorkspaceReturn } from "../../components/WorkspaceReturn";
import {
  Dialog,
  EmptyState,
  PageHeader,
  Status,
} from "../../components/Primitives";
import { studioCommand } from "../../data/bookingCommands";
import type {
  Conversation,
  ConversationMessage,
  Role,
  StudioSnapshot,
} from "../../domain/model";
import { formatStudioDateTime } from "../../domain/presentation";
import { invalidateStudioDomains, useStudioRoute } from "../../hooks/useStudio";
import { useStudioStore } from "../../state/StudioStore";
import { useQueryClient } from "@tanstack/react-query";
import { supabase } from "../../lib/supabase";
import { CommunicationActivity } from "./CommunicationActivity";
import "./Inbox.css";

type Thread = Conversation & {
  subtitle: string;
  unread?: boolean;
  draftBody?: string;
};

export function CoachInbox() {
  const { data, isLoading, isDemo } = useStudioRoute("coach", undefined, [
    "identity",
    "students",
    "messaging",
    "households",
    "lessons",
  ]);
  if (isLoading || !data) return <div className="loading">Opening inbox…</div>;
  return <Inbox data={data} isDemo={isDemo} role="coach" />;
}

export function PortalInbox({
  data,
  isDemo,
  role,
}: {
  data: StudioSnapshot;
  isDemo: boolean;
  role: Extract<Role, "student" | "guardian">;
}) {
  return <Inbox data={data} isDemo={isDemo} role={role} />;
}

function threadCandidates(data: StudioSnapshot, role: Role): Thread[] {
  const known = new Map<string, Thread>();
  const portalCoachTitle = data.settings.coachName || "Your coach";
  const portalCoachSubtitle =
    data.settings.coachTitle || "Private studio conversation";
  for (const conversation of data.conversations) {
    const student = data.students.find(
      (item) => item.id === conversation.studentId,
    );
    const state = data.conversationStates.find(
      (item) => item.conversationId === conversation.id,
    );
    const latest = [...data.conversationMessages]
      .reverse()
      .find((item) => item.conversationId === conversation.id);
    known.set(
      conversation.kind === "direct"
        ? `student:${conversation.studentId}`
        : `offering:${conversation.offeringId}`,
      {
        ...conversation,
        title:
          role !== "coach" && conversation.kind === "direct"
            ? portalCoachTitle
            : conversation.title,
        subtitle:
          conversation.kind === "class"
            ? "Group class"
            : role !== "coach"
              ? portalCoachSubtitle
              : student?.email || "Private conversation",
        unread: Boolean(
          latest &&
          latest.authorRole !== role &&
          (!state?.lastReadAt || latest.createdAt > state.lastReadAt),
        ),
        draftBody: state?.draftBody || "",
      },
    );
  }
  const students =
    role === "coach"
      ? data.students.filter((item) => !item.deletedAt)
      : data.students;
  for (const student of students) {
    const key = `student:${student.id}`;
    if (!known.has(key))
      known.set(key, {
        id: key,
        studioId: data.studioId,
        kind: "direct",
        studentId: student.id,
        title:
          role === "coach"
            ? student.preferredName || student.fullName
            : portalCoachTitle,
        subtitle:
          role === "coach"
            ? student.email || "Private conversation"
            : portalCoachSubtitle,
        lastMessageAt: "",
        version: 0,
        updatedAt: "",
      });
  }
  for (const offering of data.serviceOfferings.filter(
    (item) => item.published,
  )) {
    const key = `offering:${offering.id}`;
    if (!known.has(key))
      known.set(key, {
        id: key,
        studioId: data.studioId,
        kind: "class",
        offeringId: offering.id,
        title: offering.title,
        subtitle: "Group class",
        lastMessageAt: "",
        version: 0,
        updatedAt: "",
      });
  }
  return [...known.values()].sort(
    (a, b) =>
      (b.lastMessageAt || "").localeCompare(a.lastMessageAt || "") ||
      a.title.localeCompare(b.title),
  );
}

const emailTemplates = {
  custom: { label: "Custom email", subject: "", body: "" },
  reminder: {
    label: "Lesson reminder",
    subject: "Your upcoming Coach'D lesson",
    body: "A quick reminder about your upcoming lesson. Open your portal for the current time, joining link, and lesson work.",
  },
  schedule: {
    label: "Schedule update",
    subject: "Your Coach'D schedule was updated",
    body: "Your lesson schedule has changed. Open your portal to review the current date, time, and lesson details.",
  },
  work: {
    label: "Notes or materials",
    subject: "New lesson work in Coach'D",
    body: "New notes or materials are ready in your portal.",
  },
  lesson_payment: { label: "Pay for my lesson", subject: "", body: "" },
  package: {
    label: "Package reminder",
    subject: "Your Coach'D lesson package",
    body: "Your lesson package needs attention. Open Payments in your portal to review the balance and renewal options.",
  },
  access: {
    label: "Account access",
    subject: "Your Coach'D portal access",
    body: "Your Coach'D portal account is ready. Use the most recent secure login instructions sent to this address.",
  },
} as const;

function Inbox({
  data,
  isDemo,
  role,
}: {
  data: StudioSnapshot;
  isDemo: boolean;
  role: Role;
}) {
  const [params, setParams] = useSearchParams();
  const navigationState = useLocation().state;
  const queryClient = useQueryClient();
  const store = useStudioStore();
  const threads = useMemo(() => threadCandidates(data, role), [data, role]);
  const [threadFilter, setThreadFilter] = useUrlChoice(
    "filter",
    ["recent", "unread", "drafts"] as const,
    "recent",
  );
  const [newMessageOpen, setNewMessageOpen] = useState(false);
  const [recipientSearch, setRecipientSearch] = useState("");
  const requested = params.get("conversation");
  const requestedStudent = params.get("student");
  const requestedOffering = params.get("offering");
  const initial = requested
    ? threads.find((item) => item.id === requested)
    : params.get("view") === "threads"
      ? undefined
      : requestedOffering
        ? threads.find((item) => item.kind === "class" && item.offeringId === requestedOffering)
        : requestedStudent
          ? threads.find((item) => item.kind === "direct" && item.studentId === requestedStudent)
          : undefined;
  const [selectedKey, setSelectedKey] = useUrlValue(
    "conversation",
    initial?.id || "",
  );
  const selected = selectedKey
    ? threads.find((item) => item.id === selectedKey)
    : undefined;
  const [files, setFiles] = useState<File[]>([]);
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const layout = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = layout.current;
    if (!element) return;
    const fit = () => {
      const viewport = window.visualViewport;
      const bottom = Math.min(
        viewport ? viewport.height + viewport.offsetTop : window.innerHeight,
        document.querySelector(".mobile-nav")?.getBoundingClientRect().top ||
          window.innerHeight,
      );
      element.style.setProperty(
        "--inbox-available-height",
        `${Math.max(280, bottom - element.getBoundingClientRect().top - 12)}px`,
      );
    };
    const observer =
      typeof ResizeObserver === "undefined"
        ? undefined
        : new ResizeObserver(fit);
    const header = element.parentElement?.querySelector(".page-header");
    if (header) observer?.observe(header);
    window.addEventListener("resize", fit);
    window.visualViewport?.addEventListener("resize", fit);
    fit();
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", fit);
      window.visualViewport?.removeEventListener("resize", fit);
    };
  }, [selectedKey, notice]);
  const [undoMessage, setUndoMessage] = useState<{
    id: string;
    until: number;
  }>();
  const [undoEmail, setUndoEmail] = useState<{ id: string; until: number }>();
  const [clock, setClock] = useState(Date.now());
  const [emailOpen, setEmailOpen] = useState(
    role === "coach" && params.get("email") === "1",
  );
  const [emailTemplate, setEmailTemplate] = useState<
    keyof typeof emailTemplates
  >(params.get("template") === "lesson_payment" ? "lesson_payment" : "custom");
  const selectedStudent = data.students.find(
    (item) => item.id === selected?.studentId,
  );
  const paymentStudent =
    selectedStudent ||
    data.students.find((item) => item.id === requestedStudent);
  const paymentLesson = data.lessons.find(
    (item) =>
      item.id === params.get("lesson") &&
      (item.studentId === paymentStudent?.id ||
        data.lessonParticipants.some(
          (participant) =>
            participant.lessonId === item.id &&
            participant.studentId === paymentStudent?.id &&
            participant.status !== "cancelled",
        )),
  );
  const payerEmail =
    paymentStudent &&
    invoiceBilling(paymentStudent, data.linkedContacts).recipient.email;
  const [email, setEmail] = useState(() => ({
    recipient:
      params.get("recipient") ||
      (emailTemplate === "lesson_payment"
        ? payerEmail
        : selectedStudent?.email) ||
      "",
    ...(emailTemplate === "lesson_payment"
      ? lessonPaymentEmail(
          window.location.origin,
          paymentStudent?.id,
          paymentLesson?.id,
        )
      : { subject: "", body: "" }),
  }));
  const visibleThreads = useMemo(() => {
    const recentCutoff = Date.now() - 60 * 24 * 60 * 60 * 1000;
    return threads
      .filter((thread) =>
        threadFilter === "unread"
          ? thread.unread
          : threadFilter === "drafts"
            ? Boolean(thread.draftBody)
            : thread.unread ||
              Boolean(thread.draftBody) ||
              (Boolean(thread.lastMessageAt) &&
                new Date(thread.lastMessageAt).getTime() >= recentCutoff) ||
              (role !== "coach" && !thread.lastMessageAt),
      )
      .slice(0, 30);
  }, [threads, threadFilter, role]);
  const recipients = useMemo(() => {
    const query = recipientSearch.trim().toLowerCase();
    const students = data.students
      .filter((student) => !student.deletedAt)
      .map((student) => {
        const household = data.linkedContacts.filter(
          (contact) =>
            contact.studentId === student.id && contact.portalEnabled,
        );
        const searchText = [
          student.fullName,
          student.preferredName,
          student.email,
          ...household.flatMap((contact) => [
            contact.fullName,
            contact.email,
            contact.relationshipLabel,
          ]),
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        const thread = threads.find(
          (item) => item.studentId === student.id,
        ) || {
          id: `student:${student.id}`,
          studioId: data.studioId,
          kind: "direct" as const,
          studentId: student.id,
          title: student.preferredName || student.fullName,
          subtitle: student.email || "Private conversation",
          lastMessageAt: "",
          version: 0,
          updatedAt: "",
        };
        return {
          key: `student:${student.id}`,
          title: student.preferredName || student.fullName,
          subtitle: [
            student.email,
            household.length
              ? `${household.length} household contact${household.length === 1 ? "" : "s"}`
              : "",
          ]
            .filter(Boolean)
            .join(" · "),
          searchText,
          thread,
        };
      });
    const classes = data.serviceOfferings
      .filter((item) => item.published)
      .map((offering) => ({
        key: `offering:${offering.id}`,
        title: offering.title,
        subtitle: "Group class",
        searchText: `${offering.title} group class`.toLowerCase(),
        thread: threads.find((item) => item.offeringId === offering.id) || {
          id: `offering:${offering.id}`,
          studioId: data.studioId,
          kind: "class" as const,
          offeringId: offering.id,
          title: offering.title,
          subtitle: "Group class",
          lastMessageAt: "",
          version: 0,
          updatedAt: "",
        },
      }));
    return [...students, ...classes]
      .filter((item) => !query || item.searchText.includes(query))
      .slice(0, 40);
  }, [data, recipientSearch, threads]);

  useEffect(() => {
    if (!undoMessage && !undoEmail) return;
    const timer = window.setInterval(() => setClock(Date.now()), 250);
    return () => window.clearInterval(timer);
  }, [undoMessage, undoEmail]);
  useEffect(() => {
    if (undoMessage && clock >= undoMessage.until) setUndoMessage(undefined);
    if (undoEmail && clock >= undoEmail.until) setUndoEmail(undefined);
  }, [clock, undoMessage, undoEmail]);

  const messages =
    selected &&
    !selected.id.startsWith("student:") &&
    !selected.id.startsWith("offering:")
      ? data.conversationMessages.filter(
          (item) => item.conversationId === selected.id,
        )
      : [];
  const targetMessage = params.get("message");
  useEffect(() => {
    if (targetMessage)
      document
        .getElementById(`inbox-message-${targetMessage}`)
        ?.scrollIntoView?.({ block: "center" });
  }, [targetMessage, selected?.id, messages.length]);

  const choose = (thread: Thread) => {
    setParams(
      (p) => {
        const next = new URLSearchParams(p);
        next.set("conversation", thread.id);
        next.delete("message");
        next.delete("view");
        return next;
      },
      { state: navigationState },
    );
    setNotice("");
    setBody(thread.draftBody || "");
    setNewMessageOpen(false);
  };

  useEffect(() => {
    setFiles([]);
    setBody(selected?.draftBody || "");
  }, [selected?.id]);

  useEffect(() => {
    if (
      isDemo ||
      !supabase ||
      !selected?.id ||
      selected.id.startsWith("student:") ||
      selected.id.startsWith("offering:")
    )
      return;
    const database = supabase;
    const refreshVisibleConversation = () => {
      void invalidateStudioDomains(queryClient, ["messaging"]);
    };
    const channel = database
      .channel(`visible-inbox:${selected.id}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "conversation_messages",
          filter: `conversation_id=eq.${selected.id}`,
        },
        refreshVisibleConversation,
      )
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "conversations",
          filter: `id=eq.${selected.id}`,
        },
        refreshVisibleConversation,
      )
      .subscribe();
    return () => {
      void database.removeChannel(channel);
    };
  }, [isDemo, queryClient, selected?.id]);

  useEffect(() => {
    if (
      !selected ||
      selected.id.startsWith("student:") ||
      selected.id.startsWith("offering:")
    )
      return;
    if (isDemo) {
      store.transact((draft) => {
        const state = draft.conversationStates.find(
          (item) => item.conversationId === selected.id,
        );
        if (state) {
          state.lastReadAt = new Date().toISOString();
          state.updatedAt = new Date().toISOString();
        } else
          draft.conversationStates.push({
            conversationId: selected.id,
            userId: "demo-user",
            lastReadAt: new Date().toISOString(),
            draftBody: selected.draftBody || "",
            updatedAt: new Date().toISOString(),
          });
      });
    } else
      void studioCommand("messages", {
        command: "mark_read",
        entityId: selected.id,
        expectedVersion: 0,
        payload: {},
        reason: "Opened inbox conversation",
      })
        .then(() => invalidateStudioDomains(queryClient, ["messaging"]))
        .catch(() => undefined);
  }, [selected?.id]);

  useEffect(() => {
    if (
      !selected ||
      selected.id.startsWith("student:") ||
      selected.id.startsWith("offering:") ||
      body === (selected.draftBody || "")
    )
      return;
    const timer = window.setTimeout(() => {
      if (isDemo)
        store.transact((draft) => {
          const state = draft.conversationStates.find(
            (item) => item.conversationId === selected.id,
          );
          if (state) {
            state.draftBody = body;
            state.updatedAt = new Date().toISOString();
          } else
            draft.conversationStates.push({
              conversationId: selected.id,
              userId: "demo-user",
              draftBody: body,
              updatedAt: new Date().toISOString(),
            });
        });
      else
        void studioCommand("messages", {
          command: "save_draft",
          entityId: selected.id,
          expectedVersion: 0,
          payload: { body },
          reason: "Saved inbox draft",
        }).catch(() => undefined);
    }, 700);
    return () => window.clearTimeout(timer);
  }, [body, selected?.id, isDemo]);

  const sendMessage = async (event: FormEvent) => {
    event.preventDefault();
    const text = body.trim() || (files.length ? "Shared files" : "");
    if (!selected || !text || busy) return;
    setBusy(true);
    setNotice("");
    try {
      const attachments = await uploadShares(files, data.studioId, isDemo);
      if (isDemo) {
        let conversationId = selected.id;
        const messageId = `conversation-message-${crypto.randomUUID()}`;
        store.transact((draft) => {
          if (
            conversationId.startsWith("student:") ||
            conversationId.startsWith("offering:")
          ) {
            conversationId = `conversation-${crypto.randomUUID()}`;
            draft.conversations.push({
              ...selected,
              id: conversationId,
              version: 1,
              lastMessageAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            });
          }
          const message: ConversationMessage = {
            id: messageId,
            conversationId,
            studioId: data.studioId,
            authorRole: role,
            authorName: data.displayName,
            authorUserId: role + ":" + data.students[0]?.id,
            attachments,
            body: text,
            createdAt: new Date().toISOString(),
          };
          draft.conversationMessages.push(message);
        });
        setUndoMessage({ id: messageId, until: Date.now() + 10_000 });
        setSelectedKey(conversationId);
      } else {
        const response = await studioCommand("messages", {
          command: "send",
          expectedVersion: selected.version,
          payload: {
            conversationId:
              selected.id.startsWith("student:") ||
              selected.id.startsWith("offering:")
                ? undefined
                : selected.id,
            studentId: selected.studentId,
            offeringId: selected.offeringId,
            attachments,
            body: text,
          },
          reason: "Sent a studio inbox message",
        });
        const messageId = response.resource.id as string;
        const conversationId = response.resource.conversation_id as string;
        setSelectedKey(conversationId);
        setParams((p) => {
          const next = new URLSearchParams(p);
          next.set("conversation", conversationId);
          return next;
        });
        setUndoMessage({ id: messageId, until: Date.now() + 10_000 });
        await invalidateStudioDomains(queryClient, ["messaging"]);
      }
      setFiles([]);
      setBody("");
      setNotice("Message sent.");
    } catch (reason) {
      setNotice(
        reason instanceof Error ? reason.message : "Message could not be sent.",
      );
    } finally {
      setBusy(false);
    }
  };

  const undoLastMessage = async () => {
    if (!undoMessage) return;
    const target = undoMessage;
    setUndoMessage(undefined);
    try {
      if (isDemo)
        store.transact((draft) => {
          draft.conversationMessages = draft.conversationMessages.filter(
            (item) => item.id !== target.id,
          );
        });
      else {
        await studioCommand("messages", {
          command: "undo",
          entityId: target.id,
          expectedVersion: 1,
          reason: "Undid a just-sent inbox message",
        });
        await invalidateStudioDomains(queryClient, ["messaging"]);
      }
      setNotice("Message undone.");
    } catch (reason) {
      setNotice(
        reason instanceof Error
          ? reason.message
          : "Message could not be undone.",
      );
    }
  };

  const emailRequest = useRef<{ revision: string; key: string } | null>(null);
  const [replacement, setReplacement] =
    useState<StudioSnapshot["outbox"][number]>();
  const replaceId = params.get("replace");
  const openedReplacement = useRef<string | null>(null);
  useEffect(() => {
    if (!replaceId) {
      openedReplacement.current = null;
      return;
    }
    if (role !== "coach" || openedReplacement.current === replaceId) return;
    const source = data.outbox.find(
      (item) =>
        item.id === replaceId &&
        item.eventKey === "manual.email" &&
        ["sent", "cancelled"].includes(item.status),
    );
    if (!source) return;
    openedReplacement.current = replaceId;
    emailRequest.current = null;
    setReplacement(source);
    setEmail({
      recipient: source.recipient,
      subject: source.subject,
      body: source.body,
    });
    setEmailTemplate("custom");
    setEmailOpen(true);
  }, [data.outbox, replaceId, role]);

  const openEmail = (source?: StudioSnapshot["outbox"][number]) => {
    setReplacement(undefined);
    emailRequest.current = null;
    const recipient = source?.recipient || selectedStudent?.email || "";
    setEmail({
      recipient,
      subject: source?.subject || "",
      body: source?.body || "",
    });
    setEmailTemplate("custom");
    setEmailOpen(true);
  };

  const chooseEmailTemplate = (key: keyof typeof emailTemplates) => {
    setEmailTemplate(key);
    const template =
      key === "lesson_payment"
        ? lessonPaymentEmail(
            window.location.origin,
            paymentStudent?.id,
            paymentLesson?.id,
          )
        : emailTemplates[key];
    setEmail((current) => ({
      ...current,
      recipient:
        key === "lesson_payment"
          ? payerEmail || current.recipient
          : current.recipient,
      subject: template.subject,
      body: template.body,
    }));
  };

  const sendEmail = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    const emailStudentId =
      replacement?.studentId ??
      (emailTemplate === "lesson_payment" ? paymentStudent : selectedStudent)
        ?.id;
    try {
      if (isDemo) {
        const id = `outbox-${crypto.randomUUID()}`;
        store.transact((draft) =>
          draft.outbox.push({
            id,
            studentId: emailStudentId,
            channel: "email",
            recipient: email.recipient,
            subject: email.subject,
            body: email.body,
            status: "queued",
            attempts: 0,
            sendAt: new Date(Date.now() + 8_000).toISOString(),
            eventKey: "manual.email",
            version: 1,
            updatedAt: new Date().toISOString(),
          }),
        );
        setUndoEmail({ id, until: Date.now() + 8_000 });
      } else {
        const payload = {
          ...email,
          studentId: emailStudentId,
          template: emailTemplate,
        };
        const revision = JSON.stringify(payload);
        if (emailRequest.current?.revision !== revision)
          emailRequest.current = { revision, key: crypto.randomUUID() };
        const response = await studioCommand("outbox", {
          command: replacement ? "manual_replace" : "manual_send",
          idempotencyKey: emailRequest.current.key,
          entityId: replacement?.id,
          expectedVersion: replacement?.version ?? 0,
          payload,
          reason: `Manually sent ${emailTemplate.replaceAll("_", " ")} email`,
        });
        const until = new Date(response.undoUntil).getTime();
        if (response.resource.status === "queued" && until > Date.now())
          setUndoEmail({ id: response.resource.id, until });
        if (response.replayed) {
          setEmailOpen(false);
          setNotice(
            response.resource.status === "sent"
              ? "Email accepted by Gmail."
              : "This email already has a delivery record. See Recent email.",
          );
          await invalidateStudioDomains(queryClient, ["messaging"]);
          return;
        }
        await invalidateStudioDomains(queryClient, ["messaging"]);
      }
      setEmailOpen(false);
      setNotice("Email queued. You have a few seconds to undo it.");
    } catch (reason) {
      setNotice(
        reason instanceof Error ? reason.message : "Email could not be queued.",
      );
    } finally {
      setBusy(false);
    }
  };

  const resendEmail = async (source: StudioSnapshot["outbox"][number]) => {
    if (busy) return;
    setBusy(true);
    try {
      if (isDemo) openEmail(source);
      else {
        const response = await studioCommand("outbox", {
          command: "resend",
          entityId: source.id,
          expectedVersion: source.version,
          reason: "Coach manually resent an email",
        });
        setUndoEmail({
          id: response.resource.id,
          until: new Date(response.undoUntil).getTime(),
        });
        await invalidateStudioDomains(queryClient, ["messaging"]);
        setNotice("Email queued again. You have a few seconds to undo it.");
      }
    } catch (reason) {
      setNotice(
        reason instanceof Error
          ? reason.message
          : "Email could not be queued again.",
      );
    } finally {
      setBusy(false);
    }
  };

  const undoLastEmail = async () => {
    if (!undoEmail) return;
    const target = undoEmail;
    setUndoEmail(undefined);
    try {
      if (isDemo)
        store.transact((draft) => {
          const item = draft.outbox.find((row) => row.id === target.id);
          if (item) item.status = "cancelled";
        });
      else {
        await studioCommand("outbox", {
          command: "cancel_manual",
          entityId: target.id,
          expectedVersion: 1,
          reason: "Coach undid a manual email send",
        });
        await invalidateStudioDomains(queryClient, ["messaging"]);
      }
      setNotice("Email send undone.");
    } catch (reason) {
      setNotice(
        reason instanceof Error
          ? reason.message
          : "This email has already started sending.",
      );
    }
  };

  const selectedDelivery = params.get("delivery");
  const history =
    role === "coach"
      ? [...data.outbox]
          .sort(
            (a, b) =>
              Number(b.id === selectedDelivery) -
                Number(a.id === selectedDelivery) ||
              b.updatedAt.localeCompare(a.updatedAt),
          )
          .slice(0, 8)
      : [];
  return (
    <div
      className={
        role === "coach" ? "page inbox-page" : "student-page inbox-page"
      }
    >
      <WorkspaceReturn
        from={
          role === "coach"
            ? /^\/coach\/(?:bookings|students\/[^/]+\/lessons)(?:[/?#]|$)/
            : /^\/portal\/lessons\//
        }
        label="Back to lesson"
      />
      {role === "coach" && (
        <WorkspaceReturn
          from={
            /^\/coach\/students\/[^/?#]+(?:[?#]|$|\/(?!lessons(?:[/?#]|$)))/
          }
          label="Back to student"
        />
      )}

      <PageHeader
        title="Inbox"
        action={
          role === "coach" ? (
            <div className="header-actions">
              <button onClick={() => setNewMessageOpen(true)}>
                <Plus />
                New message
              </button>
              <button className="primary-button" onClick={() => openEmail()}>
                <Mail />
                Send email
              </button>
            </div>
          ) : undefined
        }
      />
      {notice && (
        <p className="portal-notice" role="status">
          {notice}
        </p>
      )}
      {(undoMessage || undoEmail) && (
        <div className="undo-send" role="status">
          <span>{undoEmail ? "Email queued" : "Message sent"}</span>
          <button
            onClick={() =>
              void (undoEmail ? undoLastEmail() : undoLastMessage())
            }
          >
            <RotateCcw />
            Undo (
            {Math.max(
              1,
              Math.ceil(((undoEmail || undoMessage)!.until - clock) / 1000),
            )}
            s)
          </button>
        </div>
      )}
      <div
        ref={layout}
        className={`inbox-layout ${selected ? "has-selection" : ""}`}
      >
        <aside className="inbox-threads" aria-label="Conversations">
          <header>
            <strong>Conversations</strong>
            <small>
              {threads.filter((thread) => thread.unread).length} unread
            </small>
          </header>
          <div className="inbox-filters">
            {(["recent", "unread", "drafts"] as const).map((filter) => (
              <button
                key={filter}
                className={threadFilter === filter ? "active" : ""}
                aria-pressed={threadFilter === filter}
                onClick={() => setThreadFilter(filter)}
              >
                {filter}
              </button>
            ))}
          </div>
          {visibleThreads.map((thread) => (
            <button
              key={thread.id}
              className={`${selected?.id === thread.id ? "active" : ""} ${thread.unread ? "unread" : ""}`}
              aria-current={selected?.id === thread.id ? "true" : undefined}
              onClick={() => choose(thread)}
            >
              <span
                className={
                  role !== "coach" &&
                  thread.kind === "direct" &&
                  data.settings.branding.coachProfilePhotoUrl
                    ? "thread-photo"
                    : ""
                }
              >
                {role !== "coach" &&
                thread.kind === "direct" &&
                data.settings.branding.coachProfilePhotoUrl ? (
                  <img
                    src={data.settings.branding.coachProfilePhotoUrl}
                    alt=""
                  />
                ) : thread.kind === "class" ? (
                  <Users />
                ) : (
                  <MessageSquare />
                )}
              </span>
              <div>
                <strong>
                  {thread.title}
                  {thread.unread && <i aria-label="Unread" />}
                </strong>
                <small>
                  {thread.draftBody
                    ? `Draft: ${thread.draftBody}`
                    : thread.subtitle}
                </small>
              </div>
            </button>
          ))}
          {!visibleThreads.length && (
            <EmptyState
              title={
                threadFilter === "unread"
                  ? "No unread messages"
                  : threadFilter === "drafts"
                    ? "No saved drafts"
                    : "No recent conversations"
              }
              detail={
                role === "coach"
                  ? "New message starts a studio conversation."
                  : "Studio conversations will appear here."
              }
            />
          )}
        </aside>
        <section className="inbox-conversation">
          {selected ? (
            <>
              <header>
                <button
                  className="inbox-back"
                  onClick={() =>
                    setParams(
                      (previous) => {
                        const next = new URLSearchParams(previous);
                        next.delete("conversation");
                        next.delete("message");
                        next.set("view", "threads");
                        return next;
                      },
                      { state: navigationState },
                    )
                  }
                  aria-label="Back to conversations"
                >
                  <ArrowLeft />
                </button>
                {role !== "coach" &&
                  selected.kind === "direct" &&
                  data.settings.branding.coachProfilePhotoUrl && (
                    <img
                      className="inbox-coach-photo"
                      src={data.settings.branding.coachProfilePhotoUrl}
                      alt=""
                    />
                  )}
                <div>
                  <h2>{selected.title}</h2>
                  <small>{selected.subtitle}</small>
                  {role === "coach" && selectedStudent && (
                    <div className="inbox-context-links">
                      <Link
                        to={`/coach/students/${encodeURIComponent(selectedStudent.id)}`}
                      >
                        Student record
                      </Link>
                      <Link
                        to={`/coach/students/${encodeURIComponent(selectedStudent.id)}/household`}
                      >
                        Household
                      </Link>
                    </div>
                  )}
                </div>
                {role === "coach" && selectedStudent?.email && (
                  <button onClick={() => openEmail()}>
                    <Mail />
                    Email
                  </button>
                )}
              </header>
              <div className="inbox-messages" aria-live="polite">
                {messages.map((message) => (
                  <article
                    key={message.id}
                    id={`inbox-message-${message.id}`}
                    style={
                      targetMessage === message.id
                        ? { outline: "2px solid var(--gold)", outlineOffset: 2 }
                        : undefined
                    }
                    className={
                      message.authorRole === role ||
                      (role === "coach" && message.authorRole === "coach")
                        ? "mine"
                        : "theirs"
                    }
                  >
                    <small>
                      {selected.kind === "class" &&
                      role !== "coach" &&
                      message.authorRole !== "coach"
                        ? "You"
                        : message.authorName}
                    </small>
                    <p>{message.body}</p>
                    <SharedFiles files={message.attachments} demo={isDemo} />
                    <time>
                      {formatStudioDateTime(
                        message.createdAt,
                        data.settings.timezone,
                      )}
                    </time>
                  </article>
                ))}
                {!messages.length && (
                  <EmptyState
                    title="Start the conversation"
                    detail={
                      selected.kind === "class"
                        ? "Coach announcements go to the class. Replies are private to the coach."
                        : "Messages stay private between the studio and this household."
                    }
                  />
                )}
              </div>
              <form className="inbox-composer" onSubmit={sendMessage}>
                {selected.kind === "class" && (
                  <small style={{ gridColumn: "1/-1" }}>
                    {role === "coach"
                      ? "Everyone enrolled can see your posts and files."
                      : "Only the coach can see your replies."}
                  </small>
                )}
                <label htmlFor="inbox-message">Message</label>
                <WritingArea
                  id="inbox-message"
                  maxLength={4000}
                  value={body}
                  onChange={(event) => setBody(event.target.value)}
                  placeholder="Write a clear, helpful message…"
                />
                <button
                  className="primary"
                  aria-label={busy ? "Sending…" : "Send"}
                  disabled={busy || (!body.trim() && !files.length)}
                >
                  <Send />
                  {busy ? "Sending…" : "Send"}
                </button>
                {role === "coach" && (
                  <FileDrop files={files} onChange={setFiles} disabled={busy} />
                )}
              </form>
            </>
          ) : (
            <EmptyState
              title="Choose a conversation"
              detail="Select a student, household, or group class to begin."
            />
          )}
        </section>
      </div>
      <CommunicationActivity isDemo={isDemo} />
      {role === "coach" && (
        <details
          id="delivery-history"
          className="inbox-email-history"
          open={selectedDelivery ? true : undefined}
        >
          <summary>Recent email</summary>
          <header>
            <div>
              <strong>Recent email</strong>
              <Link to="/coach/settings?panel=communications#communications-delivery">
                Manage Outbox
              </Link>
            </div>
          </header>
          <div className="table-list">
            {history.map((item) => (
              <article key={item.id}>
                <Mail />
                <div>
                  <strong>{item.subject}</strong>
                  <small>{item.recipient}</small>
                </div>
                <Status
                  tone={
                    item.status === "sent"
                      ? "good"
                      : item.status === "failed"
                        ? "danger"
                        : "neutral"
                  }
                >
                  {item.deliveryMode === "held" &&
                  ["queued", "approved", "draft", "failed"].includes(
                    item.status,
                  )
                    ? "Held"
                    : item.status}
                </Status>
                {item.eventKey === "campaign.email" ? (
                  <small>Campaign</small>
                ) : item.status === "sent" &&
                  item.eventKey === "manual.email" ? (
                  <button
                    disabled={busy}
                    onClick={() => void resendEmail(item)}
                  >
                    Send again
                  </button>
                ) : null}
              </article>
            ))}
            {!history.length && (
              <EmptyState
                title="No email history"
                detail="Manually sent and automated email will appear here."
              />
            )}
          </div>
        </details>
      )}
      {newMessageOpen && (
        <Dialog
          title="New message"
          description="Household messages share one private thread."
          onClose={() => setNewMessageOpen(false)}
        >
          <div className="recipient-picker">
            <label>
              <Search />
              Find a person or class
              <input
                autoFocus
                value={recipientSearch}
                onChange={(event) => setRecipientSearch(event.target.value)}
                placeholder="Start typing a name or email…"
              />
            </label>
            <div>
              {recipients.map((recipient) => (
                <button
                  key={recipient.key}
                  onClick={() => choose(recipient.thread)}
                >
                  <span>
                    <strong>{recipient.title}</strong>
                    <small>{recipient.subtitle}</small>
                  </span>
                  <MessageSquare />
                </button>
              ))}
              {!recipients.length && (
                <EmptyState
                  title="No match"
                  detail="Try a different name or email address."
                />
              )}
            </div>
          </div>
        </Dialog>
      )}
      {emailOpen && (
        <Dialog
          title="Send email"
          description="The email waits eight seconds before delivery so you can undo an accidental send."
          onClose={() => !busy && setEmailOpen(false)}
        >
          <form className="workflow-form" onSubmit={sendEmail}>
            <label>
              Template
              <select
                value={emailTemplate}
                onChange={(event) =>
                  chooseEmailTemplate(
                    event.target.value as keyof typeof emailTemplates,
                  )
                }
              >
                {Object.entries(emailTemplates).map(([key, value]) => (
                  <option key={key} value={key}>
                    {value.label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Recipient
              <input
                type="email"
                required
                value={email.recipient}
                onChange={(event) =>
                  setEmail({ ...email, recipient: event.target.value })
                }
              />
            </label>
            <label className="full">
              Subject
              <input
                required
                value={email.subject}
                onChange={(event) =>
                  setEmail({ ...email, subject: event.target.value })
                }
              />
            </label>
            <label className="full">
              Message
              <WritingArea
                rows={8}
                required
                value={email.body}
                onChange={(event) =>
                  setEmail({ ...email, body: event.target.value })
                }
              />
            </label>
            <div className="form-actions full">
              <button type="button" onClick={() => setEmailOpen(false)}>
                Cancel
              </button>
              <button className="primary" disabled={busy}>
                {busy ? "Queuing…" : "Queue email"}
              </button>
            </div>
          </form>
        </Dialog>
      )}
    </div>
  );
}
