# The Workbench

## First entry

The header and page stay laid out but hidden until the first ideas sync and solution list
settle, then enter together over 600ms. A valid saved ideas cache enters immediately.
Sync errors reveal the header and prompt immediately. Refreshes keep the shell visible.
Reduced motion removes the entrance animation.

The Workbench keeps ideas with tags, pins, search and archive alongside date-grouped notes and Personal/Professional tasks.
Everything includes tasks in the current space, using the Tasks view's completed-task filter.
On the same date, Everything lists daily notes first, then tasks, then solution entries.
The calendar below Tags filters by date, with today selected initially. Click a date and Shift-click another for an
inclusive range; on touch screens, tap the first and last dates. Clear shows all dates, and Today selects today.
Calendar counts reflect the active view, space, company, search, tags and completion filter before the date filter.
Global notes and undated tasks remain visible regardless of the date filter. Solution entries use their last-updated date.
Changing filters or views preserves the expanded or collapsed state of Global and No date. No date shares its state between Everything and Tasks.
Filtered months show all matching dates. When the date filter is cleared, month sections show today, the preceding 4
local calendar days, and future entries; expand a month to show older entries. The Previews button shows or hides
short excerpts in list rows.
Click an item's title in the list to open its editor; click elsewhere on its row to open the reader.
Use the minus and plus buttons beside the reader title to change its text size from 80% to 200%.
Use 100% to reset it. The setting is saved in the current browser.
Drag the handle beside a dated note to reorder notes on the same day and in the same Personal or Professional space.
The order syncs across devices; clear search and tag filters before reordering.
Tasks and daily notes have a company. The company filter in the navigation applies to both spaces; Global notes and
solution entries remain visible. Switching spaces resets the filter to that space's default, or all companies if it
has no default. Clear the company filter before reordering notes.
Use the gear beside the filter to manage companies and choose both space defaults. Each company's gear can rename,
archive, restore or delete an unused company. A company used by a task or note cannot be deleted. Moving an entry between spaces keeps its company,
and a split task inherits its source task's company.
Tasks may be undated, and their dates can be changed or cleared. Undated tasks appear in the No date list group.

The rail lists Global Notes above Daily Notes. Pinned is inside the expandable Solutions section.
When the rail is collapsed, Archived and Solutions are hidden. The Type column can be resized; double-click its divider to reset it.
In the task reader, activate a checklist step to cycle through open, complete, and skipped.
Skipped steps are struck out and excluded from the progress total. Activating a skipped step reopens it.
From the task editor, select checklist steps to move into a new dated task. Saving creates the new task and saves
the original editor's changes while removing the selected steps in one change. If the original changed elsewhere,
it stays intact and both editor texts remain available for recovery on this device.
Search highlights the matching text in idea, note and task results in the theme accent color.
Duplicate on an idea card opens a new-idea editor with its title, Markdown details, tags, solution, status and priority copied.
On desktop, the maximize button expands an idea, task or note editor to fill the viewport. It sits beside the title in
the idea editor and in the upper-right corner of the others. The choice is remembered for later editors
in the same browser, and the button restores the normal size.
Save creates a separate idea with new timestamps, without pinning or archiving it. Closing it creates nothing.
Data syncs to a PostgreSQL database through a small Express server. The browser keeps an outbox, so capture works
offline and changes upload when the connection returns.

## Offline use

Open the app once while connected and let it finish loading. The service worker saves the complete app shell,
both themed icons and, when available, the font. After that, you can reopen `/notes`, `/tasks`, `/ideas`, `/archive/notes`, `/archive/tasks` or `/archive/solutions` without
Internet, search cached records, create and edit ideas and notes, and edit, complete and reorder tasks.
Saved changes stay in this browser's outboxes across reloads and upload automatically when the connection returns.
Retry receipts prevent a repeated upload from applying twice; the conflict rules below still apply.

