import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import * as commands from "../data/bookingCommands";
import { describe, expect, it, vi } from "vitest";
import { App } from "./App";
import { demoSnapshot } from "../data/demo";
import { TodayView } from "../features/coach/StudioToday";
import { StudentHome } from "../features/student/StudentPortalHome";
import { Payments } from "../features/student/StudentPortalPayments";
import { StudioStoreProvider } from "../state/StudioStore";

function renderApp(path: string) {
  return render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <MemoryRouter initialEntries={[path]}>
        <App />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const body = "Keep the complete closing instruction.";
function seedNote() {
  window.localStorage.setItem(
    "stage-story-studio-core-v2",
    JSON.stringify({
      notes: [
        {
          id: "density-note",
          version: 1,
          updatedAt: "2026-10-05T10:00:00Z",
          studentId: "student-maya",
          lessonId: "lesson-maya-next",
          title: "Scene work",
          status: "published",
          body,
          bodyHtml: `<p><strong>Scene objective</strong></p><p>${body}</p><script>window.bad = true</script><img src="x" onerror="window.bad = true">`,
        },
      ],
    }),
  );
}

describe("content disclosure and decision context", () => {
  it("keeps the home payment summary focused on lessons, invoices and packages", () => {
    const data = structuredClone(demoSnapshot);
    const student = data.students[0];
    student.isMinor = false;
    data.payments = [];
    data.lessons = [];
    data.packages = [1, 2].map((index) => ({
      id: `lot-${index}`,
      studentId: student.id,
      name: `Purchased package ${index}`,
      priceMinor: 10000,
      currency: "USD",
      version: 1,
      updatedAt: "2026-10-05T00:00:00Z",
    }));
    data.creditEntries = data.packages.map((pkg) => ({
      id: `credit-${pkg.id}`,
      packageId: pkg.id,
      kind: "purchase",
      quantity: 2,
      reason: "Purchase",
      createdAt: "2026-10-05T00:00:00Z",
    }));
    render(
      <MemoryRouter>
        <QueryClientProvider client={new QueryClient()}>
          <StudentHome data={data} base="/portal" isDemo />
        </QueryClientProvider>
      </MemoryRouter>,
    );
    const account = screen.getByRole("region", { name: "Account" });
    expect(account).toHaveTextContent("Invoices and packages");
    expect(account).not.toHaveTextContent(/credit/i);
    expect(account).not.toHaveTextContent("$0.00");
    expect(
      within(account).getByRole("button", { name: /View payments/ }),
    ).toBeVisible();
  });
  it("keeps learner payment and refund receipts accessible on request", async () => {
    const user = userEvent.setup();
    const data = structuredClone(demoSnapshot);
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <StudioStoreProvider>
            <Payments data={data} isDemo />
          </StudioStoreProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    const receipts = data.payments.filter(
      (item) =>
        item.studentId === data.students[0].id &&
        !item.accountCredit &&
        (item.kind === "payment" || item.kind === "refund"),
    );
    const summary = screen.getByText(`Payment history (${receipts.length})`);
    const details = summary.closest("details")!;
    expect(details).not.toHaveAttribute("open");
    await user.click(summary);
    expect(details).toHaveAttribute("open");
    expect(details.querySelectorAll(".payment-history-row")).toHaveLength(
      receipts.length,
    );
    expect(details).not.toHaveTextContent(/credit/i);
  });
  it("keeps full queues reachable from the three-region coach dashboard", async () => {
    const user = userEvent.setup();
    renderApp("/coach");
    await user.click(
      await screen.findByText("All studio queues", { exact: true }),
    );
    const rail = screen.getByRole("navigation", {
      name: "Related studio queues",
    });
    expect(document.querySelector(".operational-counts")).toBeNull();
    expect(document.querySelector(".home-today-link")).toBeNull();
    expect(
      within(rail).getByRole("link", { name: "Communications" }),
    ).toHaveAttribute("href", "/coach/inbox");
    expect(within(rail).getByRole("link", { name: "Finance" })).toHaveAttribute(
      "href",
      "/coach/finance",
    );
    expect(screen.queryByText("Today at a glance")).not.toBeInTheDocument();
  });
  it("keeps saved-method renewal consent visible before checkout", async () => {
    const user = userEvent.setup();
    const data = structuredClone(demoSnapshot);
    const definition = data.packageDefinitions[0];
    data.packageBillingOptions = [
      {
        id: "renewal-option",
        studioId: data.studioId,
        definitionId: definition.id,
        renewalMode: "balance_threshold",
        balanceThreshold: 1,
        active: true,
        version: 1,
        updatedAt: "2026-10-05T00:00:00Z",
      },
    ];
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <StudioStoreProvider>
            <Payments data={data} isDemo />
          </StudioStoreProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await user.click(screen.getByRole("button", { name: "Buy package" }));
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Purchase option" }),
      "balance_threshold",
    );
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveTextContent(
      "you authorize Coach’D to charge the saved payment method",
    );
    expect(dialog).toHaveTextContent("You can turn this off later.");
    expect(
      within(dialog).getByRole("button", {
        name: "Continue to secure checkout",
      }),
    ).toBeVisible();
  });
  async function openImport(change = false) {
    const user = userEvent.setup();
    const data = structuredClone(demoSnapshot);
    data.integrationImports = [
      {
        id: "density-import",
        studioId: data.studioId,
        provider: "google_calendar",
        externalId: "fixture",
        detectedSource: "google_calendar",
        status: "needs_review",
        confidence: 0.8,
        createdAt: "2026-10-05T10:00:00Z",
        updatedAt: "2026-10-05T10:00:00Z",
        payload: { candidate: {}, ...(change && { changeType: "reschedule" }) },
      },
    ];
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <StudioStoreProvider>
            <TodayView data={data} isDemo />
          </StudioStoreProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await user.click(screen.getByText("All studio queues", { exact: true }));
    const queue = screen
      .getByRole("heading", { name: "Verify imported lessons" })
      .closest("section")!;
    await user.click(within(queue).getByRole("button", { name: "Verify" }));
    return user;
  }
  it.each(["Ignore signal", "Create & attach lesson"])(
    "closes %s once after delayed first-attempt success",
    async (action) => {
      const user = await openImport();
      let finish!: () => void;
      const command = vi
        .spyOn(commands, "studioCommand")
        .mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              finish = () => resolve({});
            }),
        );
      try {
        await user.type(screen.getByLabelText("Full name"), "Example Learner");
        const dialog = screen.getByRole("dialog");
        await user.dblClick(
          within(dialog).getByRole("button", { name: action }),
        );
        await user.keyboard("{Escape}");
        await user.click(dialog.parentElement!);
        expect(
          within(dialog).getByRole("button", { name: "Close" }),
        ).toBeDisabled();
        expect(dialog).toBeVisible();
        expect(command).toHaveBeenCalledTimes(1);
        finish();
        await waitFor(() => expect(dialog).not.toBeInTheDocument());
        expect(command).toHaveBeenCalledTimes(1);
      } finally {
        command.mockRestore();
      }
    },
  );
  it.each(["Ignore signal", "Create & attach lesson"])(
    "protects %s through failure and retry",
    async (action) => {
      const user = await openImport();
      const command = vi.spyOn(commands, "studioCommand");
      let fail!: (reason: Error) => void;
      command
        .mockImplementationOnce(
          () =>
            new Promise((_, reject) => {
              fail = reject;
            }),
        )
        .mockResolvedValueOnce({});
      await user.type(screen.getByLabelText("Full name"), "Example Learner");
      const button = screen.getByRole("button", { name: action });
      await user.dblClick(button);
      expect(command).toHaveBeenCalledTimes(1);
      const dialog = screen.getByRole("dialog");
      await user.click(within(dialog).getByRole("button", { name: "Close" }));
      await user.keyboard("{Escape}");
      await user.click(dialog.parentElement!);
      expect(dialog).toBeVisible();
      expect(dialog.querySelector("form")).toHaveAttribute("aria-busy", "true");
      fail(new Error("Try again"));
      expect(await within(dialog).findByRole("alert")).toHaveTextContent(
        "Try again",
      );
      expect(screen.getByLabelText("Full name")).toHaveValue("Example Learner");
      await user.click(button);
      expect(command.mock.calls[1][1]).toEqual(command.mock.calls[0][1]);
      expect(dialog).not.toBeInTheDocument();
      command.mockRestore();
    },
  );
  it("keeps provider changes on the existing learner", async () => {
    await openImport(true);
    expect(
      screen.getByRole("radio", { name: "Link an existing student" }),
    ).toBeChecked();
    expect(
      screen.getByRole("radio", { name: "Create an interested student" }),
    ).toBeDisabled();
  });
  it("keeps import consequences visible even when the provider has no date", async () => {
    const user = await openImport();
    const existing = screen.getByRole("radio", {
      name: "Link an existing student",
    });
    expect(
      screen.getByRole("radio", { name: "Create an interested student" }),
    ).toBeChecked();
    await user.click(existing);
    expect(existing).toBeChecked();
    await user.keyboard("{ArrowRight}");
    expect(
      screen.getByRole("radio", { name: "Create an interested student" }),
    ).toHaveFocus();
    expect(screen.getByRole("dialog")).toHaveTextContent(
      "Confirming creates or links this lesson in the selected student profile.",
    );
  });
  it("keeps the full welcome message retrievable without hiding primary actions", async () => {
    const user = userEvent.setup();
    const message = "Welcome to the studio. ".repeat(30);
    window.localStorage.setItem(
      "stage-story-studio-core-v2",
      JSON.stringify({ settings: { welcomeMessage: message } }),
    );
    renderApp("/portal");
    const summary = await screen.findByText(
      "More studio actions",
      {},
      { timeout: 10000 },
    );
    const details = summary.closest("details")!;
    expect(details).not.toHaveAttribute("open");
    expect(
      screen.getByRole("link", { name: "Message coach" }),
    ).toBeInTheDocument();
    await user.click(summary);
    expect(details).toHaveAttribute("open");
    expect(details.querySelector("p")?.textContent).toBe(message);
  });

  it("expands a complete sanitized lesson note and keeps its title visible", async () => {
    seedNote();
    const user = userEvent.setup();
    renderApp("/portal/lessons/lesson-maya-next");
    const summary = await screen.findByText("Read Scene work");
    const details = summary.closest("details")!;
    expect(details).not.toHaveAttribute("open");
    expect(summary).toBeVisible();
    await user.click(summary);
    expect(details).toHaveAttribute("open");
    expect(within(details).getByText(body)).toBeInTheDocument();
    expect(details.querySelector("strong")?.textContent).toBe(
      "Scene objective",
    );
    expect(details.querySelector("script, [onerror]")).toBeNull();
  });

  it("shows the complete note immediately in a requested note dialog", async () => {
    seedNote();
    const user = userEvent.setup();
    renderApp("/portal/notes");
    await user.click(await screen.findByRole("button", { name: /1 note/ }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText(body)).toBeInTheDocument();
    expect(dialog.querySelector("details, script, [onerror]")).toBeNull();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("reveals campaign fields and opens the complete preview before queuing", async () => {
    const user = userEvent.setup();
    renderApp("/coach/campaigns");
    const help = await screen.findByText("Personalization fields");
    expect(help.closest("details")).not.toHaveAttribute("open");
    await user.click(help);
    expect(help.closest("details")).toHaveTextContent("{{unsubscribeUrl}}");
    await user.type(screen.getByLabelText("Name"), "Studio news");
    await user.type(screen.getByLabelText("Subject"), "Hello");
    const body = screen.getAllByRole("textbox", { name: "Text" })[1];
    await user.clear(body);
    await user.type(body, "Complete campaign message.");
    await user.click(screen.getByRole("button", { name: "3. Preview" }));
    const preview = screen.getByTitle("Campaign email preview");
    expect(preview.getAttribute("srcdoc")).toContain(
      "Complete campaign message.",
    );
    expect(preview.getAttribute("srcdoc")).toContain(
      "Unsubscribe from studio campaigns",
    );
    await user.click(screen.getByRole("button", { name: "4. Review" }));
    expect(
      screen.queryByRole("button", { name: "Confirm send" }),
    ).not.toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: "Prepare authoritative review" }),
    );
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Connect a studio to save or queue campaigns",
    );
  });

  it("keeps coach booking override and notification consequences in the dialog", async () => {
    const user = userEvent.setup();
    renderApp("/coach/bookings");
    await user.click(
      await screen.findByRole("button", { name: "New booking" }),
    );
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveAccessibleDescription(
      "May override public notice and pricing. Future bookings are audited and queue calendar and email work.",
    );
    expect(dialog.querySelector("header details")).toBeNull();
    await user.selectOptions(screen.getByLabelText("Entry type"), "historical");
    expect(dialog).toHaveAccessibleDescription(
      "Historical records are audited. Attendance and financial treatment are explicit; Calendar and notifications are suppressed.",
    );
  });

  it("retains labeled student creation and dialog focus behavior without its introduction", async () => {
    const user = userEvent.setup();
    renderApp("/coach/students");
    const trigger = await screen.findByRole("button", { name: "Add student" });
    await user.click(trigger);
    const dialog = screen.getByRole("dialog", { name: "Add student" });
    expect(dialog).not.toHaveAttribute("aria-describedby");
    expect(
      within(dialog).getByRole("button", { name: "Close" }),
    ).toHaveAccessibleName("Close");
    await user.keyboard("{Escape}");
    expect(trigger).toHaveFocus();
  });
});
