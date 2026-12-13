// A payer's access to invoices alone does not include a learner's referral activity.
export function canUseLearnerReferrals(access: {
  canViewSchedule?: boolean;
  canViewWork?: boolean;
  canManageProfile?: boolean;
}) {
  return (
    access.canViewSchedule === true ||
    access.canViewWork === true ||
    access.canManageProfile === true
  );
}
