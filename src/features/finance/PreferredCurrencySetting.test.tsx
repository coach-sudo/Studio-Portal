import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import {
  AccountDisplayCurrency,
  StudioDisplayCurrency,
} from "./DisplayCurrencyContext";
import { PreferredCurrencySetting } from "./PreferredCurrencySetting";
import { DisplayBalanceTotal, DisplayMoney } from "./PreferredMoney";
import { accountCurrencyKey, useDisplayCurrency } from "./useDisplayCurrency";

const auth = vi.hoisted(() => ({
  onAuthStateChange: vi.fn(),
  getSession: vi.fn(),
  updateUser: vi.fn(),
}));
vi.mock("../../lib/supabase", () => ({ supabase: { auth } }));
function View() {
  const { display } = useDisplayCurrency();
  return (
    <>
      <PreferredCurrencySetting />
      {display ? (
        <p>Target {display}</p>
      ) : (
        <>
          <DisplayMoney minor={-550} currency="EUR" payable />
          <DisplayBalanceTotal
            amounts={[
              { minor: 1500, currency: "USD" },
              { minor: 2700, currency: "GBP" },
            ]}
          />
        </>
      )}
    </>
  );
}

it("turns estimates off across sessions, preserving original balances without a rate request", async () => {
  const user = userEvent.setup();
  let profile = {
    id: "guardian",
    user_metadata: { [accountCurrencyKey]: "GBP" },
  };
  let notify: (event: string, session: { user: typeof profile }) => void;
  auth.onAuthStateChange.mockImplementation((callback) => {
    notify = callback;
    notify("SIGNED_IN", { user: profile });
    return { data: { subscription: { unsubscribe: vi.fn() } } };
  });
  auth.getSession.mockImplementation(async () => ({
    data: { session: { user: profile } },
  }));
  auth.updateUser.mockImplementation(async ({ data }) => {
    profile = {
      ...profile,
      user_metadata: { ...profile.user_metadata, ...data },
    };
    notify("USER_UPDATED", { user: profile });
    return { data: { user: profile }, error: null };
  });
  const view = () =>
    render(
      <AccountDisplayCurrency>
        <StudioDisplayCurrency currency="USD">
          <View />
        </StudioDisplayCurrency>
      </AccountDisplayCurrency>,
    );
  const first = view();
  expect(screen.getByText("Target GBP")).toBeVisible();
  const select = () => screen.getByLabelText("Preferred display currency");
  await user.selectOptions(select(), "original");
  expect(auth.updateUser).toHaveBeenCalledWith({
    data: { [accountCurrencyKey]: "original" },
  });
  first.unmount();
  view();
  expect(select()).toHaveValue("original");
  expect(screen.getByText("Currency estimates are off.")).toBeVisible();
  expect(document.body).toHaveTextContent(/EUR.*5.50/);
  expect(screen.getByText("USD 15.00")).toBeVisible();
  expect(screen.getByText("GBP 27.00")).toBeVisible();
  await user.selectOptions(select(), "");
  expect(screen.getByText("Target USD")).toBeVisible();
});