Offline data is specific to each browser and origin. The Cloudflare and Tailscale URLs have separate caches.
An unvisited URL cannot open offline, and clearing browser storage removes its cached records and unsent changes.
Manage solutions needs a connection; offline idea editors use the last downloaded solution list.
Managing companies also needs a connection. Company assignments use a separate outbox and need a previously
downloaded company list. If an assignment conflicts with a change on the server, the saved choice remains on this
device for review; retry applies it against the current assignment, or discard keeps the server assignment.
When no company list is cached, tasks and daily notes can still be saved offline. New entries receive the space's
current default when they sync; edits leave the existing company unchanged. A draft with a saved company choice
requires the company list before it can be saved.
Network requests time out after 10 seconds rather than holding refresh and sync indefinitely.

New and edit dialogs focus the dialog on iPhone and iPad, including iPads using a desktop user agent.
The keyboard stays closed until you tap a field. Desktop dialogs focus the title; closing a dialog restores focus
to its opener. Empty idea dialogs close from the X, Escape or the backdrop. Editors containing title or body text close only through Save or the X, which first turns into a Discard button to confirm.
On desktop, idea, note and task editors have the same height and use the extra space for writing. Dialogs open near
the top of the page; touch layouts stay centered.

On phones, page filters fill their rows and header navigation uses icons with accessible link names.
The Details toolbar stays on one row, with Edit/Preview left, Add image link right and equal gaps around Add section.
The two actions are icon-only on phones. Idea editors keep Solution left and Priority right, with Status between them
when a solution is selected; long solution names shorten visually to fit.

Rendered Markdown code blocks, inline code and help examples use bundled Fira Code. Regular text and the
Markdown editor keep the app font.
In Details edit mode, Tab inserts 4 spaces and Shift+Tab removes one indentation level.
Selected lines indent or outdent together. Small arrows below the edit area show the current line's indentation
depth, one per level. Press Escape then Tab to move focus out of the editor.

Modal frames, editor body frames and discard-confirmation panels have square corners.
Modal X buttons are borderless, with a transparent resting background and the same hover treatment.
They use 30px targets on desktop and 40px on touch screens. Chips and other small controls keep their own shapes.
On phones, the editor body fills the available screen height; properties follow below in Edit and are hidden in Preview.
Uploaded images open in an in-app modal, fit the viewport and never exceed their original dimensions.

Installed iPhone and iPad apps (iOS/iPadOS 26) show no blur over the top bar because of two parts of `index.html`.
Keep both when editing the page head or shell:

- The viewport has no `viewport-fit=cover`, and `apple-mobile-web-app-status-bar-style` is `default`.
- An empty `.pwa-status-bar-surface` is the first child of `<body>`. It is 11px high, fixed to the top, clipped to
  text and shown only in standalone WebKit. iOS samples it as a solid top edge instead of blurring.

This fix was confirmed on a physical iPhone and iPad on 12/1/2026. Browser emulation cannot show the blur.

Manage solutions saves checkbox changes immediately and closes with the X.
The borderless header Refresh and Theme buttons change fill and text color only while active.
Refresh stays active until ideas, notes, tasks and solutions finish refreshing, including after a failed request.

Keyboard shortcuts switch Personal/Professional (Alt+Shift+P), switch light/dark (Alt+Shift+T), create an item for the current
view (Alt+Shift+N), and show shortcut help (Alt+Shift+?). E, N, S and T select Everything, Daily Notes, Solutions and Tasks.
Up and Down select the previous or next visible row and update the reader, stopping at either end of the list.
Shortcuts do not interrupt editing.

## Local development

Run `npm install`. Start the API with the in-memory store in one terminal:

```powershell
$env:STORAGE_BACKEND = 'memory'
$env:ALLOWED_ORIGINS = 'http://127.0.0.1:4179,http://127.0.0.1:8802'
npm run build; npm start
```

Then run `npm run dev` in a second terminal. Vite serves the app on port 4179 and proxies `/api` to port 8802. The
memory store loses every note when the server stops.

## Checks

