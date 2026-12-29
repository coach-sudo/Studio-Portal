import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StrictMode } from "react";
import { MemoryRouter } from "react-router-dom";
import { expect, it } from "vitest";
import { dayKeys, recordView } from "../data/visitors";
import { App } from "./App";

function open(path: string) {
  return render(
    <StrictMode>
      <QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      >
        <MemoryRouter initialEntries={[path]}>
          <App />
        </MemoryRouter>
      </QueryClientProvider>
    </StrictMode>,
  );
}

it("shows distinct visitors and updates public page views without counting settings or query strings", async () => {
  const user = userEvent.setup();
  const first = open("/book?ref=private-code");
  await screen.findByRole("main");
  first.unmount();
  const second = open("/book");
  await screen.findByRole("main");
  second.unmount();
  open("/coach/settings?panel=visitors");
  const table = await screen.findByRole("table", { name: "Visits by page" });
  expect(within(table).getAllByRole("row")).toHaveLength(2);
  expect(within(table).getByRole("rowheader")).toHaveTextContent(/^\/book$/);
  expect(
    within(table)
      .getAllByRole("cell")
      .map((item) => item.textContent),
  ).toEqual(["1", "2"]);
  await recordView("/terms");
  await user.click(
    screen.getByRole("button", { name: "Refresh visitor counts" }),
  );
  expect(
    await screen.findByRole("rowheader", { name: "/terms" }),
  ).toBeInTheDocument();
  expect(screen.getByRole("slider")).toHaveAttribute(
    "aria-valuetext",
    expect.stringContaining("1 visitor · 3 views"),
  );
  await user.selectOptions(screen.getByLabelText("Visitor date range"), "7");
  expect(await screen.findByRole("slider")).toHaveAttribute("max", "6");
});

it("shows an empty state until the first public view", async () => {
  open("/coach/settings?panel=visitors");
  expect(
    await screen.findByText("No visits in this period"),
  ).toBeInTheDocument();
  expect(dayKeys("2024-03-01", 3)).toEqual([
    "2024-02-28",
    "2024-02-29",
    "2024-03-01",
  ]);
});
