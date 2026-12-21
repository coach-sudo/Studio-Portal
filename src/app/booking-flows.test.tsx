import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { demoSnapshot } from "../data/demo";
import { App } from "./App";

const renderApp = (path: string) =>
  render(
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

describe("interactive booking flows", () => {
  it("requires explicit authorization after displaying the dates and amounts", async () => {
    const user = userEvent.setup();
    const data = structuredClone(demoSnapshot);
    data.settings.bookingDefaults.installments = {
      enabled: true,
      count: 2,
    };
    const offering = data.serviceOfferings.find(
      (o) => o.id === "offering-scene-night",
    )!;
    const lesson = data.lessons.find((l) => l.offeringId === offering.id)!;
    offering.startsAt = lesson.startsAt = new Date(
      Date.now() + 45 * 86400000,
    ).toISOString();
    offering.endsAt = lesson.endsAt = new Date(
      Date.parse(lesson.startsAt) + 7200000,
    ).toISOString();
    data.bookingServices.find(
      (s) => s.slug === "scene-night",
    )!.paymentPolicies = ["pay_now", "installments"];
    window.localStorage.setItem(
      "stage-story-studio-core-v2",
      JSON.stringify(data),
    );
    renderApp("/book/scene-night?offering=offering-scene-night");
    await user.type(await screen.findByLabelText("Student name"), "Alex Smith");
    await user.type(screen.getByLabelText("Student email"), "alex@example.com");
    await user.click(screen.getByRole("button", { name: /review payment/i }));
    await user.click(screen.getByRole("button", { name: /installments/i }));
    const review = within(
      screen.getByRole("region", { name: "Automatic payment schedule" }),
    );
    expect(review.getAllByText("$32.50")).toHaveLength(2);
    await user.click(
      screen.getByRole("checkbox", { name: /terms and conditions/i }),
    );
    const submit = screen.getByRole("button", { name: /^confirm booking$/i });
    expect(submit).toBeDisabled();
    await user.click(
      review.getByRole("checkbox", { name: /I authorize saving/ }),
    );
    expect(submit).toBeEnabled();
    const frequency = review.getByRole("combobox", {
      name: "Payment frequency",
    });
    expect(frequency).toHaveValue("weekly");
    const weekly = review.getAllByText("$32.50")[1].parentElement!.textContent;
    await user.selectOptions(frequency, "biweekly");
    expect(
      review.getAllByText("$32.50")[1].parentElement!.textContent,
    ).not.toEqual(weekly);
    expect(submit).toBeDisabled();
    await user.selectOptions(frequency, "monthly");
    expect(frequency).toHaveValue("monthly");
    expect(review.getByRole("checkbox")).not.toBeChecked();
    await user.click(review.getByRole("checkbox"));
    expect(submit).toBeEnabled();
    await user.selectOptions(frequency, "weekly");
    expect(submit).toBeDisabled();
  });
  it("saves only the installment count in Booking rules", async () => {
    const user = userEvent.setup();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    try {
      renderApp("/coach/settings?panel=booking");
      await user.click(
        await screen.findByRole("switch", {
          name: /Offer automatic installments/,
        }),
      );
      await user.selectOptions(
        screen.getByLabelText(/Number of payments/),
        "3",
      );
      expect(
        screen.getByText(/last charge must be at least 24 hours/),
      ).toBeInTheDocument();
      await user.click(
        screen.getByRole("button", { name: "Save booking setup" }),
      );
      await screen.findByText("Booking rules saved.");
      expect(screen.getByLabelText(/Number of payments/)).toHaveValue("3");
      expect(screen.queryByLabelText(/Payment frequency/)).toBeNull();
    } finally {
      confirm.mockRestore();
    }
  });
  it("sorts and filters lessons and resets the controls when switching catalogs", async () => {
    const user = userEvent.setup();
    renderApp("/book");
    const sort = await screen.findByRole("combobox", { name: "Sort by" });
    await user.selectOptions(sort, "name");
    const titles = screen
      .getAllByRole("heading", { level: 3 })
      .map((h) => h.textContent || "");
    expect(titles).toEqual([...titles].sort((a, b) => a.localeCompare(b)));
    await user.click(screen.getByRole("button", { name: "Filter" }));
    await user.selectOptions(screen.getByLabelText("Format"), "in_person");
    expect(
      screen.getByRole("button", { name: "Filter (1)" }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("link", { name: "Group classes" }));
    expect(
      await screen.findByRole("combobox", { name: "Sort by" }),
    ).toHaveValue("default");
    expect(screen.getByRole("button", { name: "Filter" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
  });
  it("schedules and removes only the selected dates for an existing group class", async () => {
    const user = userEvent.setup();
    renderApp("/coach/bookings");
    await user.click(await screen.findByText("Scheduling configuration"));
    await user.click(screen.getByRole("button", { name: "Classes" }));
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    try {
      await user.click(screen.getByRole("button", { name: "Delete offering" }));
      expect(confirm).not.toHaveBeenCalled();
      expect(
        screen.getByText(/without registration history/),
      ).toBeInTheDocument();
      await user.click(
        screen.getByRole("button", { name: "Schedule group class" }),
      );
      const dialog = within(
        screen.getByRole("dialog", { name: "Schedule group class" }),
      );
      expect(
        dialog.queryByLabelText(/Offering title|Description|Capacity/),
      ).toBeNull();
      expect(dialog.getByText(/8 seats/)).toHaveTextContent(/65/);
      await user.click(dialog.getByRole("button", { name: /Add day/ }));
      await user.click(dialog.getByRole("button", { name: "Save" }));
      const buttons = screen.getAllByRole("button", {
        name: "Delete offering",
      });
      expect(buttons).toHaveLength(2);
      await user.click(buttons[1]);
      expect(confirm).toHaveBeenCalledWith(
        expect.stringMatching(/Scene Night.*2 scheduled days/),
      );
      expect(
        screen.getAllByRole("button", { name: "Delete offering" }),
      ).toHaveLength(1);
    } finally {
      confirm.mockRestore();
    }
  });
  it("connects private lessons to scheduled classes and opens the exact registration", async () => {
    const user = userEvent.setup();
    renderApp("/book");
    const classes = await screen.findByRole("link", { name: "Group classes" });
    expect(classes).toHaveAttribute("href", "/classes");
    expect(screen.queryByText("Scene Night")).not.toBeInTheDocument();
    await user.click(classes);
    expect(await screen.findByText("Scene Night")).toBeInTheDocument();
    expect(
      screen.getByText(/A collaborative scene-work lab/),
    ).toBeInTheDocument();
    expect(screen.queryByText("August Scene Night")).toBeNull();
    expect(
      screen.getByRole("link", { name: "Private lessons" }),
    ).toHaveAttribute("href", "/book");
    expect(screen.queryByText("View times")).not.toBeInTheDocument();
    const link = screen.getByRole("link", { name: /^Register · Scene Night · / });
    expect(link).toHaveAttribute(
      "href",
      "/book/scene-night?offering=offering-scene-night",
    );
    expect(link.closest("article")?.querySelector("time")).toHaveAttribute(
      "datetime",
    );
    await user.click(link);
    expect(await screen.findByLabelText("Student name")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /choose a time/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "All group classes" }),
    ).toHaveAttribute("href", "/classes");
    await user.type(screen.getByLabelText("Student name"), "Alex Smith");
    await user.type(screen.getByLabelText("Student email"), "alex@example.com");
    await user.click(screen.getByRole("button", { name: /review payment/i }));
    await user.click(
      screen.getByRole("checkbox", { name: /terms and conditions/i }),
    );
    await user.click(
      screen.getByRole("button", { name: /^confirm booking$/i }),
    );
    expect(
      await screen.findByText("Demo booking confirmed"),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("link", { name: "Manage booking" }));
    expect(
      await screen.findByRole("button", { name: "Cancel booking" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Reschedule" }),
    ).not.toBeInTheDocument();
  });
  it("keeps a registered class manageable after it leaves the catalog", async () => {
    const mock = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (url) => {
        const body = String(url).includes("/manage?")
          ? {
              id: "booking",
              reference: "EXAMPLE",
              service_id: "closed-service",
              offering_id: "closed-date",
              status: "confirmed",
              payment_status: "paid",
              location: "google_meet",
              starts_at: "2031-05-21T14:00:00Z",
              ends_at: "2031-05-21T15:00:00Z",
              policy_snapshot: { cancellationWindowHours: 48 },
            }
          : {
              studio: { name: "My Studio", branding: {} },
              services: [],
              offerings: [],
            };
        return Response.json(body);
      });
    try {
      renderApp("/booking/registered-class-token");
      expect(
        await screen.findByRole("button", { name: "Cancel booking" }),
      ).toBeInTheDocument();
      expect(screen.getByText(/EXAMPLE/)).toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: "Reschedule" }),
      ).not.toBeInTheDocument();
    } finally {
      mock.mockRestore();
    }
  });
  it("never turns an expired registration link into a time search", async () => {
    renderApp("/book/scene-night?offering=gone");
    expect(
      await screen.findByText(/selection is no longer available/),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText("Student name")).not.toBeInTheDocument();
  });
  it("previews color arrangements and keeps the choice in booking settings", async () => {
    const user = userEvent.setup();
    renderApp("/coach/settings?panel=public");
    const preview = await screen.findByRole("region", {
      name: "Booking page preview",
    });
    await user.click(screen.getByRole("button", { name: "Studio colors" }));
    const swatches = screen.getByRole("group", { name: "Main color" });
    await user.click(within(swatches).getByRole("button", { name: "Accent" }));
    const original = preview.style.getPropertyValue("--book-primary");
    await user.click(screen.getByRole("button", { name: "Bold background" }));
    expect(preview.style.getPropertyValue("--book-bg")).toBe(original);
    await user.click(
      screen.getByRole("button", { name: "Save booking pages" }),
    );
    await screen.findByText("Booking pages saved.");
    await user.click(screen.getByRole("button", { name: "Headshot and bio" }));
    await user.click(
      screen.getByRole("button", { name: "Public booking pages" }),
    );
    expect(
      await screen.findByRole("button", { name: "Bold background" }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Accent" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(
      screen.getByRole("button", { name: "Studio colors" }),
    ).toHaveAttribute("aria-pressed", "true");
  });
  it("previews, saves and removes the group class header in Settings", async () => {
    const user = userEvent.setup();
    renderApp("/coach/settings?panel=public");
    const input = await screen.findByLabelText("Group class header photo");
    await user.upload(
      input,
      new window.File(["banner"], "cover.png", { type: "image/png" }),
    );
    expect(input).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(
      await screen.findByAltText("Group class header preview"),
    ).toHaveAttribute("src", expect.stringMatching(/^data:image\/png/));
    const link = screen.getByLabelText(/Banner link/);
    await user.type(link, "javascript:alert(1)");
    await user.click(
      screen.getByRole("button", { name: "Save booking pages" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent("banner link");
    await user.clear(link);
    await user.type(link, "https://example.com/workshop");
    await user.type(
      screen.getByLabelText(/Photo description/),
      "Acting workshop",
    );
    await user.click(
      screen.getByRole("button", { name: "Save booking pages" }),
    );
    await screen.findByText("Booking pages saved.");
    await user.click(screen.getByRole("button", { name: "Headshot and bio" }));
    await user.click(
      screen.getByRole("button", { name: "Public booking pages" }),
    );
    expect(await screen.findByLabelText(/Photo description/)).toHaveValue(
      "Acting workshop",
    );
    const savedLink = screen.getByLabelText(/Banner link/);
    expect(savedLink).toHaveValue("https://example.com/workshop");
    const preview = within(
      screen.getByRole("region", { name: "Booking page preview" }),
    );
    const group = screen.getByRole("group", { name: "Page preview" });
    await user.click(
      within(group).getByRole("button", { name: "Group classes" }),
    );
    const banner = preview.getByRole("link", {
      name: /Acting workshop.*new tab/,
    });
    expect(banner).toHaveAttribute("href", "https://example.com/workshop");
    expect(banner).toHaveAttribute("target", "_blank");
    await user.clear(savedLink);
    expect(preview.queryByRole("link")).toBeNull();
    expect(preview.getByAltText("Acting workshop")).toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: "Remove header photo" }),
    );
    await user.click(
      screen.getByRole("button", { name: "Save booking pages" }),
    );
    await screen.findByText("Booking pages saved.");
    expect(
      screen.queryByAltText("Group class header preview"),
    ).not.toBeInTheDocument();
  });
  it("finds and saves a public bio from Settings", async () => {
    const user = userEvent.setup();
    renderApp("/coach/settings");
    await user.type(
      await screen.findByRole("searchbox", { name: "Search settings" }),
      "headshot",
    );
    await user.click(screen.getByRole("button", { name: "Headshot and bio" }));
    await user.clear(await screen.findByLabelText(/Short bio/));
    await user.type(
      await screen.findByLabelText(/Short bio/),
      "Welcome to my studio.",
    );
    await user.click(screen.getByRole("button", { name: "Save introduction" }));
    expect(await screen.findByText("Introduction saved.")).toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: "Public booking pages" }),
    );
    expect(
      await screen.findByRole("link", { name: /\/classes$/ }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Headshot and bio" }));
    expect(await screen.findByLabelText(/Short bio/)).toHaveValue(
      "Welcome to my studio.",
    );
  });
  it("creates a demo booking through every public step", async () => {
    const user = userEvent.setup();
    renderApp("/book/private-acting-coaching");
    await user.click(
      await screen.findByRole("button", { name: /google meet/i }),
    );
    await user.click(screen.getByRole("button", { name: /choose a time/i }));
    const slots = await screen.findAllByRole("button", { name: /(?:am|pm)/i });
    await user.click(slots[0]);
    await user.click(screen.getByRole("button", { name: /continue/i }));
    await user.type(screen.getByLabelText("Student name"), "Jordan Rivera");
    await user.type(
      screen.getByLabelText("Student email"),
      "jordan@example.com",
    );
    await user.click(screen.getByRole("button", { name: /review payment/i }));
    await user.click(
      screen.getByRole("checkbox", { name: /terms and conditions/i }),
    );
    await user.click(
      screen.getByRole("button", { name: /^confirm booking$/i }),
    );
    expect(
      await screen.findByText("Demo booking confirmed"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Manage booking" }),
    ).toHaveAttribute("href", expect.stringMatching(/^\/booking\/demo-/));
  });

  it("creates and publishes a coach service", async () => {
    const user = userEvent.setup();
    renderApp("/coach/bookings");
    await user.click(await screen.findByRole("button", { name: "Services" }));
    await user.click(screen.getByRole("button", { name: /add service/i }));
    const dialog = screen.getByRole("dialog", { name: "Add service" });
    await user.type(within(dialog).getByLabelText("Name"), "Voice Intensive");
    await user.type(
      within(dialog).getByLabelText("Description"),
      "A focused voice and text session.",
    );
    await user.click(
      within(dialog).getByLabelText(/published in public catalog/i),
    );
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(
      await screen.findByRole("heading", { name: "Voice Intensive" }),
    ).toBeInTheDocument();
  });

  it("opens a student booking policy and cancels it", async () => {
    const user = userEvent.setup();
    renderApp("/portal/bookings");
    const manage = await screen.findAllByRole("button", { name: "Manage" });
    await user.click(manage[0]);
    const dialog = screen.getByRole("dialog");
    await user.click(
      within(dialog).getByRole("button", { name: "Cancel booking" }),
    );
    expect(await screen.findByText(/booking cancelled/i)).toBeInTheDocument();
  });

  it("does not pretend to send a magic link in demo mode", async () => {
    const user = userEvent.setup();
    renderApp("/login");
    await user.click(
      await screen.findByText("Use an email sign-in link instead"),
    );
    await user.type(screen.getByLabelText("Profile email"), "maya@example.com");
    await user.click(screen.getByRole("button", { name: /email me/i }));
    expect(
      await screen.findByText(/demo mode does not send email/i),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Open student portal demo" }),
    ).toHaveAttribute("href", "/portal");
  });

  it("reports missing live integrations truthfully", async () => {
    const user = userEvent.setup();
    renderApp("/coach/settings");
    await user.click(
      await screen.findByRole("button", { name: /^Connections/ }),
    );
    expect(
      await screen.findByRole("heading", { name: "Connections" }),
    ).toBeInTheDocument();
    expect(screen.getAllByText("Status unavailable")).toHaveLength(3);
  });

  it("creates a coach booking with an audited override form", async () => {
    const user = userEvent.setup();
    renderApp("/coach/bookings");
    await user.click(
      await screen.findByRole("button", { name: "New booking" }),
    );
    const dialog = screen.getByRole("dialog", { name: "Create a booking" });
    await user.click(
      within(dialog).getByRole("button", { name: "Create booking" }),
    );
    expect(
      await screen.findByRole("dialog", { name: /^SS-/ }),
    ).toBeInTheDocument();
    expect(screen.getAllByText("Maya Kim").length).toBeGreaterThan(0);
  });

  it("creates an editable lesson package product", async () => {
    const user = userEvent.setup();
    renderApp("/coach/finance?view=packages");
    await user.click(
      await screen.findByRole("button", { name: "New offering" }),
    );
    const dialog = screen.getByRole("dialog", { name: "New offering" });
    await user.click(
      within(dialog).getByRole("checkbox", {
        name: /Private Acting Coaching/i,
      }),
    );
    await user.type(
      within(dialog).getByPlaceholderText("Leave blank for automatic names"),
      "Four 60-minute sessions",
    );
    await user.click(
      within(dialog).getByRole("button", { name: "Save offering" }),
    );
    expect(
      await screen.findByText("Package catalog saved."),
    ).toBeInTheDocument();
    expect(screen.getByText("Four 60-minute sessions")).toBeInTheDocument();
  });
});