Run `npm run lint`, `npm run typecheck`, `npm test` and `npm run build`. `npx playwright test` builds the app and runs
the browser tests on 3 workers. Each worker gets its own in-memory server on ports 4180 to 4182, so tests never share
data. Import `test` and `expect` from `tests/fixtures.ts` in new specs that use the shared server.

## Sync rules

- Every change carries a `mutationId`. The server records a receipt for each one, in the same transaction as the write,
  and keeps receipts permanently, so a retried request never applies twice.
- An edit based on an old version, or on a deleted note, is saved as a new note titled `<title> (copy)`. Both versions
  are kept.
- Edits made before a change is sent fold into it. Edits made after it is sent queue behind it and rebase onto the result.

## Notes

Ideas, journal/global notes and tasks have an **Add image link** button. Enter an optional
image label, sign in, then use **Browse OneDrive** to select an image. Selection inserts
the image link directly; there is no separate URL field or Insert link button.
Personal OneDrive and work/school SharePoint links are supported. The image stays in
OneDrive and opens in a new tab with its existing permissions; no file is uploaded or
made public. Links are stored as Markdown in the existing body text and work offline
as saved references, but opening the image requires a connection. To remove a link,
delete its `[label](url)` text in the editor.

Image links show a 120 x 90 thumbnail in saved ideas, notes and tasks, including
the note editor's Preview mode, while signed in to OneDrive. Click a loaded thumbnail
or its label to view the image in the app, up to 2560 pixels on the long side; Escape, the X or a click
outside closes it. Ctrl-click, or a click while no thumbnail is shown, opens OneDrive. Use **Sign in for thumbnail** after a reload.
Thumbnails are requested with read-only Microsoft access; neither image bytes nor
temporary thumbnail URLs are saved in the body or database. OneDrive permissions
remain unchanged. Offline, expired access and unavailable previews show an
explanation beside the original link. A pasted link must be accessible to the
signed-in OneDrive account.

### Local images

The note editor also has an **Add image** button, accepts pasted or dropped image files,
and works on iPhone with the camera and photo library. Images are PNG, JPEG, GIF or WebP
up to 10 MiB, chosen by their file bytes rather than their extension or declared type.
The server stores each one under a random name in `IMAGE_DIRECTORY` (the deployed
`{data}\images` folder; memory runs use a temporary folder) and serves it from
`/api/images/<file>`. Uploads need a connection. The app never removes stored files, so
delete them from the folder by hand if you no longer need them. Local images show a
320 x 240 maximum thumbnail that opens the full image in a new tab.

### Browse OneDrive setup

The same editor can browse OneDrive using Microsoft's v8 file picker. Sign in to
OneDrive, then choose **Browse OneDrive**, select an image and choose **Use image**.
The image's name and existing file URL are inserted into the body. This selects
an existing file; it does not upload files or create/change sharing permissions.
Recipients still need permission to open the image. Canceling leaves the body unchanged.
Browsing needs a connection, pop-ups and Microsoft consent. Paste-link entry remains
available by writing `[label](url)` directly in the body when browsing is unavailable.

Register a Microsoft Entra application for the OneDrive account you intend to use.
For personal OneDrive, allow personal Microsoft accounts and add delegated Microsoft
Graph `Files.Read` permission. The consumer picker requests `OneDrive.ReadOnly`.
For work/school OneDrive, use that account's tenant and add delegated SharePoint
`MyFiles.Read` permission. No client secret or application-level permission is needed.
The registration's supported account types must match the configured tenant.

Add these **Single-page application** redirect URIs (not Web redirects):

- `http://127.0.0.1:4181/onedrive-auth.html` for the local review preview.
- `http://127.0.0.1:4179/onedrive-auth.html` for Vite development.
- `https://the-workbench.headlonglabs.com/onedrive-auth.html`.
- `https://jimbrownhome1.tail8ad282.ts.net:8802/onedrive-auth.html`.

