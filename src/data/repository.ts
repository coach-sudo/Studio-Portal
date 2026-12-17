import { demoSnapshot } from "./demo";
import { mergeStudioSettings } from "./settings";
import { isDemoMode, isSupabaseConfigured, supabase } from "../lib/supabase";
import type { Role, StudioSnapshot } from "../domain/model";
import { observedTimezone } from "../domain/presentation";
import { scopeStudioSnapshot } from "../state/StudioStore";

export const studioDomains = [
  "identity",
  "students",
  "lessons",
  "booking",
  "work",
  "finance",
  "messaging",
  "actorProfiles",
  "households",
  "referrals",
  "administration",
] as const;

export type StudioDomain = (typeof studioDomains)[number];

const allStudioDomains = new Set<StudioDomain>(studioDomains);
const signedUrlCache = new Map<string, { url: string; refreshAfter: number }>();
let signedUrlIdentity: string | undefined;

type QueryResult = { data: any; error: any };

function selectedQuery(
  enabled: boolean,
  createQuery: () => any,
  signal: AbortSignal | undefined,
  emptyData: any = [],
): PromiseLike<QueryResult> {
  if (!enabled) return Promise.resolve({ data: emptyData, error: null });
  const query = createQuery();
  return signal ? query.abortSignal(signal) : query;
}

async function signedUrlsForPaths(database: any, paths: string[]) {
  const { data: sessionData } = await database.auth.getSession();
  const identity = sessionData?.session?.user?.id;
  if (identity !== signedUrlIdentity) {
    signedUrlCache.clear();
    signedUrlIdentity = identity;
  }
  if (!identity) return new Map<string, string>();
  const now = Date.now();
  const urls = new Map<string, string>();
  const missing: string[] = [];
  for (const path of [...new Set(paths)]) {
    const cached = signedUrlCache.get(`${identity}:${path}`);
    if (cached && cached.refreshAfter > now) urls.set(path, cached.url);
    else missing.push(path);
  }
  if (missing.length) {
    const { data } = await database.storage
      .from("studio-materials")
      .createSignedUrls(missing, 300);
    const current = await database.auth.getSession();
    if (current.data?.session?.user?.id !== identity)
      return new Map<string, string>();
    for (const row of data ?? []) {
      if (!row.path || !row.signedUrl) continue;
      signedUrlCache.set(`${identity}:${row.path}`, {
        url: row.signedUrl,
        refreshAfter: now + 4 * 60_000,
      });
      urls.set(row.path, row.signedUrl);
    }
  }
  return urls;
}

export async function getSignedMaterialUrl(path: string, forceRefresh = false) {
  if (!supabase)
    throw new Error("Production database configuration is unavailable.");
  if (forceRefresh)
    for (const key of signedUrlCache.keys())
      if (key.endsWith(`:${path}`)) signedUrlCache.delete(key);
  const urls = await signedUrlsForPaths(supabase, [path]);
  const url = urls.get(path);
  if (!url) throw new Error("The material could not be opened.");
  return url;
}

export function resolveAccountDisplayName(
  role: Role,
  memberDisplayName?: string,
  student?: { preferred_name?: string | null; full_name?: string | null },
  linkedContact?: { full_name?: string | null },
) {
  if (role === "guardian")
    return linkedContact?.full_name || memberDisplayName || "Support person";
  if (role === "student")
    return (
      student?.preferred_name ||
      student?.full_name ||
      memberDisplayName ||
      "Student"
    );
  return memberDisplayName || "Studio";
}

