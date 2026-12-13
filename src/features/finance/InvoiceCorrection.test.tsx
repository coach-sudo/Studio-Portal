import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { InvoiceCorrection } from "./InvoiceCorrection";
import type { Invoice } from "../../domain/invoices";

const rpc = vi.hoisted(() => vi.fn());
vi.mock("../../lib/supabase", () => ({ supabase: { rpc } }));
const issued: Invoice = {
  id: "invoice",
  studio_id: "studio",
  student_id: "student",
  number: "INV-1",
  status: "open",
  currency: "USD",
  issue_date: "2026-12-01",
  due_date: "2026-12-11",
  introduction: "",
  notes: "",
  footer: "",
  branding: { studioName: "Studio" },
  recipient: { name: "Payer" },
  billingDetails: { name: "Original billing name", address: "Private address" },
  items: [
    {
      id: "line",
      kind: "service",
      referenceId: "service",
      description: "Workshop",
      quantity: 1,
      unitMinor: 5000,
      startsOn: "2026-12-05",
      endsOn: "2026-12-05",
      lessonIds: [],
      paidMinor: 0,
      creditMinor: 0,
    },
  ],
  total_minor: 5000,
  paid_minor: 0,
  credit_minor: 0,
  version: 3,
  created_at: "2026-12-01T00:00:00Z",
};

it("reviews a real price change, keeping the issued billing name and leaving delivery alone", async () => {
  const user = userEvent.setup();
  rpc.mockResolvedValue({ error: null });
  const saved = vi.fn().mockResolvedValue(undefined);
  render(
    <InvoiceCorrection
      invoice={issued}
      services={[]}
      onClose={vi.fn()}
      onSaved={saved}
    />,
  );
  const form = within(screen.getByRole("dialog"));
  expect(form.getByLabelText("Bill to name")).toHaveValue(
    "Original billing name",
  );
  const review = form.getByRole("button", { name: "Review correction" });
  await user.type(form.getByLabelText("Reason for correction"), "Price typo");
  expect(review).toBeDisabled();
  const price = form.getByLabelText("Unit price (USD)");
  await user.clear(price);
  await user.type(price, "42.50");
  await user.click(review);
  expect(form.getByText(/USD\s50\.00 → USD\s42\.50/)).toBeVisible();
  expect(rpc).not.toHaveBeenCalled();
  await user.click(form.getByRole("button", { name: "Save correction" }));
  expect(rpc).toHaveBeenCalledTimes(1);
  expect(rpc).toHaveBeenCalledWith("correct_issued_invoice", {
    p_invoice: "invoice",
    p_version: 3,
    p_change: {
      billTo: "Original billing name",
      due: issued.due_date,
      reason: "Price typo",
      introduction: "",
      notes: "",
      footer: "",
      items: [
        {
          referenceId: "service",
          description: "Workshop",
          quantity: 1,
          unitMinor: 4250,
          startsOn: "2026-12-05",
          endsOn: "2026-12-05",
        },
      ],
    },
  });
  expect(saved).toHaveBeenCalledOnce();
});