Configure the API process, or the host's existing `shared\secrets\app.env`, with
`ONEDRIVE_CLIENT_ID=<application-client-id>`. This public identifier is not a secret.
Personal OneDrive is the default. For work/school OneDrive also set
`ONEDRIVE_TENANT_ID=<tenant-guid>` and
`ONEDRIVE_BASE_URL=https://<tenant>-my.sharepoint.com` (an origin with no trailing slash).
Restart the API to load configuration. `/api/onedrive` exposes only these public picker
settings, never credentials. The CSP permits only the configured OneDrive origin,
Microsoft's sign-in endpoint and the consumer file-metadata endpoint. Without
configuration it retains same-origin network restrictions.

Microsoft tokens stay in the browser's in-memory MSAL cache and are sent only to
Microsoft. They are never stored in notes, the Workbench database, browser localStorage
or the service-worker cache. The OAuth callback bypasses offline shell caching.
The signed-in session is shared by all image editors and thumbnails until the page
is reloaded or closed. Closing a note, reopening it, or switching between ideas,
notes and tasks does not require another sign-in.
When a sign-in expires, sign in again before browsing. Real-account acceptance requires
selecting and reopening a private image after configuring the registration, including
on the intended iPhone/iPad and both production access paths.

The header's `Notes | Tasks | Ideas` control switches between pages. Notes is the home page: `/` opens `/notes`, Ideas lives at `/ideas`, and Archive is at `/archive`. The desktop navigation rail can collapse to icons. Archive is a collapsible rail group with Notes, Tasks and Solutions beneath it. The group starts collapsed and its state is saved on the device. Archived daily notes and dated tasks appear under Archive Notes and Tasks, read-only, and leave the main views, counts, search and tags. Archive or restore one item from the reader's menu, or select a calendar range and use Archive/Restore N in range; the range respects the current space, type, tag, company and search filters, and includes completed tasks hidden by Hide done. Global notes and undated tasks can't be archived. Archived Solutions appear in Personal. In Tasks, the No date section also starts collapsed and remembers its state. `/notes` is a personal journal. Every note is Personal,
Professional or Global: Personal and Professional notes belong to a local day, and Global notes have no date. Journal and global note bodies support Markdown, including headings, lists, tables and links. The info button
beside the entry label shows syntax examples. Use the Edit / Preview control while writing. **Add section** inserts a
collapsible `##` heading; new sections start expanded. Raw HTML is shown as text, and links are limited to `http`,
`https` and `mailto`.

Checklist items (`- [ ] item`, `- [x] item`) in ideas, tasks, daily notes and global notes show as checkboxes.
Ticking one on the saved card rewrites that item's box in the stored Markdown and saves it like any other edit,
including offline queueing. Ticked items show muted with a strikethrough. The editor's Preview shows them read-only.

The entry's date is the local calendar day it was written on and never changes. Entries are
grouped by week (Monday to Sunday), newest week first, with search over the text and tags and a tag filter. The **New
note** button opens today's entry; older entries open from their card. The Calendar button opens a month view with
marked entry days; click a day (or press Enter on it) to open its entry or start a blank one. Today jumps to the current day. Saving an empty entry asks to confirm, then
deletes it.

Global notes have titles and tags, are not tied to a date, and appear above the daily notes. The global group and
each weekly group can be collapsed independently. Each Global note has a small pill in its header to expand or collapse
its details. The search box and tag filter cover both kinds of notes. A Global note
needs a title or details; without a title, its first line becomes the title.

Daily notes group by week for the current week and the 3 before it; every earlier day goes in one Older group, still split by date. Only the current week starts expanded; other weeks, Older and global notes start collapsed. Modals close from an X in the upper-right corner,
to the right of the maximize button when there is one, and open with an opacity-only fade.
A day can hold any number of daily notes. Each week lists its days newest first, and each day lists its notes in the
order they were written under a date heading with a + button that adds another note for that day. Each note has an
optional title (up to 140 characters); without one, the card shows the note's first line.
Each note collapses independently from its heading. Today's notes start expanded; other days start
collapsed. Collapsing a note hides its details, tags and Edit control while keeping its heading and section visible.
An open note with two or more `##` sections shows a two-icon pill, just left of its section label,
that expands or collapses every section at once; each section still opens and closes on its own. Daily note sections
start collapsed; sections in ideas, tasks, global notes and editor previews start open.

