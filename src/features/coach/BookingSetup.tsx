import {
  defaultInstallments,
  intervalNames,
  type InstallmentSettings,
} from "../../domain/installments";
import { safeResourceUrl } from "../../domain/resourceViewer";
import { BookingAppearance } from "./BookingAppearance";
import { useImageColors } from "../booking/useImageColors";
import { useBookingPhoto } from "./useBookingPhoto";
import {
  classHeadline,
  classIntro,
  headerStyle,
} from "../../domain/bookingPage";
import { WritingArea } from "../../components/WritingArea";
import { useState, type FormEvent } from "react";
import { Section, Toggle } from "../../components/Primitives";
import type { StudioSettings } from "../../domain/model";

export function BookingSetup({
  publicPage,
  studioId,
  isDemo,
  value,
  onSave,
}: {
  publicPage: boolean;
  studioId: string;
  isDemo: boolean;
  value: StudioSettings;
  onSave: (updates: Partial<StudioSettings>) => Promise<void>;
}) {
  const [copied, setCopied] = useState("");
  const updatePage = (updates: Partial<StudioSettings["bookingPage"]>) =>
    setForm((current) => ({
      ...current,
      bookingPage: { ...current.bookingPage, ...updates },
    }));
  const [form, setForm] = useState(value);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const header = useBookingPhoto(
    value.bookingPage.classHeaderUrl,
    value.bookingPage.classHeaderStoragePath,
  );
  const palette = useImageColors(
    publicPage ? header.preview : undefined,
    header.preview && header.preview === value.bookingPage.classHeaderUrl
      ? value.bookingPage.bannerColors
      : undefined,
  );
  const logo = useImageColors(publicPage ? form.branding.logoUrl : undefined);
  const clearCrop = () =>
    updatePage({
      classHeaderPosition: 50,
      classHeaderHorizontal: 50,
      classHeaderFit: "contain",
      classHeaderOverlay: false,
      classHeaderAlt: "",
      classHeaderLink: "",
    });
  const updateDefaults = (
    updates: Partial<StudioSettings["bookingDefaults"]>,
  ) =>
    setForm({
      ...form,
      bookingDefaults: { ...form.bookingDefaults, ...updates },
    });
  const plan = form.bookingDefaults.installments ?? defaultInstallments;
  const changePlan = (changes: Partial<InstallmentSettings>) =>
    updateDefaults({ installments: { ...plan, ...changes } });
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (saving || header.reading) return;
    const link = form.bookingPage.classHeaderLink?.trim();
    if (publicPage && link && !safeResourceUrl(link)) {
      setError(
        "Enter a valid http:// or https:// banner link without login details.",
      );
      return;
    }
    if (
      !publicPage &&
      JSON.stringify(form.bookingDefaults) !==
        JSON.stringify(value.bookingDefaults) &&
      !window.confirm(
        "Save these booking rules? Installment changes apply to new registrations. Existing payment plans keep their original dates.",
      )
    )
      return;
    setSaving(true);
    setError("");
    try {
      const photo = publicPage
        ? await header.save(studioId, isDemo)
        : undefined;
      await onSave({
        ...(publicPage && {
          bookingUrl: form.bookingUrl,
          showBookingButton: form.showBookingButton,
          bookingCopy: form.bookingCopy,
          bookingPage: {
            ...form.bookingPage,
            bannerColors:
              form.bookingPage.colorSource === "banner" && header.preview
                ? palette.colors
                : undefined,
            classHeaderLink: link || undefined,
            classHeaderStoragePath: photo?.path,
            classHeaderUrl: isDemo ? photo?.url : undefined,
          },
        }),
        bookingDefaults: {
          ...form.bookingDefaults,
          inPersonUpchargeMinor: value.bookingDefaults.inPersonUpchargeMinor,
        },
      });
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "Could not save booking settings.",
      );
    } finally {
      setSaving(false);
    }
  };
  return (
    <>
      <Section
        title={publicPage ? "Share your booking links" : "Booking preferences"}
        marked
      >
        {publicPage ? (
          <>
            <div className="booking-share">
              {[
                ["Private lessons", "/book"],
                ["Group classes", "/classes"],
              ].map(([name, path]) => {
                const url = new URL(path, window.location.origin).href;
                return (
                  <div key={path}>
                    <strong>{name}</strong>
                    <a href={path} target="_blank" rel="noreferrer">
                      {url}
                    </a>
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await navigator.clipboard.writeText(url);
                          setCopied(name + " link copied.");
                        } catch {
                          setCopied("Select the link to copy its address.");
                        }
                      }}
                    >
                      Copy {name.toLowerCase()} link
                    </button>
                  </div>
                );
              })}
            </div>
            <span role="status">{copied}</span>
            <p className="section-intro">
              Both pages link to each other. Publish a class with an open date
              on the calendar to list it for registration.
            </p>
          </>
        ) : (
          <p className="section-intro">
            Set the booking rules for new services. Edit an existing service to
            change its timing or price.
          </p>
        )}
        <form className="settings-form booking-setup-form" onSubmit={submit}>
          {publicPage && (
            <>
              <BookingAppearance
                form={form}
                update={updatePage}
                url={header.preview}
                banner={palette.colors}
                logo={logo.colors}
                loading={
                  form.bookingPage.colorSource === "logo"
                    ? logo.loading
                    : palette.loading
                }
              />
              <div className="full class-header-editor">
                <label htmlFor="class-header-file">
                  Group class header photo
                  <input
                    type="file"
                    id="class-header-file"
                    accept="image/png,image/jpeg,image/webp"
                    aria-describedby="class-header-help"
                    disabled={saving || header.reading}
                    onChange={(event) => header.select(event, clearCrop)}
                  />
                </label>
                <small id="class-header-help">
                  Shown on the group classes page and during registration.
                  Choose a PNG, JPEG or WebP up to 5 MB. Fit the entire image to
                  keep logos visible, or fill the header with a wide photo.
                </small>
                {header.error && <p role="alert">{header.error}</p>}
                {header.preview && (
                  <>
                    <img
                      className="class-header-photo"
                      src={header.preview}
                      alt="Group class header preview"
                      style={headerStyle(form.bookingPage)}
                    />
                    <label htmlFor="class-header-fit">
                      Image fit
                      <select
                        id="class-header-fit"
                        value={form.bookingPage.classHeaderFit ?? "contain"}
                        onChange={(e) =>
                          updatePage({
                            classHeaderFit:
                              e.target.value === "cover" ? "cover" : "contain",
                          })
                        }
                      >
                        <option value="contain">
                          Fit entire image · best for logos
                        </option>
                        <option value="cover">Fill header · crop edges</option>
                      </select>
                    </label>
                    {form.bookingPage.classHeaderFit === "cover" && (
                      <>
                        {" "}
                        <label htmlFor="class-header-x">
                          Horizontal position
                          <input
                            type="range"
                            min={0}
                            max={100}
                            id="class-header-x"
                            value={form.bookingPage.classHeaderHorizontal ?? 50}
                            onChange={(e) =>
                              updatePage({
                                classHeaderHorizontal: e.target.valueAsNumber,
                              })
                            }
                          />
                        </label>
                        <label htmlFor="class-header-crop">
                          Vertical position
                          <input
                            type="range"
                            min={0}
                            max={100}
                            id="class-header-crop"
                            value={form.bookingPage.classHeaderPosition ?? 50}
                            onChange={(event) =>
                              updatePage({
                                classHeaderPosition: event.target.valueAsNumber,
                              })
                            }
                          />
                        </label>
                      </>
                    )}{" "}
                    <label className="overlay-choice">
                      <input
                        type="checkbox"
                        checked={form.bookingPage.classHeaderOverlay ?? false}
                        onChange={(e) =>
                          updatePage({ classHeaderOverlay: e.target.checked })
                        }
                      />
                      Place the title and introduction over the banner
                    </label>
                    <label htmlFor="class-header-link">
                      Banner link (optional)
                      <input
                        id="class-header-link"
                        type="url"
                        placeholder="https://example.com"
                        aria-describedby="class-header-link-help"
                        value={form.bookingPage.classHeaderLink ?? ""}
                        onChange={(event) =>
                          updatePage({ classHeaderLink: event.target.value })
                        }
                      />
                      <small id="class-header-link-help">
                        Opens in a new tab. Leave blank to keep the photo
                        unlinked.
                      </small>
                    </label>
                    <label htmlFor="class-header-alt">
                      Photo description for screen readers (optional)
                      <input
                        id="class-header-alt"
                        maxLength={180}
                        value={form.bookingPage.classHeaderAlt ?? ""}
                        onChange={(event) =>
                          updatePage({ classHeaderAlt: event.target.value })
                        }
                      />
                    </label>
                  </>
                )}
                {(header.preview ||
                  (!header.removed &&
                    value.bookingPage.classHeaderStoragePath)) && (
                  <button
                    type="button"
                    className="toggle-button"
                    disabled={saving || header.reading}
                    onClick={() => {
                      header.remove();
                      if (form.bookingPage.colorSource === "banner")
                        updatePage({ colorSource: "custom" });
                      clearCrop();
                    }}
                  >
                    Remove header photo
                  </button>
                )}
              </div>
              <h3 className="full">Private lessons</h3>
              <label>
                Booking link in student accounts
                <input
                  value={form.bookingUrl}
                  onChange={(event) =>
                    setForm({ ...form, bookingUrl: event.target.value })
                  }
                  placeholder="https://portal.example.com/book"
                />
              </label>
              <label>
                Button text
                <input
                  value={form.bookingDefaults.bookingButtonLabel}
                  onChange={(event) =>
                    updateDefaults({ bookingButtonLabel: event.target.value })
                  }
                  placeholder="View times"
                />
              </label>
              <label>
                Short label above both headlines
                <input
                  value={form.bookingCopy.eyebrow}
                  onChange={(event) =>
                    setForm({
                      ...form,
                      bookingCopy: {
                        ...form.bookingCopy,
                        eyebrow: event.target.value,
                      },
                    })
                  }
                />
              </label>
              <label className="full">
                Main headline
                <input
                  value={form.bookingCopy.headline}
                  onChange={(event) =>
                    setForm({
                      ...form,
                      bookingCopy: {
                        ...form.bookingCopy,
                        headline: event.target.value,
                      },
                    })
                  }
                />
              </label>
              <label className="full">
                Introduction
                <WritingArea
                  value={form.bookingCopy.intro}
                  onChange={(event) =>
                    setForm({
                      ...form,
                      bookingCopy: {
                        ...form.bookingCopy,
                        intro: event.target.value,
                      },
                    })
                  }
                />
              </label>
              <h3 className="full">Group classes</h3>
              <label htmlFor="class-title">
                Group class headline
                <input
                  id="class-title"
                  value={form.bookingPage.classHeadline ?? classHeadline}
                  onChange={(e) =>
                    updatePage({ classHeadline: e.target.value })
                  }
                />
              </label>
              <label htmlFor="class-action">
                Registration button text
                <input
                  id="class-action"
                  maxLength={32}
                  value={form.bookingPage.registerLabel ?? "Register"}
                  onChange={(e) =>
                    updatePage({ registerLabel: e.target.value })
                  }
                />
              </label>
              <label className="full" htmlFor="class-copy">
                Group class introduction
                <textarea
                  rows={3}
                  id="class-copy"
                  value={form.bookingPage.classIntro ?? classIntro}
                  onChange={(e) => updatePage({ classIntro: e.target.value })}
                />
              </label>
              <h3 className="full">Both pages</h3>
              <label className="full">
                Message shown after a booking is confirmed
                <WritingArea
                  value={form.bookingDefaults.confirmationMessage}
                  onChange={(event) =>
                    updateDefaults({ confirmationMessage: event.target.value })
                  }
                />
              </label>
              <label>
                Footer website address
                <input
                  type="url"
                  value={form.bookingPage.footerWebsiteUrl}
                  onChange={(event) =>
                    setForm({
                      ...form,
                      bookingPage: {
                        ...form.bookingPage,
                        footerWebsiteUrl: event.target.value,
                      },
                    })
                  }
                />
              </label>
              <label>
                Footer link text
                <input
                  value={form.bookingPage.footerWebsiteLabel}
                  onChange={(event) =>
                    setForm({
                      ...form,
                      bookingPage: {
                        ...form.bookingPage,
                        footerWebsiteLabel: event.target.value,
                      },
                    })
                  }
                />
              </label>

              <h3 className="full">What people can see and choose</h3>
              <div className="settings-list full">
                <Toggle
                  label="Show the booking button in student accounts"
                  detail="Signed-in students can book from their own profile."
                  checked={form.showBookingButton}
                  onChange={(showBookingButton) =>
                    setForm({ ...form, showBookingButton })
                  }
                />
                <Toggle
                  label="Show coach name"
                  detail="Identify the coach beneath the booking-page introduction."
                  checked={form.bookingPage.showCoachName}
                  onChange={(showCoachName) =>
                    setForm({
                      ...form,
                      bookingPage: { ...form.bookingPage, showCoachName },
                    })
                  }
                />
                <Toggle
                  label="Show trust and security details"
                  detail="Explain secure checkout, live availability, and lesson delivery."
                  checked={form.bookingPage.showTrustRow}
                  onChange={(showTrustRow) =>
                    setForm({
                      ...form,
                      bookingPage: { ...form.bookingPage, showTrustRow },
                    })
                  }
                />
                <Toggle
                  label="Show cancellation and rescheduling rules"
                  detail="Keep the accepted change rules visible during booking."
                  checked={form.bookingPage.showPolicies}
                  onChange={(showPolicies) =>
                    setForm({
                      ...form,
                      bookingPage: { ...form.bookingPage, showPolicies },
                    })
                  }
                />
                <Toggle
                  label="Show prices"
                  detail="Display prices in the public service list and checkout."
                  checked={form.bookingDefaults.showPrices}
                  onChange={(showPrices) => updateDefaults({ showPrices })}
                />
              </div>
            </>
          )}
          {!publicPage && (
            <>
              <div className="settings-list full">
                <Toggle
                  label="Require a phone number"
                  detail="Ask for a reachable phone number before checkout."
                  checked={form.bookingDefaults.requirePhone}
                  onChange={(requirePhone) => updateDefaults({ requirePhone })}
                />
                <Toggle
                  label="Allow weekly and biweekly booking"
                  detail="Only services that offer repeating lessons will show these choices."
                  checked={form.bookingDefaults.allowRecurring}
                  onChange={(allowRecurring) =>
                    updateDefaults({ allowRecurring })
                  }
                />
                <Toggle
                  label="Allow payment later"
                  detail="Only services that support payment later will show this choice."
                  checked={form.bookingDefaults.allowPayLater}
                  onChange={(allowPayLater) =>
                    updateDefaults({ allowPayLater })
                  }
                />
                <Toggle
                  label="Let payers create invoices for verified lessons"
                  detail="The payer can use the saved lesson price when checkout is available. The studio reviews lessons with missing or changed terms."
                  checked={Boolean(
                    form.bookingDefaults.allowLearnerLessonInvoices,
                  )}
                  onChange={(allowLearnerLessonInvoices) =>
                    updateDefaults({ allowLearnerLessonInvoices })
                  }
                />
              </div>

              <h3 className="full">Installment payments</h3>
              <div className="settings-list full">
                <Toggle
                  label="Offer automatic installments"
                  detail="Enable Installments and Pay now under Services for each eligible lesson or group class. Turning this off only affects new registrations."
                  checked={plan.enabled}
                  onChange={(enabled) => changePlan({ enabled })}
                />
              </div>
              {plan.enabled && (
                <>
                  <label htmlFor="plan-count">
                    Number of payments
                    <select
                      id="plan-count"
                      value={plan.count}
                      onChange={(e) =>
                        changePlan({ count: Number(e.target.value) as 2 | 3 })
                      }
                    >
                      <option value={2}>2 payments</option>
                      <option value={3}>3 payments</option>
                    </select>
                  </label>
                  <label htmlFor="plan-interval">
                    Payment frequency
                    <select
                      id="plan-interval"
                      value={plan.cadence}
                      onChange={(e) =>
                        changePlan({
                          cadence: e.target
                            .value as InstallmentSettings["cadence"],
                        })
                      }
                    >
                      {Object.entries(intervalNames).map(([value, name]) => (
                        <option key={value} value={value}>
                          {name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <p className="full">
                    Students pay {plan.count === 2 ? "half" : "one third"} at
                    registration and authorize{" "}
                    {plan.count === 2 ? "one more charge" : "two more charges"}{" "}
                    {plan.cadence === "monthly"
                      ? "a month apart"
                      : plan.cadence === "weekly"
                        ? "at weekly intervals"
                        : "at two-week intervals"}
                    . Charges are scheduled around 9 a.m. ({value.timezone}). Any extra cents
                    go into the final payment.
                  </p>
                  <p className="full">
                    The last charge must be at least 24 hours before the lesson
                    or first class day. If there isn’t enough time, students can
                    still pay in full. Installments apply to single lessons and
                    whole group classes. Discounts and recurring lesson series
                    use other payment options.
                  </p>
                </>
              )}
              <h3 className="full">Default timing and price rules</h3>
              <label>
                How soon someone can book (hours)
                <input
                  type="number"
                  min="0"
                  value={form.bookingDefaults.minimumNoticeHours}
                  onChange={(event) =>
                    updateDefaults({
                      minimumNoticeHours: Number(event.target.value),
                    })
                  }
                />
                <small>
                  For example, 24 prevents bookings less than a day away.
                </small>
              </label>
              <label>
                How far ahead people can book (days)
                <input
                  type="number"
                  min="1"
                  max="730"
                  value={form.bookingDefaults.bookingHorizonDays}
                  onChange={(event) =>
                    updateDefaults({
                      bookingHorizonDays: Number(event.target.value),
                    })
                  }
                />
              </label>
              <label>
                Notice required to cancel or reschedule (hours)
                <input
                  type="number"
                  min="0"
                  value={form.bookingDefaults.cancellationWindowHours}
                  onChange={(event) =>
                    updateDefaults({
                      cancellationWindowHours: Number(event.target.value),
                    })
                  }
                />
              </label>
              <label>
                Break before each lesson (minutes)
                <input
                  type="number"
                  min="0"
                  value={form.bookingDefaults.bufferBeforeMinutes}
                  onChange={(event) =>
                    updateDefaults({
                      bufferBeforeMinutes: Number(event.target.value),
                    })
                  }
                />
              </label>
              <label>
                Break after each lesson (minutes)
                <input
                  type="number"
                  min="0"
                  value={form.bookingDefaults.bufferAfterMinutes}
                  onChange={(event) =>
                    updateDefaults({
                      bufferAfterMinutes: Number(event.target.value),
                    })
                  }
                />
              </label>
              <label>
                Weeks of ongoing lessons to keep scheduled
                <input
                  type="number"
                  min="1"
                  value={form.bookingDefaults.recurringHorizonWeeks}
                  onChange={(event) =>
                    updateDefaults({
                      recurringHorizonWeeks: Number(event.target.value),
                    })
                  }
                />
              </label>
            </>
          )}
          {error && (
            <p role="alert" className="full">
              {error}
            </p>
          )}
          <div className="form-actions full">
            <button className="primary" disabled={saving || header.reading}>
              {saving
                ? "Saving…"
                : publicPage
                  ? "Save booking pages"
                  : "Save booking setup"}
            </button>
          </div>
        </form>
      </Section>
    </>
  );
}
import "../../styles/booking.css";
