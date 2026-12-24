# Redesign component registry

| Foundation                    | Existing owner and consumers                                                                                                                                                                   |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Public catalogs | `BookingIntro.tsx` owns the optional benefit line for live pages and appearance preview. `bookingTheme.css` owns the divided service list. `ClassSchedule` retains date and time formatting. |
| Classrooms | `ClassWorkspace.tsx` and `ClassDetails.css` own the schedule, enrollment and location definition list for coach and learner views. |
| Layout and theme              | `src/styles/tokens.css`, `src/styles/product.css`, `src/app-system.css`, and `src/cohesion.css` provide shared style layers. Feature styles own feature-specific layout.                       |
| Status and overlays           | `src/components/Primitives.tsx` owns `Status`, `Dialog`, and `Drawer`. A1 uses `Status` in the Lesson History row. A2 uses the shared `workflow-content` inset in the package purchase dialog. |
| Navigation and record context | `AppShell.tsx`, `StudentPortal.tsx`, `useWorkspaceLocation.ts`, and `recordLinks.ts` own navigation and return context. Lesson History uses its existing link and `portalContextLink`.         |
| Actor preview                 | `ActorBuilder.css` owns the private Builder scroll container and preview controls. `ActorProfilePreview.css` bounds the private portrait within the preview.                                   |
| Writing                       | `WritingArea.tsx` owns the expanding textarea. `StudentWorkspace.tsx` owns the current rich notes composer.                                                                                    |
| Files and resources           | `src/data/uploads.ts` owns the authenticated upload path. `LessonFiles.tsx` and the library features handle attachment and selection workflows.                                                |
| Browser fixtures              | `e2e/candidate-local/fixture.ts` supplies synthetic lessons, masked Household finance permissions, and package choices. A3 uses the existing local workspace and private draft flow.           |

## Release B extensions

| Shared owner                                    | Extension and pilot consumers                                                                                                                                            |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `tokens.css`                                    | Heading and body stacks, line heights, control borders, disabled pairs, and complete dark foreground and surface pairs.                                                  |
| `product.css`                                   | Reference-aligned hierarchy and navigation, responsive record text, pending and disabled controls, validation and focus, overlays, empty states, and motion preferences. |
| `StudioToday.tsx`                               | Existing Up next and today's lesson sections share one responsive layout wrapper and preserve document order.                                                            |
| `ActorBuilder.tsx`, `StudentPortalPayments.tsx` | Existing pending flags expose `aria-busy`; handlers and existing single-flight guards are retained.                                                                      |
| `Primitives.tsx`                                | Existing `Status`, `Section`, `Dialog`, `Drawer`, `PageSkeleton`, and `InlineNotice` continue to own semantics and behavior. Styles extend these primitives.             |
| `ActorProfilePreview.css`                       | Private preview alone stacks the inherited public hero at tablet widths and wraps long titles; public page styles and publication content are preserved.                 |

## Contextual imagery

| Context              | Image source and fallback                                                                                                                                                                       |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Shell account action | Neutral account icon. The compact sidebar identity may use the signed-in role's photo.                                                                                                          |
| Student record       | The current learner's authorized profile photo and crop. Removed when absent or unavailable.                                                                                                    |
| Coach Actor review   | The selected Actor asset in the current learner's Actor materials.                                                                                                                              |
| Public Actor hero    | The selected published headshot or a published image categorized as a headshot. The introduction expands when the headshot is absent or unreachable. Other images retain their gallery context. |

Page headers take titles and contextual actions. They do not choose portrait URLs. ContextPhoto only renders the supplied URL and removes failed images. Data access, HTML image policies, and Actor media authorization remain with the existing owners.

## Workspace composition contracts

`WorkspaceToolbar` provides the shared top rail for Coach and learner roles. It accepts the studio name, search action, authorized context control and scoped actions. It has no portrait input. `PageHeader` presents the page's title and action without resolving an entity image. `Section` owns heading and region structure. Its opt-in flush treatment lets the Library put search and results on the workspace canvas while embedded resource pickers keep their current structure.

`StudioToday` and `StudentPortalHome` own dashboard focal points and responsive reading order. `FamilyHub` owns the permission-scoped timeline and learner action rail. `FinanceCenter` owns its reporting ledger. `ContextPhoto` remains the rendering primitive for explicitly chosen learner and performer images. Account identity, resource selection, messaging, Activity Center, writing and publication continue to use their existing controls and data boundaries.

## Accepted PR #133 interaction contracts

- `AuthGate` checks role access on session initialization and sign-in. Token renewal preserves the current check, and a temporary lookup failure offers retry at the exact URL.
- `StudioActorPages` keeps confirmation outside the scrolling preview and sends the selected revision through the existing review command. Approval and publication remain distinct.
- `WritingArea.css` preserves visible emphasis in the editor and note readback with an italic font face and scoped style synthesis.
- `StudentWorkspaceNotes` clears both note and lesson URL selections on dismissal. Shared overlays restore focus and scrolling, and editing keeps its existing draft protections.

## PRC-01 ownership

- Keep entry order from `main.tsx`. The historical `styles.css` and `cohesion.css` precede `app-system.css` layout, semantic tokens, product interactions and connected workspace adaptations. Keep booking theme, booking flow, introduction and appearance imports with their consumers. Dashboard, directory, billing, Actor and writing styles follow their feature imports.
- `useOverlayFocus` shares the stack, keyboard trap, scroll lock and focus return across dialogs, drawers and announcements. `Dialog.closeDisabled` protects pending reviews. Use radios for an exclusive choice and `Toggle` for independent settings.
- `groupLessonNotes` orders already scoped notes. Each workspace owns selection, filters and publication scope. `automationRulesQuery` shares read options only. `StudentWorkspace` loads the note composer on demand. The composer owns editing and private recovery.

## PRC-01.1 ownership

- `SidebarBrand` renders the authorized shell identity and collapse control. The individual shells retain their navigation and titles. `TermsPage` owns public navigation around a separately authored legal document.
- `useBookingCodes` owns active referral and discount input for the public catalog. `BookingFlow` owns the request and follows the returned outcome. Tab persistence is optional.
- `AddResourceFlow` owns the initial material choices and their compact layout. `Drawer` can return focus by opener ID when loading the workspace replaces the original node. Payment history styling stays in the learner feature.