Each `##` section of a daily note has a short bar in its upper right; a note without sections has one bar for the
whole note. Clicking the bar opens Markdown commentary beside the section (below it on a phone), and dragging it sets
the pane width, which is remembered. A quiet pencil or eye icon in the pane's corner switches between editing and
viewing; Escape or Ctrl/Cmd + Enter also returns to viewing, which saves. Emptying commentary deletes it. A bar is
brighter when its section has commentary. Commentary belongs to the section heading, so renaming a heading moves its
commentary to a "Commentary from renamed sections" block under the note, where it can be read or deleted.
Commentary syncs and queues offline separately from the note, using the same merge rule: a stale edit is appended
under a dated separator. It is stored in `journal_comments`, one row per section, with an id derived from the note
id and the section heading.

Notes sync offline the same way ideas do, keyed by note id:

The Notes page shows one kind at a time: Global, Personal or Professional, including calendar markers and tags. It remembers the
last choice and starts on Professional. Global shows its group open and hides the calendar. New note uses the selected kind;
a day's + button and the calendar always start a Personal or Professional note for that day.
One editor edits every note: its section (Personal, Professional or Global), title, details and tags. Switching a dated note to
Global removes its date; switching a Global note to Personal or Professional dates it today. The note keeps its id either way, so
its section commentary follows it. Clicking a calendar day with no notes opens a new note for that day, and a day
that has notes scrolls to it. Saving an existing note with empty details asks once, then deletes it.
Daily notes saved without a category before Personal and Professional were required show as Personal.
Each note has its own version, offline queue and tombstone. Stale edits merge only within that note.
Older clients that send no note id can still edit a day and section that holds only one note. An ambiguous legacy
write is refused with a reload notice, so it cannot modify the wrong note.

- An edit based on the current version replaces the entry.
- An edit based on an old version is appended below the current text under `--- Edit from mm/dd/yyyy HH:mm ---`, and
  the tags are combined. Text the entry already contains is not appended again.
- A delete based on an old version is ignored and the entry is kept. A delete leaves a tombstone, so a later save for
  that day restores the entry with a higher version.
- An entry holds up to 200,000 characters and 64 tags. If a merge would pass that, the change stays queued with a
  notice and nothing is dropped.

Global notes use UUIDs and the same offline mutation receipts. A current-version save replaces the note. A stale save
merges text and tags, preserving title-only edits in the edit separator. Deleting a stale version keeps the note;
deletion leaves a tombstone so a later save restores it without resetting its version.
An editor containing title or body text stays open on Escape, backdrop click and navigation; use Save, or press the X and then Discard to throw the text away. Clicking elsewhere cancels the pending discard.

Idea details support the same Markdown editor, Preview and syntax help as notes.
Saved idea cards render headings, lists, emphasis, links and OneDrive thumbnails.
Hover or focus a card to read its full details and title; Show details keeps it
expanded for touch use. The underlying text stays Markdown when editing or creating a task.
The idea's Show details button is hidden on mouse-based desktops, where hover and
keyboard focus reveal the content.
Idea hover expansion is limited to the title, meta, details and tags area; the pin, archive,
timestamp and footer actions do not expand the card.
Idea and task details expand and collapse over 350 ms, following their measured content
height as text, sections and thumbnails change. Reduced-motion mode skips the animation.
Collapsed previews stop between complete text lines instead of cutting through letters.

## Tasks