export async function loadStudioSnapshot(
  role: Role = "coach",
  studentId?: string,
  domains: readonly StudioDomain[] = studioDomains,
  signal?: AbortSignal,
  signAssetUrls = true,
): Promise<StudioSnapshot> {
  if (!isSupabaseConfigured || !supabase) {
    if (isDemoMode)
      return scopeStudioSnapshot(
        structuredClone(demoSnapshot),
        role,
        studentId,
      );
    throw new Error("Production database configuration is unavailable.");
  }
  const database = supabase;
  const requested =
    domains === studioDomains ? allStudioDomains : new Set(domains);
  const wants = (...names: StudioDomain[]) =>
    names.some((name) => requested.has(name));
  let aggregate: Record<string, any> | undefined;
  if (domains !== studioDomains) {
    const rpcQuery = (database.rpc as any)("studio_route_snapshot", {
      requested_domains: [...requested],
    });
    const aggregateResult = signal
      ? await rpcQuery.abortSignal(signal)
      : await rpcQuery;
    if (aggregateResult.error) throw aggregateResult.error;
    aggregate = aggregateResult.data as Record<string, any>;
  }
  const pick = (
    key: string,
    enabled: boolean,
    createQuery: () => any,
    emptyData: any = [],
  ) =>
    aggregate
      ? Promise.resolve({ data: aggregate[key] ?? emptyData, error: null })
      : selectedQuery(enabled, createQuery, signal, emptyData);
  const [
    membership,
    studio,
    students,
    lessons,
    notes,
    assignments,
    materials,
    links,
    packages,
    packageDefinitions,
    packageBillingOptions,
    packageSubscriptions,
    packageGifts,
    linkedContacts,
    profileAssets,
    pricingRules,
    credits,
    payments,
    profiles,
    outbox,
    recommendations,
    bookingServices,
    availabilityRules,
    availabilityExceptions,
    serviceOfferings,
    conversations,
    conversationMessages,
    conversationStates,
    recurringSeries,
    bookings,
    lessonParticipants,
    integrationImports,
    discountCodes,
  ] = await Promise.all([
    pick(
      "membership",
      true,
      () =>
        database
          .from("memberships")
          .select(
            "studio_id,role,display_name,profile_photo_asset_id,profile_photo_position",
          )
          .limit(1)
          .maybeSingle(),
      null,
    ),
    pick(
      "studio",
      true,
      () =>
        database
          .from("studios")
          .select("id,name,slug,timezone,settings")
          .limit(1)
          .maybeSingle(),
      null,
    ),
    pick(
      "students",
      wants(
        "identity",
        "students",
        "lessons",
        "booking",
        "work",
        "finance",
        "messaging",
        "actorProfiles",
        "households",
        "referrals",
      ),
      () => database.from("students").select("*").is("deleted_at", null),
    ),
    pick("lessons", wants("lessons", "booking"), () =>
      database.from("lesson_list_rows").select("*"),
    ),
    pick("notes", wants("work"), () => database.from("notes").select("*")),
    pick("assignments", wants("work"), () =>
      database.from("assignments").select("*"),
    ),
    pick("materials", wants("work", "actorProfiles"), () =>
      database
        .from("materials")
        .select("*,material_links!inner(role)")
        .in("material_links.role", ["actor_material", "current_script"])
        .order("created_at", { ascending: false }),
    ),
    pick("links", wants("work", "actorProfiles"), () =>
      database
        .from("material_links")
        .select("*")
        .in("role", ["actor_material", "current_script"])
        .order("created_at", { ascending: false }),
    ),
    pick("packages", wants("finance"), () =>
      database.from("packages").select("*"),
    ),
    pick("packageDefinitions", wants("finance"), () =>
      database.from("package_definitions").select("*"),
    ),
    pick("packageBillingOptions", wants("finance"), () =>
      database.from("package_billing_options").select("*"),
    ),
    pick("packageSubscriptions", wants("finance"), () =>
      database.from("package_subscriptions").select("*"),
    ),
    pick("packageGifts", wants("finance"), () =>
      database.from("package_gifts").select("*"),
    ),
    pick("linkedContacts", wants("identity", "households", "messaging"), () =>
      database.from("linked_contacts").select("*"),
    ),
    pick("profileAssets", false, () =>
      database.from("file_assets").select("id,storage_path,mime_type"),
    ),
    pick("pricingRules", wants("finance"), () =>
      database.from("student_pricing_rules").select("*"),
    ),
    pick("credits", wants("finance"), () =>
      database.from("package_credit_entries").select("*"),
    ),
    pick("payments", wants("finance"), () =>
      database.from("payment_entries").select("*"),
    ),
    pick("profiles", wants("actorProfiles"), () =>
      database.from("actor_profiles").select("*"),
    ),
    pick("outbox", wants("messaging"), () =>
      database.from("outbox_messages").select("*"),
    ),
    pick("recommendations", wants("administration"), () =>
      database
        .from("recommendations")
        .select("*")
        .eq("status", "open")
        .order("urgency", { ascending: false }),
    ),
    pick("bookingServices", wants("booking", "lessons"), () =>
      database.from("booking_services").select("*"),
    ),
    pick("availabilityRules", wants("booking"), () =>
      database.from("availability_rules").select("*"),
    ),
    pick("availabilityExceptions", wants("booking"), () =>
      database.from("availability_exceptions").select("*"),
    ),
    pick("serviceOfferings", wants("booking", "lessons", "messaging"), () =>
      database.from("service_offerings").select("*"),
    ),
    pick("conversations", wants("messaging"), () =>
      database
        .from("conversations")
        .select("*")
        .order("last_message_at", { ascending: false }),
    ),
    pick("conversationMessages", wants("messaging"), () =>
      database
        .from("conversation_messages")
        .select("*")
        .is("deleted_at", null)
        .order("created_at", { ascending: true }),
    ),
    pick("conversationStates", wants("messaging"), () =>
      database.from("conversation_states").select("*"),
    ),
    pick("recurringSeries", wants("booking", "lessons"), () =>
      database.from("recurring_series").select("*"),
    ),
    pick("bookings", wants("booking", "lessons"), () =>
      database.from("bookings").select("*"),
    ),
    pick("lessonParticipants", wants("booking", "lessons"), () =>
      database.from("lesson_participants").select("*"),
    ),
    pick("integrationImports", wants("administration"), () =>
      database
        .from("integration_imports")
        .select("*")
        .order("created_at", { ascending: false }),
    ),
    pick("discountCodes", wants("administration", "booking"), () =>
      database
        .from("discount_codes")
        .select("*")
        .order("created_at", { ascending: false }),
    ),
  ]);
  const failed = [
    membership,
    studio,
    students,
    lessons,
    notes,
    assignments,
    materials,
    links,
    packages,
    packageDefinitions,
    packageBillingOptions,
    packageSubscriptions,
    packageGifts,
    linkedContacts,
    profileAssets,
    pricingRules,
    credits,
    payments,
    profiles,
    outbox,
    recommendations,
    bookingServices,
    availabilityRules,
    availabilityExceptions,
    serviceOfferings,
    conversations,
    conversationMessages,
    conversationStates,
    recurringSeries,
    bookings,
    lessonParticipants,
    integrationImports,
    discountCodes,
  ].find((result) => result.error);
  if (failed?.error) throw failed.error;
  // Read private fields after their versioned rows. A concurrent write may
  // require a version refresh, but must not supply older text with a newer row.
  const privateFieldsResult = await selectedQuery(
    role === "coach" && wants("students", "finance"),
    () =>
      database.rpc("coach_student_private_fields", {
        include_notes: wants("students"),
        include_rate_reasons: wants("finance"),
      }),
    signal,
    null,
  );
  if (privateFieldsResult.error) throw privateFieldsResult.error;
  const privateFields = privateFieldsResult.data as {
    notes?: Record<string, string>;
    rateReasons?: Record<string, string>;
  } | null;
  const member = membership.data;
  const authUserId = aggregate?.currentUserId
    ? String(aggregate.currentUserId)
    : (await supabase.auth.getUser()).data.user?.id;
  const currentLinkedContact = (linkedContacts.data ?? []).find(
    (row: any) =>
      row.user_id === authUserId &&
      (!studentId || row.student_id === studentId),
  );
  const materialLinks = links.data ?? [];
  const studentRows = students.data ?? [];
  let profileAssetRows = profileAssets.data ?? [];
  if (!aggregate && wants("identity", "work", "actorProfiles")) {
    const photoIds = [
      ...new Set(
        [
          member?.profile_photo_asset_id,
          ...studentRows.map((row: any) => row.profile_photo_asset_id),
        ].filter(Boolean),
      ),
    ];
    const photos = await selectedQuery(
      photoIds.length > 0,
      () =>
        database
          .from("file_assets")
          .select("id,storage_path,mime_type")
          .in("id", photoIds),
      signal,
    );
    if (photos.error) throw photos.error;
    profileAssetRows = photos.data ?? [];
  }
  const storagePaths = [
    ...(materials.data ?? []).map((row: any) => row.storage_path),
    ...profileAssetRows.map((row: any) => row.storage_path),
  ].filter((value: any): value is string => Boolean(value));
  const profileAssetPaths = new Map<string, string>(
    profileAssetRows.map(
      (row: any) => [row.id, row.storage_path] as [string, string],
    ),
  );
  const signedMaterialUrls = signAssetUrls
    ? await signedUrlsForPaths(database, storagePaths)
    : new Map<string, string>();
  const currentStudent = studentId
    ? studentRows.find((row: any) => row.id === studentId)
    : studentRows[0];
  const displayName = resolveAccountDisplayName(
    role,
    member?.display_name,
    currentStudent,
    currentLinkedContact,
  );
  const raw = (studio.data?.settings ?? {}) as Partial<
    StudioSnapshot["settings"]
  >;
  const settings = mergeStudioSettings(structuredClone(demoSnapshot.settings), {
    ...raw,
    studioName:
      raw.studioName ?? studio.data?.name ?? demoSnapshot.settings.studioName,
    timezone:
      studio.data?.timezone ?? raw.timezone ?? demoSnapshot.settings.timezone,
  });
  if (role === "student") {
    settings.timezone =
      currentStudent?.timezone_confirmed && currentStudent.timezone
        ? currentStudent.timezone
        : observedTimezone();
  } else if (role === "guardian") {
    settings.timezone =
      currentLinkedContact?.timezone_confirmed && currentLinkedContact.timezone
        ? currentLinkedContact.timezone
        : observedTimezone();
  }
  const brandingPaths = [
    settings.bookingPage?.classHeaderStoragePath,
    settings.bookingPage?.headshotStoragePath,
    settings.branding?.logoStoragePath,
    settings.branding?.coachProfilePhotoStoragePath,
    settings.dailyPopup.backgroundImageStoragePath,
  ].filter((value): value is string => Boolean(value));
  const brandingUrls = signAssetUrls
    ? await signedUrlsForPaths(database, brandingPaths)
    : new Map<string, string>();
  if (settings.branding?.logoStoragePath)
    settings.branding = {
      ...settings.branding,
      logoUrl: brandingUrls.get(settings.branding.logoStoragePath),
    };
  if (settings.branding?.coachProfilePhotoStoragePath)
    settings.branding = {
      ...settings.branding,
      coachProfilePhotoUrl: brandingUrls.get(
        settings.branding.coachProfilePhotoStoragePath,
      ),
    };
  if (settings.bookingPage?.classHeaderStoragePath)
    settings.bookingPage = {
      ...settings.bookingPage,
      classHeaderUrl: brandingUrls.get(settings.bookingPage.classHeaderStoragePath),
    };
  if (settings.bookingPage?.headshotStoragePath)
    settings.bookingPage = {
      ...settings.bookingPage,
      headshotUrl: brandingUrls.get(settings.bookingPage.headshotStoragePath),
    };
  const dailyPopupBackgroundUrl = settings.dailyPopup.backgroundImageStoragePath
    ? brandingUrls.get(settings.dailyPopup.backgroundImageStoragePath)
    : undefined;
  if (settings.dailyPopup.backgroundImageStoragePath)
    settings.dailyPopup = {
      ...settings.dailyPopup,
      backgroundImageUrl: dailyPopupBackgroundUrl || "",
    };
  return {
    studioId:
      member?.studio_id ??
      studio.data?.id ??
      students.data?.[0]?.studio_id ??
      "",
    role: (member?.role as Role) ?? role,
    displayName,
    currentUserId: authUserId,
    currentLinkedContactId: currentLinkedContact?.id,
    settings,
    students: studentRows.map((r: any) => ({
      id: r.id,
      studioId: r.studio_id,
      fullName: r.full_name,
      status: r.status,
      email: r.email,
      phone: r.phone,
      guardianName: r.guardian_name,
      guardianEmail: r.guardian_email,
      focusArea: r.focus_area,
      isMinor: r.is_minor,
      portalEnabled: r.portal_enabled,
      portalUsername: r.portal_username,
      actorPageEligible: r.actor_page_eligible,
      preferredName: r.preferred_name,
      pronouns: r.pronouns,
      goals: r.goals,
      leadSource: r.lead_source,
      tags: r.tags,
      driveFolderUrl: r.drive_folder_url,
      timezone: r.timezone,
      timezoneConfirmed: Boolean(r.timezone_confirmed),
      privateNotes: privateFields?.notes?.[r.id],
      defaultRateMinor: r.default_rate_minor,
      specialPricingEnabled: Boolean(r.special_pricing_enabled),
      portalPreferences: r.portal_preferences,
      notificationPreferences: r.notification_preferences,
      profilePhotoAssetId: r.profile_photo_asset_id,
      profilePhotoUrl: r.profile_photo_asset_id
        ? signedMaterialUrls.get(
            profileAssetPaths.get(r.profile_photo_asset_id) || "",
          )
        : undefined,
      profilePhotoPosition: r.profile_photo_position,
      stripeCustomerId: r.stripe_customer_id,
      paymentMethodSummary:
        typeof r.payment_method_summary === "string"
          ? r.payment_method_summary
          : r.payment_method_summary?.label || "",
      deletedAt: r.deleted_at,
      version: r.version,
      updatedAt: r.updated_at,
    })),
    lessons: (lessons.data ?? []).map((r: any) => ({
      id: r.id,
      studioId: r.studio_id,
      studentId: r.student_id,
      topic: r.topic,
      startsAt: r.starts_at,
      endsAt: r.ends_at,
      status: r.status,
      locationType: r.location_type,
      locationLabel: r.location_label,
      joinUrl: r.join_url,
      packageId: r.package_id,
      serviceId: r.service_id,
      offeringId: r.offering_id,
      seriesId: r.series_id,
      meetingProvider: r.meeting_provider,
      capacity: r.capacity,
      sourceProvider: r.source_provider,
      sourceExternalId: r.source_external_id,
      sourceConfidence:
        r.source_confidence == null ? undefined : Number(r.source_confidence),
      importedAt: r.imported_at,
      paymentStatus: r.payment_status,
      invoicePaymentPending: r.invoice_payment_pending,
      paymentNeedsReview: r.payment_needs_review,
      invoiceId: r.invoice_id,
      priceMinor: r.price_minor == null ? undefined : Number(r.price_minor),
      paidMinor: Number(r.paid_minor || 0),
      preparation: r.preparation ?? {
        planned: false,
        setupReady: false,
        materialsReady: false,
      },
      version: r.version,
      updatedAt: r.updated_at,
    })),
    notes: (notes.data ?? []).map((r: any) => ({
      id: r.id,
      lessonId: r.lesson_id,
      studentId: r.student_id,
      title: r.title,
      body: r.body,
      bodyHtml: r.body_html,
      richContent: r.rich_content,
      tags: r.tags,
      category: r.category,
      pinned: r.pinned,
      status: r.status,
      version: r.version,
      updatedAt: r.updated_at,
    })),
    assignments: (assignments.data ?? []).map((r: any) => ({
      id: r.id,
      lessonId: r.lesson_id,
      studentId: r.student_id,
      title: r.title,
      details: r.details,
      dueAt: r.due_at,
      status: r.status,
      helpRequested: r.help_requested,
      activityType: r.activity_type,
      activityConfig: r.activity_config,
      responses: r.responses,
      progress: r.progress,
      studentResponse: r.student_response,
      version: r.version,
      updatedAt: r.updated_at,
    })),
    materials: (materials.data ?? []).map((r: any) => {
      const link = materialLinks.find((l: any) => l.material_id === r.id);
      return {
        id: r.id,
        studentId: r.owner_student_id,
        lessonId: link?.lesson_id,
        title: r.title,
        category: r.category,
        role: link?.role ?? "library",
        status: r.status,
        approvalStatus: r.approval_status,
        storagePath: r.storage_path,
        externalUrl: r.storage_path
          ? signedMaterialUrls.get(r.storage_path)
          : r.external_url,
        caption: r.caption,
        mimeType: r.mime_type,
        fileSizeBytes:
          r.file_size_bytes == null ? undefined : Number(r.file_size_bytes),
        mediaKind: r.media_kind,
        publicEmbed: r.public_embed,
        sortOrder: r.sort_order,
        version: r.version,
        updatedAt: r.updated_at,
      };
    }),
    packages: (packages.data ?? []).map((r: any) => ({
      id: r.id,
      definitionId: r.definition_id || undefined,
      studentId: r.student_id,
      name: r.name,
      createdAt: r.created_at,
      expiresAt: r.expires_at,
      priceMinor: Number(r.price_minor),
      currency: r.currency,
      autoApply: Boolean(r.auto_apply),
      version: r.version,
      updatedAt: r.updated_at,
    })),
    packageDefinitions: (packageDefinitions.data ?? []).map((r: any) => ({
      id: r.id,
      studioId: r.studio_id,
      contextualStudentId: r.contextual_student_id ?? undefined,
      name: r.name,
      description: r.description,
      sessionCount: r.session_count,
      sessionDurationMinutes: r.session_duration_minutes,
      priceMinor: Number(r.price_minor),
      discountMinor: Number(r.discount_minor),
      currency: r.currency,
      expirationDays: r.expiration_days,
      eligibleServiceIds: r.eligible_service_ids,
      meetingProviders: r.meeting_providers,
      recurringEligible: r.recurring_eligible,
      visibility: r.visibility,
      directPurchase: r.direct_purchase,
      active: r.active,
      pricingServiceId: r.pricing_service_id,
      pricingServiceVersion: r.pricing_service_version,
      basePriceMinor:
        r.base_price_minor == null ? undefined : Number(r.base_price_minor),
      discountType: r.discount_type,
      discountBasisPoints: Number(r.discount_basis_points || 0),
      deliveryFormat: r.delivery_format,
      giftable: Boolean(r.giftable),
      pricingStatus: r.pricing_status,
      benefitText: r.benefit_text || undefined,
      locationPriceAdjustments: r.location_price_adjustments ?? {},
      depositMinor:
        r.deposit_minor == null ? undefined : Number(r.deposit_minor),
      version: r.version,
      updatedAt: r.updated_at,
    })),
    packageBillingOptions: (packageBillingOptions.data ?? []).map((r: any) => ({
      id: r.id,
      studioId: r.studio_id,
      definitionId: r.definition_id,
      renewalMode: r.renewal_mode,
      balanceThreshold: r.balance_threshold,
      stripePriceId: r.stripe_price_id,
      active: r.active,
      version: r.version,
      updatedAt: r.updated_at,
    })),
    packageSubscriptions: (packageSubscriptions.data ?? []).map((r: any) => ({
      id: r.id,
      studioId: r.studio_id,
      studentId: r.student_id,
      definitionId: r.definition_id,
      billingOptionId: r.billing_option_id,
      packageId: r.package_id,
      renewalMode: r.renewal_mode,
      balanceThreshold: r.balance_threshold,
      autoApply: r.auto_apply,
      status: r.status,
      nextBillingAt: r.next_billing_at,
      version: r.version,
      updatedAt: r.updated_at,
    })),
    packageGifts: (packageGifts.data ?? []).map((r: any) => ({
      id: r.id,
      studioId: r.studio_id,
      definitionId: r.definition_id,
      purchaserName: r.purchaser_name,
      purchaserEmail: r.purchaser_email,
      recipientName: r.recipient_name,
      recipientEmail: r.recipient_email,
      message: r.message,
      deliverAt: r.deliver_at,
      packageId: r.package_id,
      claimedStudentId: r.claimed_student_id,
      status: r.status,
      expiresAt: r.expires_at,
      version: 1,
      updatedAt: r.updated_at,
    })),
    linkedContacts: (linkedContacts.data ?? []).map((r: any) => ({
      id: r.id,
      isPrimaryPayer: Boolean(r.is_primary_payer),
      isPrimarySchedulingContact: Boolean(r.is_primary_scheduling_contact),
      receivesFinancialEscalations: Boolean(r.receives_financial_escalations),
      studioId: r.studio_id,
      studentId: r.student_id,
      userId: r.user_id,
      fullName: r.full_name,
      email: r.email,
      timezone: r.timezone,
      timezoneConfirmed: Boolean(r.timezone_confirmed),
      relationshipType: r.relationship_type,
      relationshipLabel: r.relationship_label,
      canViewSchedule: r.can_view_schedule,
      canManageLessons: r.can_manage_lessons,
      canViewWork: r.can_view_work,
      canManageProfile: r.can_manage_profile,
      canViewFinance: r.can_view_finance,
      canReceiveNotifications: r.can_receive_notifications,
      notificationPreferences: r.notification_preferences,
      portalPreferences: r.portal_preferences,
      portalEnabled: r.portal_enabled,
      version: r.version,
      updatedAt: r.updated_at,
    })),
    studentPricingRules: (pricingRules.data ?? []).map((r: any) => ({
      id: r.id,
      studioId: r.studio_id,
      studentId: r.student_id,
      serviceId: r.service_id,
      priceMinor: Number(r.price_minor),
      locationPriceAdjustments: r.location_price_adjustments ?? {},
      reason: privateFields?.rateReasons?.[r.id] ?? "",
      startsAt: r.starts_at,
      endsAt: r.ends_at,
      active: r.active,
      version: r.version,
      updatedAt: r.updated_at,
    })),
    creditEntries: (credits.data ?? []).map((r: any) => ({
      id: r.id,
      packageId: r.package_id,
      lessonId: r.lesson_id,
      kind: r.kind,
      quantity: r.quantity,
      reason: r.reason,
      createdAt: r.created_at,
    })),
    payments: (payments.data ?? []).map((r: any) => ({
      id: r.id,
      studentId: r.student_id,
      packageId: r.package_id,
      kind: r.kind,
      amountMinor: Number(r.amount_minor),
      accountCredit: r.account_credit,
      currency: r.currency,
      externalReference: r.external_reference,
      reason: r.reason,
      createdAt: r.created_at,
    })),
    actorProfiles: (profiles.data ?? []).map((r: any) => ({
      id: r.id,
      studentId: r.student_id,
      slug: r.slug,
      displayName: r.display_name,
      bio: r.bio,
      status: r.status,
      draftStatus: r.draft_status || undefined,
      publishedRevisionId: r.published_revision_id,
      draftContent: r.draft_content ?? {},
      version: r.version,
      updatedAt: r.updated_at,
    })),
    outbox: (outbox.data ?? []).map((r: any) => ({
      id: r.id,
      deliveryMode: r.delivery_mode,
      bookingId: r.booking_id ?? undefined,
      suppressionReason: r.suppression_reason ?? undefined,
      recipientIntent: r.recipient_intent ?? undefined,
      automationRuleId: r.automation_rule_id ?? undefined,
      studentId: r.student_id,
      lessonId: r.lesson_id,
      correlationId: r.correlation_id,
      channel: r.channel,
      recipient: r.recipient,
      subject: r.subject,
      body: r.body,
      status: r.status,
      attempts: r.attempts,
      lastError: r.last_error,
      sendAt: r.send_at,
      eventKey: r.event_key,
      version: r.version,
      updatedAt: r.updated_at,
    })),
    recommendations: (recommendations.data ?? []).map((r: any) => ({
      id: r.id,
      studioId: r.studio_id,
      studentId: r.student_id,
      entityType: r.entity_type,
      entityId: r.entity_id,
      reasonCode: r.reason_code,
      title: r.title,
      explanation: r.explanation,
      evidence: r.evidence,
      urgency: r.urgency,
      dueAt: r.due_at,
      suggestedAction: r.suggested_action,
      requiresConfirmation: r.requires_confirmation,
    })),
    bookingServices: (bookingServices.data ?? []).map((r: any) => ({
      id: r.id,
      version: r.version,
      updatedAt: r.updated_at,
      studioId: r.studio_id,
      slug: r.slug,
      name: r.name,
      description: r.description,
      category: r.category,
      durationMinutes: r.duration_minutes,
      priceMinor: Number(r.price_minor),
      depositMinor: Number(r.deposit_minor),
      depositType: r.deposit_type,
      depositPercentage:
        r.deposit_percentage === null
          ? undefined
          : Number(r.deposit_percentage),
      balanceDueTiming: r.balance_due_timing,
      balanceDueHours: r.balance_due_hours,
      autoChargeBalance: r.auto_charge_balance,
      currency: r.currency,
      capacity: r.capacity,
      locationOptions: r.location_options,
      defaultLocation: r.default_location,
      recurrenceOptions: r.recurrence_options,
      paymentPolicies: r.payment_policies,
      bufferBeforeMinutes: r.buffer_before_minutes,
      bufferAfterMinutes: r.buffer_after_minutes,
      bufferByLocation: r.buffer_by_location ?? {},
      locationPriceAdjustments: r.location_price_adjustments ?? {},
      minimumNoticeHours: r.minimum_notice_hours,
      bookingHorizonDays: r.booking_horizon_days,
      slotIntervalMinutes: r.slot_interval_minutes,
      policy: r.policy,
      policyVersion: r.policy_version,
      published: r.published,
    })),
    availabilityRules: (availabilityRules.data ?? []).map((r: any) => ({
      id: r.id,
      version: r.version,
      updatedAt: r.updated_at,
      studioId: r.studio_id,
      serviceId: r.service_id,
      weekday: r.weekday,
      startsAtLocal: r.starts_at_local,
      endsAtLocal: r.ends_at_local,
      timezone: r.timezone,
      active: r.active,
    })),
    availabilityExceptions: (availabilityExceptions.data ?? []).map(
      (r: any) => ({
        id: r.id,
        version: r.version,
        updatedAt: r.updated_at,
        studioId: r.studio_id,
        serviceId: r.service_id,
        startsAt: r.starts_at,
        endsAt: r.ends_at,
        kind: r.kind,
        label: r.label,
      }),
    ),
    serviceOfferings: (serviceOfferings.data ?? []).map((r: any) => ({
      id: r.id,
      version: r.version,
      updatedAt: r.updated_at,
      studioId: r.studio_id,
      serviceId: r.service_id,
      title: r.title,
      startsAt: r.starts_at,
      endsAt: r.ends_at,
      enrollmentClosesAt: r.enrollment_closes_at,
      capacity: r.capacity,
      enrolled: r.enrolled,
      lessonIds: r.lesson_ids,
      published: r.published,
      description: r.description,
      meetingUrl: r.meeting_url,
      classroom: r.classroom,
      resourceLinks: r.resource_links ?? [],
    })),
    conversations: (conversations.data ?? []).map((r: any) => ({
      id: r.id,
      studioId: r.studio_id,
      kind: r.kind,
      studentId: r.student_id,
      offeringId: r.offering_id,
      title: r.title,
      lastMessageAt: r.last_message_at,
      version: r.version,
      updatedAt: r.updated_at,
    })),
    conversationMessages: (conversationMessages.data ?? []).map((r: any) => ({
      id: r.id,
      conversationId: r.conversation_id,
      studioId: r.studio_id,
      authorUserId: r.author_user_id,
      authorRole: r.author_role,
      attachments: r.attachments,
      authorName: r.author_name,
      body: r.body,
      createdAt: r.created_at,
    })),
    conversationStates: (conversationStates.data ?? []).map((r: any) => ({
      conversationId: r.conversation_id,
      userId: r.user_id,
      lastReadAt: r.last_read_at,
      draftBody: r.draft_body || "",
      updatedAt: r.updated_at,
    })),
    recurringSeries: (recurringSeries.data ?? []).map((r: any) => ({
      id: r.id,
      version: r.version,
      updatedAt: r.updated_at,
      studioId: r.studio_id,
      serviceId: r.service_id,
      studentId: r.student_id,
      kind: r.kind,
      cadence: r.cadence,
      status: r.status,
      startsOn: r.starts_on,
      endsOn: r.ends_on,
      occurrenceCount: r.occurrence_count,
      paymentPolicy: r.payment_policy,
      nextBillingAt: r.next_billing_at,
      recurrenceRule: r.recurrence_rule,
      studentCanModify: r.student_can_modify,
      priceMinor: r.price_minor === null ? undefined : Number(r.price_minor),
      discountMinor: Number(r.discount_minor),
      meetingProvider: r.meeting_provider,
      pausedAt: r.paused_at,
    })),
    bookings: (bookings.data ?? []).map((r: any) => ({
      id: r.id,
      version: r.version,
      updatedAt: r.updated_at,
      studioId: r.studio_id,
      reference: r.reference,
      serviceId: r.service_id,
      offeringId: r.offering_id,
      seriesId: r.series_id,
      studentId: r.student_id,
      guestName: r.guest_name,
      guestEmail: r.guest_email,
      guardianName: r.guardian_name,
      guardianEmail: r.guardian_email,
      forMinor: r.for_minor,
      portalRequested: r.portal_requested,
      startsAt: r.starts_at,
      endsAt: r.ends_at,
      timezone: r.timezone,
      location: r.location,
      inPersonLocation: r.in_person_location,
      locationConfirmedAt: r.location_confirmed_at,
      status: r.status,
      paymentPolicy: r.payment_policy,
      paymentStatus: r.payment_status,
      totalMinor: Number(r.total_minor),
      paidMinor: Number(r.paid_minor),
      discountCodeId: r.discount_code_id,
      discountMinor: Number(r.discount_minor || 0),
      currency: r.currency,
      policySnapshot: r.policy_snapshot,
      pricingSnapshot: r.pricing_snapshot,
      balanceDueAt: r.balance_due_at,
      autoChargeBalance: r.auto_charge_balance,
      adminOverride: r.admin_override,
      rescheduleCount: r.reschedule_count,
    })),
    lessonParticipants: (lessonParticipants.data ?? []).map((r: any) => ({
      id: r.id,
      lessonId: r.lesson_id,
      bookingId: r.booking_id,
      studentId: r.student_id,
      displayName: r.display_name,
      email: r.email,
      status: r.status,
    })),
    integrationImports: (integrationImports.data ?? []).map((r: any) => ({
      id: r.id,
      studioId: r.studio_id,
      provider: r.provider,
      externalId: r.external_id,
      detectedSource: r.detected_source,
      studentId: r.student_id,
      lessonId: r.lesson_id,
      status: r.status,
      confidence: Number(r.confidence),
      matchedBy: r.matched_by,
      verifiedAt: r.verified_at,
      verifiedBy: r.verified_by,
      verificationNote: r.verification_note,
      payload: r.payload ?? {},
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    })),
    discountCodes: (discountCodes.data ?? []).map((r: any) => ({
      id: r.id,
      studioId: r.studio_id,
      code: r.code,
      description: r.description,
      discountType: r.discount_type,
      amount: Number(r.amount),
      currency: r.currency,
      serviceIds: r.service_ids ?? [],
      active: r.active,
      startsAt: r.starts_at,
      endsAt: r.ends_at,
      maxRedemptions: r.max_redemptions,
      redemptionCount: r.redemption_count,
      version: r.version,
      updatedAt: r.updated_at,
    })),
  } as StudioSnapshot;
}
