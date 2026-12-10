# SH-B coach review

Use the protected Coach’D staging preview and the synthetic Coach sign-in from SH-A. Start in **Students → Households**.

1. Open Casey Morgan’s connected relationship. Choose **Create household from this group**, enter a name, and select the learner or learners you intend to assign. Review the selection and save. Open each learner to check that the existing contact remains in place.
2. Open **Members**. Add an existing student by searching the roster. From that learner’s membership, review a move to another household or choose to end membership. Confirm the learner, current and proposed household, effective time, responsibilities, and any obligations or packages listed. Open **History** to confirm the previous membership is retained.
3. Open **Accounts & access**. Select a learner’s account and compare contact email, login email, invitation delivery, activation, and portal access. Review the invitation or recovery confirmation with a synthetic address and cancel before sending unless you are explicitly testing message delivery.
4. Open a related contact for one learner. Use **Manage Access** to review scheduling, training, finance, and notifications for that learner. Check that changing a permission for one learner leaves each other learner’s relationship intact. Primary payer and scheduling assignments still belong to the learner.
5. Try an independent adult in Students, then return to the original household. Check the member action and its confirmation on a narrow phone width.

Archiving requires an empty household and preserves its history. Restoring a household makes it available for future assignments. Student removal, identity relinking, and consent-based adult transitions use the existing reviewed procedures. Booking authority follows existing scheduling and booking rules. The release adds no separate per-student booking switch.

The migration adds administrative household and membership tables, coach-scoped reads and mutations, and separates login email and queued credential delivery from contact changes. It requires no content backfill.

## Focused second review

- In a learner’s **Account**, try the main invitation or recovery action, review the payer and scheduling contact, and open **Manage Access**. Contact email and invitation delivery are under **Account details**.
- In **Billing**, check the balance, credits, packages, and payer before opening lesson charges or payment history. In a named household, use **Billing** to check the same information by learner.
- Review a membership change. Check the learner, destination, effective time, and visible commitments. Open additional details when needed, then check the movement and actor in **History**.
- In the portal, review the independent student home and switch between authorized learners in **Family Hub**. Check a narrow viewport. Synthetic test evidence covers the revoked-learner case.

## Perspectives for the remaining releases

Each release reviews the applicable coach, independent student, guardian, household user, and authorized payer journeys.

- **SH-C1 Billing** includes learner and guardian summaries, obligations, payment history, credits, packages, and authorized payment actions.
- **SH-C2a Package offerings** includes finding, understanding, and purchasing eligible offers.
- **SH-C2b Custom packages** includes personalized offers, terms, expiration, use, shared eligibility, acceptance, and renewal.
- **SH-C2c Individualized pricing** shows applicable prices in authorized booking and purchasing flows. Private administrative pricing reasons stay in the coach workspace.
- **SH-D Connected experience** unifies the earlier improvements across navigation, account, training, scheduling, billing, accessibility, and mobile.