`/tasks` has an All / Personal / Professional filter, with All showing tasks from both categories.
The selected filter is remembered on this browser. The editor keeps Personal and Professional
as the task categories. New tasks use the selected category, or Personal from All.
Select Personal or Professional to reorder tasks within that category.
Switching All/Personal/Professional fades the task list out and back in over 250 ms each.
Reduced-motion preferences skip the fade.
Markdown previews use their measured compact height before appearing, so filter changes don't briefly expand them.
Each task has a title, optional details, a fixed local date and a completion checkbox.
Task details use the Markdown editor with Edit / Preview, syntax help and OneDrive
thumbnails. Hover or focus a task row to read all formatted details, or tap Show details
to keep them expanded. Show less restores the compact row.
Task Edit stays at the bottom-right of the card. Show details is available on touch
devices and hidden on mouse-based desktops, where hover or keyboard focus expands details.
Task hover expansion is limited to the title-and-details area, excluding the drag
handle, completion checkbox and Edit button.
Ideas and tasks require 600 ms of continuous hover before expanding. Leaving the
content area before then cancels the expansion. Once expanded, details stay open until you choose **Show less**;
keyboard focus and touch toggles respond immediately.
Multiple tasks can share a day. Days are grouped into Monday-to-Sunday weeks, newest first;
only the current week starts expanded.

The calendar marks task days in the selected section. Clicking a populated day expands its week
and scrolls to it; clicking an empty day opens a new task for that date. New task uses today.
Editing a task can move it between Personal and Professional.

Drag a task's handle to reorder within its day and section, using a mouse or touch.
For keyboard ordering, focus the handle, press Space, use arrow keys, then press Space again.
Escape cancels a drag. Clear search before reordering. Completed tasks stay in place and can be reopened.
Task editors have the same wide desktop layout and draft protection as Notes.

Tasks have their own browser cache and offline outbox. Completion, text edits and ordering are
independent changes; editing text preserves completion. Category moves append to the destination.
Deletes leave tombstones and stale saves cannot restore them. Each mutation has a permanent retry receipt.
If another device moves or deletes a task before a reorder, the server keeps its current list and shows a notice.

## Solutions

An idea can link to one solution from Solution Directory and carries a status: open, in progress or done. Without a
solution, status is automatically N/A and cannot be changed. Selecting a solution changes N/A to Open. The server
reads the directory's `sites.json` from `SOLUTIONS_SOURCE` on every `/api/solutions` request, so a solution added to the
directory appears with no change here. If the directory is down, the server returns the last list it read; the browser
also keeps a copy for offline capture. An idea linked to a solution that later leaves the directory keeps its id.

Every idea has a priority: High, Medium or Low. New ideas start at High, and ideas created before priority existed are
High. Ideas are listed pinned first, then Open, In progress, Done and N/A, then High, Medium and Low, then newest first.
The solution reader's ellipsis menu contains Pin/Unpin, Archive/Restore and the other entry actions.
Archiving a linked solution entry sets its status to Done; restoring it sets the status to Open.
Unlinked entries keep N/A status.
An edit sent by an older client that does not know about priority keeps the idea's stored priority.

The settings button beside the solution filter opens Manage solutions. Unchecking a solution hides it from the filter
and the idea dialog on every device; the server stores the setting in `public.disabled_solutions` and
`/api/solutions` returns it as `disabled`. Ideas already linked to it keep the link and still show its name. Changing
the setting needs a connection.

[docs/agent.md](docs/agent.md) describes how Copilot reads and updates ideas for a solution.

### Create issue

The solution reader's ellipsis menu has Create issue, which files a GitHub issue in the solution's repository, links it to
the entry and opens it in a new tab. It replaces the old Create task action for solution entries.

- **Repository.** `/api/solutions` returns `repository` (`owner/repo` or `null`) for each solution, read from Solution
  Directory's `/deployments.json`. `DEPLOYMENTS_SOURCE` sets that location; without it the server derives it from an
  http(s) `SOLUTIONS_SOURCE`. A file-path `SOLUTIONS_SOURCE` has no repositories. Only plain
  `https://github.com/<owner>/<repo>` addresses count; anything else is `null`. Issue creation reads the directory again
  and fails with 503 if it cannot.
