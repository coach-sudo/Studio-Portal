import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { it, expect, vi, afterEach } from "vitest";
import { App } from "../../app/App";
import { scopeStudioSnapshot } from "../../state/StudioStore";
import { demoSnapshot } from "../../data/demo";
afterEach(() => vi.unstubAllGlobals());
// Node 22's Response expects a browser File stream, which jsdom omits.
function uploadFile(name: string, type: string) {
  const bytes = new TextEncoder().encode("notes");
  const file = new File([bytes], name, { type });
  if (!file.stream)
    Object.defineProperty(file, "stream", {
      value: () => new Response(bytes).body,
    });
  return file;
}
function open(path: string) {
  vi.stubGlobal("caches", { open: async () => ({ put: vi.fn() }) });
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[path]}>
        <App />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
it("keeps the meeting and enrollment in one class summary", async () => {
  const view = open("/coach/classes/offering-scene-night");
  await screen.findByText("Edit class guide");
  const facts = view.container.querySelector(".class-summary-grid")!;
  expect(facts.querySelectorAll("time")).toHaveLength(1);
  expect(facts).toHaveTextContent("5 of 8");
  expect(facts).toHaveTextContent("In person");
});
it("saves a mapped address and shares dropped materials", async () => {
  const user = userEvent.setup();
  const view = open("/coach/classes/offering-scene-night");
  await user.click(await screen.findByText("Edit class guide"));
  fireEvent.change(screen.getByLabelText(/Street address/), {
    target: { value: "2 Main St & Park" },
  });
  await user.click(screen.getByText("Save guide"));
  expect(await screen.findByText("Open in Maps")).toHaveAttribute(
    "href",
    "https://www.google.com/maps/search/?api=1&query=2%20Main%20St%20%26%20Park",
  );
  fireEvent.drop(view.container.querySelector(".share-drop")!, {
    dataTransfer: {
      files: [uploadFile("scene.pdf", "application/pdf")],
    },
  });
  await user.click(screen.getByText("Share with class"));
  expect(
    await screen.findByRole("button", { name: "scene.pdf" }),
  ).toBeInTheDocument();
});
it("sends an attachment without text in a private thread", async () => {
  const user = userEvent.setup();
  const view = open("/coach/inbox?student=student-maya");
  await screen.findByText("Attach files or drop here");
  await user.upload(
    view.container.querySelector('input[type="file"]')!,
    uploadFile("sides.txt", "text/plain"),
  );
  await user.click(screen.getByRole("button", { name: "Send" }));
  expect(
    await screen.findByRole("button", { name: "sides.txt" }),
  ).toBeInTheDocument();
});
it("excludes classmate names and messages, including for guardians", () => {
  const data = structuredClone(demoSnapshot);
  const p = data.lessonParticipants.find(
    (p) => p.lessonId === "lesson-scene-night",
  )!;
  data.lessonParticipants.push({
    ...p,
    studentId: "other",
    bookingId: undefined,
    displayName: "Other student",
  });
  data.conversationMessages.push({
    ...data.conversationMessages[0],
    conversationId: "conversation-scene-night",
    authorName: "Other student",
    authorRole: "student",
    authorUserId: "other",
  });
  for (const role of ["student", "guardian"] as const) {
    const scoped = scopeStudioSnapshot(data, role, p.studentId);
    expect(scoped.serviceOfferings).toHaveLength(1);
    expect(JSON.stringify(scoped.lessonParticipants)).not.toContain(
      "Other student",
    );
    expect(scoped.conversationMessages).toHaveLength(0);
  }
  p.status = "cancelled";
  expect(
    scopeStudioSnapshot(data, "student", p.studentId).serviceOfferings,
  ).toHaveLength(0);
});

it("does not treat a missing offering query as a match for a null database column", async () => {
  const first = demoSnapshot.conversations.find(
    (row) => row.kind === "direct",
  )!;
  const previous = first.offeringId;
  try {
    Object.assign(first, { offeringId: null });
    open("/coach/inbox?student=student-liam");
    expect(
      await screen.findByRole("heading", { name: /^Liam/ }),
    ).toBeInTheDocument();
  } finally {
    first.offeringId = previous;
  }
});
it("prefers the requested classroom over the student context", async () => {
  open("/coach/inbox?student=student-maya&offering=offering-scene-night");
  expect(
    await screen.findByRole("heading", { name: "August Scene Night" }),
  ).toBeInTheDocument();
});
