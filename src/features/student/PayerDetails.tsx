import { useQuery } from "@tanstack/react-query";
import { useState, useId } from "react";
import { supabase } from "../../lib/supabase";
import { useUnsavedWorkspaceChanges } from "../../hooks/useWorkspaceLocation";

type Details = { name: string; address: string; version: number };

export function PayerDetails({
  identity,
  studentId,
  studentName,
}: {
  identity: string;
  studentId: string;
  studentName: string;
}) {
  const fields = useId();
  const details = useQuery({
    queryKey: ["payer-details", identity, studentId],
    queryFn: async () => {
      const result = await supabase!.rpc("payer_billing_details", {
        p_student: studentId,
      });
      if (result.error) throw result.error;
      return result.data as Details;
    },
    gcTime: 0,
    retry: false,
  });
  const [draft, edit] = useState<Details>();
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");
  useUnsavedWorkspaceChanges(!!draft);
  const current = details.isError ? undefined : details.data;
  if (!current)
    return details.isError ? (
      <p role="alert">
        Billing details unavailable.{" "}
        <button type="button" onClick={() => void details.refetch()}>
          Try again
        </button>
      </p>
    ) : (
      <p role="status">Loading billing details…</p>
    );
  return (
    <section className="payer-details" aria-label="Future invoices">
      <div className="connected-row">
        <strong>Future invoices for {studentName}</strong>
        {!draft && (
          <button
            type="button"
            onClick={() => {
              edit(current);
              setNotice("");
            }}
          >
            Edit billing details
          </button>
        )}
      </div>
      {!draft ? (
        <div>
          {current.name || "Use payer name"}
          {current.address && <address>{current.address}</address>}
        </div>
      ) : (
        <div className="workflow-form">
          <label htmlFor={`${fields}-name`} className="full">
            Billing name
            <input
              id={`${fields}-name`}
              autoComplete="billing name"
              value={draft.name}
              maxLength={100}
              disabled={saving}
              placeholder="Use payer name"
              onChange={(e) => edit({ ...draft, name: e.target.value })}
            />
          </label>
          <label htmlFor={`${fields}-address`} className="full">
            Billing address
            <input
              id={`${fields}-address`}
              autoComplete="billing street-address"
              value={draft.address}
              maxLength={240}
              disabled={saving}
              onChange={(e) => edit({ ...draft, address: e.target.value })}
            />
          </label>
          <small className="full">
            Only new invoices for {studentName} change. Your login, payer and
            delivery email stay the same. Clear both fields to use the studio
            defaults.
          </small>
          <div className="form-actions full">
            <button
              type="button"
              className="primary"
              disabled={saving}
              onClick={async () => {
                if (saving) return;
                setSaving(true);
                setNotice("");
                try {
                  const result = await supabase!.rpc("payer_billing_details", {
                    p_student: studentId,
                    p_changes: {
                      name: draft.name.trim(),
                      address: draft.address.trim(),
                      version: draft.version,
                    },
                  });
                  if (result.error) throw result.error;
                  edit(undefined);
                  await details.refetch();
                  setNotice("Billing details saved for future invoices.");
                } catch {
                  setNotice(
                    "Couldn’t save. Check your access and reopen billing details before retrying.",
                  );
                  await details.refetch();
                } finally {
                  setSaving(false);
                }
              }}
            >
              {saving ? "Saving…" : "Save billing details"}
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => {
                edit(undefined);
                setNotice("");
              }}
            >
              Cancel
            </button>
          </div>
        </div>
      )}
      {notice && <p role="status">{notice}</p>}
    </section>
  );
}