- **Tokens.** One fine-grained token per owner (Issues read/write, Metadata read) in the app's secret file:
  `GITHUB_TOKEN_PURDUEPETE` and `GITHUB_TOKEN_HEADLONGLABS`. The owner-to-variable map is fixed in code. Tokens are never
  logged or returned. The server calls only `https://api.github.com`.
- **Issue.** The title and Markdown details are the entry's at the moment of the request. The issue gets the `factory`
  label (created when missing) and a hidden `<!-- the-workbench:idea:<id>:claim:<claim> -->` marker.
- **Images.** GitHub can't load images behind Cloudflare Access, so each uploaded image in the details becomes a link,
  `[Image: <alt>](<PUBLIC_ORIGIN>/api/images/<id>)`, that opens after the Access sign-in. Other links to uploaded
  images become absolute. `PUBLIC_ORIGIN` (`https://the-workbench.headlonglabs.com` in the manifest) must be a bare
  http(s) origin; without it the details are sent unchanged.
- **One issue per entry.** The link lives in `public.idea_github_issues` (migration `010`, schema version 9), separate
  from the entry, so editing, moving or deleting the entry never changes it. A claim row is written before GitHub is
  called, so two requests cannot both create an issue. The action is disabled with a reason when the entry has no
  solution or repository, has unsynced changes, is not on the server yet, or the device is offline.
- **Unconfirmed results.** A timeout or GitHub error after the request was sent leaves the entry in `creating`, and the
  menu shows Check issue status. A check links the issue only when it finds the hidden marker. After 10 minutes without
  a match the state becomes `uncertain`: the menu lists the repository's issues, any issues with the same title by the
  token's user as candidates, a Link issue # field and Clear issue state. Nothing is retried automatically, and a
  linked issue cannot be cleared or replaced.
- **Endpoints.** `POST /api/ideas/:id/github-issue` (`baseVersion`, `repository`), `/github-issue/status` (empty body;
  checks an existing claim and never creates), `/github-issue/link` (`claimId`, `number`) and `/github-issue/clear`
  (`claimId`). A request with an outdated `baseVersion` or repository gets 409.

## Hosting

`deploy/application.json` describes the hosted release: app id `the-workbench`, port 8802, database `the_workbench`, readiness at `/api/health` and
the stop file in `SOLUTIONDEPLOY_STOP_FILE`. The schema is in `deploy/postgresql`. Provisioning follows "Add a new
solution" in `solution-deploy\docs\Deployment.md`.

`002_journal.sql` adds journal and global-note tables and moves the schema to version 2.
`003_tasks.sql` adds tasks and task receipts, then moves it to version 3.
`005_note_categories.sql` adds nullable Personal/Professional categories to daily entries only
and moves the schema to version 4 without assigning categories to existing notes.
`006_daily_note_sections.sql` preserves those entries and receipts, uses date plus section as the journal key,
and moves the schema to version 5. PostgreSQL stores the Unclassified key as `unclassified`; the API returns `null`.
`007_idea_priority.sql` adds idea priority, sets every existing idea to High and moves the schema to version 6.
`008_multiple_daily_notes.sql` gives every daily note a UUID key and an empty title, keeps date plus section as an
index, links each receipt to its note and moves the schema to version 7.
`009_note_comments.sql` adds daily-note comments and their receipts, grants the runtime role access to both tables
and moves the schema to version 8.
`010_idea_github_issues.sql` adds `idea_github_issues` for Create issue, grants the runtime role access and moves the
schema to version 9. Existing tables are unchanged.
`011_undated_tasks.sql` permits undated tasks and adds date-move receipt fields, moving the schema to version 10.
`012_note_order.sql` adds same-day note ordering and mutation receipts, moving the schema to version 11.
`013_companies.sql` adds the shared company list, space defaults and assignment receipts, and moves the schema to
version 12. It assigns Microsoft to existing Professional tasks and notes, and Headlong Labs to Personal tasks and
notes and Unclassified daily notes. Global notes and solution entries are unchanged.
`014_item_archives.sql` adds archived daily note and task markers and archive receipts, and moves the schema to
version 13. It only adds tables, so the schema-12 release keeps running while it applies. Run it through
`Manage-Postgres.ps1 ApplySql -Transactional`, which wraps the file in one transaction.
Apply pending migrations through
the reviewed database-change procedure in `Deployment.md` (stop the app, apply them in order as the migrator,
re-run the `Manage-Postgres.ps1` grant plan, then release). The server reports not ready until all tables
exist at schema version 13, including daily note ids and titles, ordering and receipt tables, comments, idea priority,
issue links and archive markers.

