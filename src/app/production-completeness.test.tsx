import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { App } from "./App";

const renderRoute = (path: string) =>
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

const routes = [
  ["31 coach home", "/coach", /^Today$/i],
  ["32 today follow-up queue", "/coach/today", /Notes due within 48 hours/i],
  ["33 booking administration", "/coach/bookings", /^Scheduling$/i],
  [
    "34 legacy lesson route joins booking calendar",
    "/coach/lessons",
    /^Scheduling$/i,
  ],
  ["35 legacy notes route joins Today", "/coach/notes", /^Today$/i],
  ["36 global materials", "/coach/materials", /^Materials$/i],
  ["37 Finance workspace", "/coach/finance", /^Finance$/i],
  ["38 actor publishing", "/coach/actor-pages", /Actor Pages/i],
  ["39 studio settings", "/coach/settings", /Settings/i],
  ["40 student record", "/coach/students/student-maya", /Maya Kim/i],
  [
    "41 student lesson history",
    "/coach/students/student-maya/lessons",
    /Lesson history/i,
  ],
  ["42 student current work", "/coach/students/student-maya/work", /Homework/i],
  ["43 student notes", "/coach/students/student-maya/notes", /^Coach notes$/i],
  [
    "44 student account",
    "/coach/students/student-maya/account",
    /Access & visibility/i,
  ],
  ["45 portal home", "/portal", /Welcome back/i],
  ["46 portal notes", "/portal/notes", /^Published lesson notes$/i],
  ["47 portal practice joins current work", "/portal/practice", /^My Work$/i],
  ["48 portal has separate materials", "/portal/materials", /^Materials$/i],
  ["49 portal sign-in", "/login", /Student and household sign-in/i],
  ["50 public booking catalog", "/book", /Choose your session/i],
] as const;

describe("production completeness workflows 31–50", () => {
  it.each(routes)("%s", async (_name, path, expected) => {
    renderRoute(path);
    expect((await screen.findAllByText(expected)).length).toBeGreaterThan(0);
  });
});
