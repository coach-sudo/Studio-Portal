# SH-B coach review

Use the protected Coach’D staging preview and the synthetic Coach sign-in from SH-A. Start in **Students → Households**.

1. Open Casey Morgan’s connected relationship. Choose **Create household from this group**, enter a name, and select the learner or learners you intend to assign. Review the selection and save. Open each learner to check that the existing contact remains in place.
2. Open **Members**. Add an existing student by searching the roster. From that learner’s membership, review a move to another household or choose to end membership. Confirm the learner, current and proposed household, effective time, responsibilities, and any obligations or packages listed. Open **History** to confirm the previous membership is retained.
3. Open **Accounts & access**. Select a learner’s account and compare contact email, login email, invitation delivery, activation, and portal access. Review the invitation or recovery confirmation with a synthetic address and cancel before sending unless you are explicitly testing message delivery.
4. Open a related contact for one learner. Use **Manage Access** to review scheduling, training, finance, and notifications for that learner. Check that changing a permission for one learner leaves each other learner’s relationship intact. Primary payer and scheduling assignments still belong to the learner.
5. Try an independent adult in Students, then return to the original household. Check the member action and its confirmation on a narrow phone width.

Archiving requires an empty household and preserves its history. Restoring a household makes it available for future assignments. Student removal, identity relinking, and consent-based adult transitions use the existing reviewed procedures. Booking authority follows existing scheduling and booking rules. The release adds no separate per-student booking switch.

The migration adds administrative household and membership tables, coach-scoped reads and mutations, and separates login email and queued credential delivery from contact changes. It requires no content backfill.