An application rollback to a version requiring schema 11 needs a separately reviewed database compatibility
procedure. Preserve the company tables and columns, stop writes and take a backup before changing schema metadata.
The older app cannot display company data. A task split by older server code receives the current category default
rather than its source task's company; the mutation receipt does not identify that source. Do not resume writes on
the older release without a reviewed way to preserve or reconcile assignments. Until then, keep maintenance in
place and forward-fix using schema-12-compatible code.

`TEST_DATABASE_URL` runs `tests/journal-postgres.test.ts` against a fresh disposable local PostgreSQL instance. It
creates tables and the cluster-wide `sd_the_workbench_runtime` role, so it requires loopback port 55450, database
`the_workbench_test`, user `workbench_test`, an empty `public` schema, and no URL or inherited `PG` overrides.
Start a new container for each run. Independently review the target and DDL before running. Verify Docker's
local context, the free port, the exact container ID, loopback-only binding, and fresh anonymous storage. Confirm
that the host endpoint reports the same PostgreSQL system identifier as the verified container:

```powershell
$imageId = docker image inspect postgres:17-alpine --format '{{.Id}}'
if ($LASTEXITCODE -ne 0 -or $imageId -cnotmatch '^sha256:[a-f0-9]{64}$') { throw 'Local image is unavailable.' }
$containerId = docker run -d --rm --pull never --name the-workbench-pgtest -e POSTGRES_USER=workbench_test -e POSTGRES_PASSWORD=localtest -e POSTGRES_DB=the_workbench_test -p 127.0.0.1:55450:5432 $imageId
if ($LASTEXITCODE -ne 0 -or $containerId -cnotmatch '^[a-f0-9]{64}$') { throw 'Inspect the fixture before cleanup or retry.' }
try {
    # Verify the container ID, image, port binding, and storage before continuing.
    docker exec $containerId pg_isready -h 127.0.0.1 -p 5432 -U workbench_test -d the_workbench_test
    if ($LASTEXITCODE -ne 0) { throw 'Final PostgreSQL server is not ready.' }
    $env:TEST_DATABASE_URL = 'postgres://workbench_test:localtest@127.0.0.1:55450/the_workbench_test'
    $env:TEST_POSTGRES_SYSTEM_IDENTIFIER = docker exec $containerId psql -U workbench_test -d the_workbench_test -Atc 'SELECT system_identifier FROM pg_control_system()'
    $endpointId = node -e "const {Client}=require('pg'); (async()=>{const c=new Client({connectionString:process.env.TEST_DATABASE_URL});try{await c.connect();console.log((await c.query('SELECT system_identifier FROM pg_control_system()')).rows[0].system_identifier)}finally{await c.end()}})().catch(()=>process.exitCode=1)"
    if ($LASTEXITCODE -ne 0 -or $endpointId -ne $env:TEST_POSTGRES_SYSTEM_IDENTIFIER) { throw 'Fixture endpoint identity differs.' }
    npx vitest run tests/journal-postgres.test.ts
} finally {
    Remove-Item Env:\TEST_DATABASE_URL, Env:\TEST_POSTGRES_SYSTEM_IDENTIFIER -ErrorAction SilentlyContinue
    docker stop $containerId
}
```
