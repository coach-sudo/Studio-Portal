import console from "node:console";
import process from "node:process";
import { readFile } from "node:fs/promises";

const publication = "https://portal.d-a-j.com";
const endpoint = "/api/v2/gift-certificates/register_hpac";
const expected = [
  {
    id: "HPAC-2026-01",
    title: "The Actor’s Session",
    quantity: 1,
    retailMinor: 6000,
  },
  {
    id: "HPAC-2026-02",
    title: "The Actor’s Intensive",
    quantity: 4,
    retailMinor: 24000,
  },
];

async function register() {
  const [manifestPath, permission] = process.argv.slice(2);
  const accessToken = process.env.GIFT_ISSUANCE_COACH_TOKEN;
  if (
    !manifestPath ||
    permission !== "--register-authorized-production" ||
    !accessToken
  ) {
    throw new Error(
      "Provide the private manifest path, an authorized coach session in GIFT_ISSUANCE_COACH_TOKEN, and --register-authorized-production.",
    );
  }
  const manifest = JSON.parse(
    (await readFile(manifestPath, "utf8")).replace(/^\uFEFF/, ""),
  );
  if (
    manifest.claim_url !== `${publication}/gift/claim` ||
    manifest.event !== "HPAC’s Friends & Family Day" ||
    manifest.issued_on !== "2026-12-05" ||
    manifest.claim_by !== "2027-03-05" ||
    manifest.code_format !== "XXXX-XXXX-XXXX" ||
    manifest.code_normalization !==
      "uppercase; remove whitespace and hyphens; hash the resulting 12 characters as UTF-8" ||
    !Array.isArray(manifest.gifts) ||
    manifest.gifts.length !== expected.length
  ) {
    throw new Error(
      "The private file does not match HPAC issuance manifest v2.",
    );
  }
  const catalog = await globalThis.fetch(
    `${publication}/api/v2/public/booking/services`,
    {
      redirect: "error",
    },
  );
  if (!catalog.ok) throw new Error("The live booking catalog is unavailable.");
  const { services } = await catalog.json();
  const eligible = services.filter(
    (service) =>
      service.slug === "60-min-private-acting-coachings" &&
      service.category === "private" &&
      service.duration_minutes === 60 &&
      service.price_minor === 6000 &&
      service.currency === "USD" &&
      service.location_options.includes("google_meet") &&
      service.payment_policies.includes("credits"),
  );
  if (eligible.length !== 1)
    throw new Error(
      "The exact 60-minute virtual service could not be verified.",
    );
  const records = expected.map(({ id, title, quantity, retailMinor }) => {
    const record = manifest.gifts.find((gift) => gift.id === id);
    if (
      record?.quantity !== quantity ||
      record.retail_value_cents !== retailMinor ||
      !/^[a-f0-9]{64}$/.test(record.code_sha256 ?? "")
    ) {
      throw new Error(
        "A gift entitlement or hash in the private file did not match manifest v2.",
      );
    }
    return {
      certificateId: id,
      title,
      quantity,
      retailMinor,
      codeHash: record.code_sha256,
      serviceId: eligible[0].id,
      category: "Raffle",
      occasion: manifest.event,
      issuedOn: manifest.issued_on,
      claimBy: manifest.claim_by,
      transferable: true,
    };
  });
  const response = await globalThis.fetch(publication + endpoint, {
    method: "POST",
    redirect: "error",
    headers: {
      Origin: publication,
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(records),
  });
  if (!response.ok)
    throw new Error(
      `Authorized registration returned HTTP ${response.status}.`,
    );
  const registered = await response.json();
  if (!Array.isArray(registered) || registered.length !== 2)
    throw new Error("Registration results could not be verified.");
  registered.forEach((record, index) =>
    console.log(
      `${expected[index].id} · ${record.state} · credits issued: ${record.issuedCredits ? "yes" : "no"}`,
    ),
  );
  if (
    registered.some(
      (record) => record.state !== "issued" || record.issuedCredits !== false,
    )
  )
    throw new Error(
      "One or more certificates already have activity. Review the gift records.",
    );
}

register().catch((error) => {
  // File reads and malformed JSON can include private input in exception details.
  const message =
    error instanceof SyntaxError || error?.code
      ? "The private issuance manifest could not be read."
      : error?.message || "Registration could not be completed.";
  console.error(message);
  process.exitCode = 1;
});
