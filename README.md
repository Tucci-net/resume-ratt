# Resume Ratt

Resume Ratt provides an editable career profile and a resume editor with a
live preview and browser-based printing.

## DOGFOOD QUICKSTART

1. Install Node.js and pnpm; this setup was verified with Node.js 26.13.1 and
   pnpm 11.13.1. From the repository root, run `pnpm install` if dependencies
   are not already installed.
2. Keep your real profile, search preferences, job sources and local stores
   outside this public repository (see
   [Privacy and private workspace](./docs/privacy-and-workspace.md)). Point
   the app at them once in `.env.local`, which Git ignores:

   ```dotenv
   CAREER_PROFILE_ID=profile-name
   CAREER_PROFILE_DIRECTORY=C:/Users/<user>/resume-ratt-private/workspace/profiles
   JOB_DISCOVERY_SOURCES_FILE=C:/Users/<user>/resume-ratt-private/workspace/profiles/profile-name-job-sources.yaml
   JOB_DISCOVERY_DIRECTORY=C:/Users/<user>/resume-ratt-private/workspace/data
   ```

   Then, from the repository root, run `pnpm dev`. Without this configuration
   the app uses the synthetic `profiles/profile-example.md` in development.
   Run `pnpm privacy:install-hook` once per clone to enable the pre-commit
   privacy check.
3. Open [Job Discovery](http://localhost:3000/job-discovery). If port 3000 is
   occupied, use the local URL printed in the terminal. Click **Refresh Jobs**
   to contact the enabled board; the inbox may initially be empty.
4. Open **Applied** in the inbox to see application history. Use **Record
   application attempt** on a sighting to record an attempt; this does not
   submit an application.
5. To stop the app, press **Ctrl+C** in the terminal running it.

**Known limitations:**
- Submitted jobs are not automatically suppressed because reliable
  reappearance coverage is not yet available.
- The global workspace backup excludes application history. With the selected
  profile's server running, open `/api/applications` on its local URL and save
  the JSON separately. Browser-local résumé snapshots need their own workspace
  backup.
- Profile IDs partition local data; they are not authentication or security.
  The job store remains shared.
- Discovery supports configured public Greenhouse and Lever boards and
  USAJOBS; Ashby is not implemented. Verification and application recording
  are manual.
- URL import supports single Greenhouse-hosted postings only and is a
  point-in-time observation; imported jobs are not refreshed.
- Full lint has the pre-existing `no-explicit-any` failure in
  `tests/job-discovery.test.ts`; targeted lint passes.

## Project status

**Current development milestone:** Phase 2C Charlie — URL ingestion and source
provenance (Greenhouse URL import implemented locally; awaiting review and
commit).

Phase 1D-4 selected-job tailoring is committed and has documented prior
validation; final acceptance remains pending.

## Roadmap

<details>
<summary>Phase 0 — Foundation (completed milestones; 0B-1 history unresolved)</summary>

- [x] **0A Alpha** — Resume editor proof of concept
  - Related history: the initial release; its commit message does not
    identify it as 0A.
- [x] **0B Bravo** — Career Library and canonical records
  - Related history: the Markdown database overhaul; its commit message does
    not identify it as 0B.
  - **0B-1** — Historical subphase retained in the hierarchy. Its title,
    scope, completion status, and commit mapping are unresolved in the
    available history.
- [x] **0C Charlie** — Import workflow, reconciliation, architecture cleanup
  - The exact phase-to-commit mapping is unresolved.
- [x] **0D Delta** — Lifecycle hardening, submitted snapshots, E2E validation
  - Commit explicitly labeled Phase 0D.
- [x] **0E Echo** — Full Resume Lifecycle implementation, Clean PDF Rendering
  - Commit explicitly labeled 0E Echo.

**Historical ambiguity:** the commit titled “Phase 0.2 beta” describes
data-architecture and import work.
The available history does not establish whether it maps to 0B-1 or 0C, so
it is not assigned to either milestone.

</details>

<details>
<summary>Phase 1 — Evidence & Portability (original milestones complete; 1D-4 follow-up awaiting acceptance)</summary>

- [x] **1A Alpha** — Evidence records, provenance, verification states
  - Three commits labeled 1A.
- [x] **1B Bravo** — Approved wording variants and artifact references
  - Three commits labeled 1B.
- [x] **1C Charlie** — Export contracts and local workspace backup
  - A related, non-phase-labeled commit adds local workspace backup export
    contracts.
  - Eight commits are explicitly labeled 1C or 1C-2 through 1C-8.
  - The commit titled “IC-9 Dogfood Testing and revalidating” has an
    unresolved mapping to 1C-9.
- [x] **1D Delta** — Round-trip and evidence/export hardening
  - A foundation commit, plus a related commit that adds validated merge-only
    workspace restore.
  - [x] **1D-1** — Commit titled “Dogfood test inst”; the recorded title is
    incomplete.
  - [x] **1D-2** — Commit titled “Established auth and security strut/ plans”.
  - [x] **1D-3** — Responsive baseline and accessibility hardening, with
    regression coverage.
  - [x] **1D-4 additive follow-up** — Selected-job tailoring; committed, with
    prior validation documented and final acceptance pending.

Commit references are described by milestone and commit title rather than
hash, because hashes are not stable across history maintenance. Use
`git log --oneline --grep "<title>"` to locate them.

See [Phase 1 acceptance criteria](./docs/phase-1-roadmap.md) for the current
contracts, scope, and milestone validation requirements. The original Phase 1
acceptance criteria remain unchanged; 1D-4 is an additive follow-up.

</details>

### Phase 2 — Job Ingestion
- [x] **2A Alpha** — Pasted job descriptions
- [x] **2B Bravo** — Structured requirement extraction
- [x] **2C Charlie** — URL ingestion and source provenance
- [x] **2D Delta** — Freshness, normalization, and ingestion hardening
  (implemented, pending review; see [refresh safeguards](./docs/job-discovery-inbox.md#refresh-safeguards))

### Phase 3 — Matching
- [x] **3A Alpha** — Requirement-to-evidence matching
  (implemented, pending review; see [job requirements](./docs/job-discovery-inbox.md#job-requirements))
- [ ] **3B Bravo** — Direct, transferable, partial, and gap classification
- [ ] **3C Charlie** — Explainable career/job fit scoring
- [ ] **3D Delta** — Matching validation and human override

### Phase 4 — Search / Auto-Scrub
- [ ] **4A Alpha** — Provider adapter interface
- [ ] **4B Bravo** — Initial approved job sources
- [ ] **4C Charlie** — Query planner, deduplication, and search orchestration
- [ ] **4D Delta** — Freshness verification and search hardening

### Phase 5 — Application Workflow
- [ ] **5A Alpha** — Job-specific resume generation
- [ ] **5B Bravo** — Application packages and supporting materials
- [ ] **5C Charlie** — Application tracking and follow-up state
- [ ] **5D Delta** — Submission history and workflow hardening

### Later
- Multi-user persistence and authentication
- Self-hosting / enterprise deployment
- Analytics based on application outcomes
- 
## Current behavior

- Resume drafts, Career Library data, and submitted snapshots are stored in
  browser-local storage. Their authority boundaries are intentional:
  - **Career Library — Canonical Career Evidence:** factual claims linked to
    separate, stable-ID Evidence Records, with versioned canonical revisions
    and wording variants with explicit approval history. Stable-ID Artifact
    References can link claims and evidence. Legacy source text is retained
    and marked legacy-derived; missing relationships remain visible.
  - **Working Draft — Application Presentation:** a mutable, materialized
    presentation snapshot with selected evidence/artifact IDs, wording, layout,
    and source revisions. Changed linked wording is marked ambiguous until the
    user explicitly confirms it. Its duplicated content is intentional for
    versioning, application reproducibility, and auditability; draft edits
    never silently change canonical evidence.
  - **Submitted Snapshot — Immutable History:** submission content and the
    exact Career Library IDs, evidence and artifact IDs, selected variants,
    canonical revisions, and evidence text used at submission. Later draft or
    Career Library edits do not rewrite a snapshot. Newly created snapshots
    record evidence provenance; older snapshots remain unchanged. Hidden
    sections are retained in the snapshot's draft content but excluded from
    its submitted evidence list and exports.
- Canonical revisions changing flag linked working drafts as stale without
  rewriting their presentation. Draft wording can be kept draft-only or
  explicitly proposed as a Career Library wording variant.
- Removed linked summary passages and skills can be added back to a Working
  Draft without changing previously submitted snapshots.
- Career Library JSON/Markdown imports reconcile by ID and revision, rejecting
  stale edits rather than overwriting newer changes.
- **Import Resume** accepts pasted plain text, Markdown, and JSON. Recognized
  sections are shown in a review step where items can be edited, selected, or
  rejected before approval saves them to the Career Library. A native Local
  Workspace Backup is routed to its structured, merge-only restore preview
  instead of being interpreted as résumé text.
- Restricted JSON résumé evidence is unchecked by default in that review step
  and is saved only when explicitly selected.
- Working Drafts save in Resume Ratt's local draft store with a persisted
  revision number. Save is separate from downloading an export.
- **Export Resume** downloads only the selected draft presentation in Markdown,
  plain text, JSON, or PDF. The Markdown is human-readable, preserves visible
  section ordering and links, and intentionally omits Career Library IDs,
  evidence references, and revision metadata.
- Resume JSON is presentation-only; the résumé JSON importer does not accept
  Resume Ratt's own presentation JSON export. Use a Local Workspace Backup for
  structured workspace restoration or Markdown for reviewed text import.
- Markdown Resume exports can be loaded by **Import Resume**, reviewed, and
  approved back into the Career Library and Working Draft. Conventional section
  headings, contact details, and structured entry fields are reconstructed.
- The résumé JSON importer accepts supported generic résumé fields, but does
  not currently re-import Resume Ratt's own JSON export; use Markdown for that
  round trip.
- **Export Career Data** is separate from Resume export and downloads the
  canonical Career Library, Evidence Records, Artifact References, and their
  relationships as an importable Markdown vault or versioned JSON
  interchange file. It does not include drafts or submitted snapshots.
- **Local Workspace Backup** downloads a versioned JSON archive of browser-owned
  Career Library data, Working Drafts, and Submitted Snapshots. It is
  separate from presentation and Career Library interchange exports. Import
  validates the archive and previews a merge-only restore: missing IDs are
  added, existing records and snapshots are kept on conflicts, and write
  failures are rolled back where possible. Career Profile, Search Preferences,
  Job Discovery data, credentials, and session-only uploaded font files are
  excluded. Browser-local storage remains same-browser and cross-tab writes
  are not transactional. Unsupported archive fields and duplicate résumé-entry
  IDs are rejected; an unavailable uploaded font falls back to Inter with a
  warning. Existing conflicting IDs are retained rather than overwritten.
- PDF files are generated directly from resume presentation data with
  selectable text, Letter page dimensions, fixed margins, no app chrome, and
  fixed PDF metadata dates. PDF export does not use browser printing.
- **Print · Clean Print View** remains separate and uses the print stylesheet
  to show only resume content. Browser-generated print headers and footers may
  still depend on the user's print settings.
- The Career Profile dashboard loads a validated Markdown/YAML profile by its
  stable profile ID. Without `CAREER_PROFILE_ID`, local development selects
  the synthetic example profile from `profiles/profile-example.md`.
- Playwright uses a generated temporary directory and the synthetic fixture in
  `e2e/fixtures`; it never writes to the development seed profile.
- Profile changes are staged, validated, and require explicit approval before
  the Markdown source is updated. This file-backed write path is development
  only; production edits require a durable repository implementation.
- Search Strategy expands CareerProfile inputs with a versioned taxonomy.
  Generated terms remain proposed until explicitly approved; approved and seed
  terms appear in a deterministic, provider-neutral query plan.
- Provider recommendations use only the configured catalog metadata.
  The local Job Discovery inbox separately supports configured Greenhouse and
  Lever public boards. It does not crawl the web or submit applications.
- Typography settings include a curated Google Fonts list and browser-local
  TrueType font uploads. Only the selected Google Font is requested; uploaded
  font files are not sent to the server.
- The dashboard is open for guest use. GitHub sign-in is available when its
  environment variables are configured.

## Stack

- Next.js App Router with React and TypeScript
- Tailwind CSS
- Auth.js with Prisma/PostgreSQL scaffolding
- Zod profile validation and YAML front matter parsing
- `@react-pdf/renderer` for direct, selectable-text resume PDF exports
- Vitest

## Getting started

Requirements: Node.js 20 or newer and pnpm 11 or newer.

```bash
pnpm install
pnpm dev
```

Open [http://localhost:3000](http://localhost:3000).

Prisma Client is generated during install. To generate it manually:

```bash
pnpm exec prisma generate
```

GitHub authentication and database-backed features require their GitHub,
Auth.js, and database environment configuration. The resume editor itself can
be used without signing in or configuring a database.

## Career profiles

Set `CAREER_PROFILE_ID` to select a profile in the `profiles` directory.
Without that setting, only local development defaults to the synthetic
`profile-example`; production shows a no-profile state instead of applying a
development profile to all users. `CAREER_PROFILE_DIRECTORY` points the local
Markdown repository at a different directory, such as your private workspace
or an isolated test directory. Only `profile-example*` files are published in
`profiles/`; real profiles are ignored by Git and blocked by the privacy check.

All profile loads, updates, validation, and exports take a `profileId`.
Profile updates use a content revision to reject stale writes. The dashboard
does not parse YAML, and generated role families or search terms are not
hardcoded in the UI. Profile files should be backed up and reviewed like other
source data. Vercel's serverless filesystem is not a durable profile store, so
the current Markdown update endpoint intentionally refuses production writes.
Profile and search-strategy reads are also local-development only: hosted
builds return 501 for `/api/career-profiles/*` and `/api/search-strategies/*`
so a deployed copy can never serve profile files. Profile IDs are not access
control.
Compensation currency is optional; when provided, enter a three-letter code
such as USD. Partial or malformed codes are flagged and cannot be saved.
Codes unrecognized by the browser are flagged for review; the existing profile
schema accepts any three uppercase letters.

## Search Intelligence

Resume Ratt separates career identity, search preferences, taxonomy knowledge,
and operational search state.

```text
CareerProfile + SearchPreferences + RoleTaxonomy
                    ↓
               SearchProfile
                    ↓
                QueryPlanner
                    ↓
              ProviderRegistry
                    ↓
          future source adapters
```
These inputs have distinct responsibilities:

- **Identity:** `profiles/{profileId}.md` stores career background, target
  identity, seed titles, location, and skills. Search generation does not
  rewrite this source.
- **Evidence:** user-authored seed titles, skills, and responsibilities are
  marked as user-originated terms. Taxonomy matches and suggestions carry
  source references, triggering inputs, rationale, confidence, and optional
  drift warnings.
- **Search preferences:** `profiles/{profileId}/search-preferences.md` stores
  decisions and search-specific rules independently from career identity.
  It contains approved, rejected, and deferred terms; role-family decisions;
  custom and negative terms; location, compensation, work authorization,
  seniority, work-arrangement, source, and query-planning preferences. The
  versioned YAML front matter is Markdown and can be reviewed or backed up with
  the rest of the profile vault. Its top-level fields are `schemaVersion`,
  `profileId`, `version`, `terms`, `roleFamilyDecisions`,
  `desiredResponsibilities`, `negativeKeywords`, `preferredIndustries`,
  `excludedIndustries`, `seniorityPreferences`, `locationRules`,
  `compensationRules`, `workArrangement`, `workAuthorization`,
  `sourcePreferences`, and `queryPlanning`.
- **Search terms:** each term records an ID, value, type, status, source,
  source reference, triggering inputs, rationale, confidence, related role
  families, creation/update timestamps, and an optional drift warning. Status
  is `seed`, `proposed`, `approved`, `rejected`, or `deferred`; source is
  `user`, `taxonomy`, `rule`, or `ai`. Generated terms require explicit
  approval before they can enter a plan.
- **Taxonomy knowledge:** the small, versioned English starter taxonomy is data
  under `data/taxonomy/en-US/`. Separate YAML documents describe role families,
  titles, skills, responsibilities, aliases, and industries. Role families
  express related families with a relationship and strength; titles link to
  families, responsibilities, and skills; skills and industries also declare
  their relationships. References are validated when the taxonomy is loaded;
  additional locales can be added in separate directories.
- **Operational search data:** a rebuilt `SearchProfile` is derived from the
  career profile, preferences, and taxonomy. `SearchPlan` contains focused
  queries made only from seed and approved terms. Rejected, deferred, and
  proposed terms are never active. The provider catalog lives in
  `data/providers/catalog.yaml`; each provider declares its type, countries,
  role families, industries, capabilities, auth requirements, automation
  policy, enabled state, and catalog status. Capabilities are advertised only
  when explicitly configured.

When no search-preferences sidecar exists, legacy search preferences, terms,
and source selections embedded in older CareerProfile files are imported in
memory for compatibility. The CareerProfile file is not changed. The first
explicit save creates the separate sidecar. Markdown writes remain development
only until a durable production repository is configured.

The initial catalog contains a conservative manual source entry. Provider
recommendations explain their rationale and can report available, recommended,
disabled, unsupported, or requires-configuration states. They do not contact
providers. The planned query preview is not evidence that a search has run and
does not display job counts.

## Job Discovery (local development)

Use **Paste a job description** to enter a title, optional employer and
location, and the original text. Review it before saving. Pasted jobs receive
a stable local ID, retain the text as entered, and can be opened in the resume
editor for tailoring and recorded in application history. No provider,
employer, or requisition is inferred; posting freshness remains unknown. An
optional posting URL may be entered; it is stored as unverified, is never
fetched, and is not used for identity or grouping. Descriptions are limited to
200,000 characters. Like provider sightings, they are stored in the local job
store below. Earlier versions that do not understand pasted or imported jobs
cannot read a job store containing them; keep a backup before downgrading.

Use **Import a Greenhouse posting URL** for a single posting on
`boards.greenhouse.io` or `job-boards.greenhouse.io`. Resume Ratt fetches only
from Greenhouse's public job board API (`boards-api.greenhouse.io`, with
published pay ranges requested); other hosts and arbitrary web pages are
rejected, and redirects are not followed. Retrieval creates a server-held
preview that expires after 10 minutes and writes nothing. Review the retrieved
evidence, edit the title, employer, location, or description if needed, and
save explicitly. The saved job (`url:<uuid>`) keeps the submitted URL,
retrieval URL, reported posting URL, retrieval time, the retrieved values
unchanged, the raw response (up to 256 KiB), and whether each saved field was
retrieved, edited, or entered by you. Published pay ranges are shown as
reported and are not converted to compensation; Greenhouse requisition IDs are
shown but not used as identity. Importing the same board and posting again
opens the existing record instead. Provider sightings with the same Greenhouse
posting or URL are shown as possible overlaps but are never merged or grouped.
Imported jobs are point-in-time observations: they are not refreshed or
closed by source refreshes. Tailoring and application history use the exact
imported job ID; application records keep the application-time description and
import provenance. If retrieval fails, paste the description instead.

Use **Import research handoff** to paste research produced by Copilot or any
other assistant. The versioned `resume-ratt.research-handoff` JSON format
(see [docs/research-handoff.md](docs/research-handoff.md)) may contain one or
more opportunities; other text is kept for manual review. The preview matches
each opportunity against existing jobs, earlier handoffs, and application
history, flags possible duplicates without merging them, and saves nothing
until you choose **Save reviewed research**. New opportunities become pasted
jobs with an unverified URL; research attached to an existing job never
changes that job. The original text is stored separately in
`research-handoffs.json` and is always labeled assistant-generated and
unverified. Importing research never creates or submits an application.

The **Today** tab gathers opportunities awaiting review, saved opportunities
not yet applied to, started applications, due follow-ups (planned application
follow-ups or research follow-up dates), and submitted applications awaiting
an employer response.

The provider catalog describes provider types; `data/job-sources.yaml` is the
separate list of employer boards to monitor. It starts empty. For example, to
opt in to a Greenhouse board, add a source:

```yaml
schemaVersion: 1
sources:
  - id: stripe-greenhouse
    companyName: Stripe
    employerId: stripe
    requisitionNamespace: stripe-greenhouse
    providerId: greenhouse
    boardId: stripe
    careersUrl: https://stripe.com/jobs
    enabled: true
    priority: normal
    tags: []
```

Use the public board token as `boardId`; Lever boards use `providerId: lever`.
Ashby can be configured but is not implemented and reports a failed refresh.
Only explicitly enabled boards are contacted when **Refresh Jobs** is clicked.
Requests go to the providers' public APIs, not to the configured careers URL;
no profile or resume data is sent. Configure only boards you intend to watch.

The discovery inbox stores jobs and refresh state in
`.resume-ratt-data/jobs.json` (ignored by Git). Set `JOB_DISCOVERY_DIRECTORY`
to change the local storage directory, and `JOB_DISCOVERY_SOURCES_FILE` to
select a different YAML source list. Treat the job store as user data and back
it up if needed. The storage and endpoints are local-development-only; they
are not a multi-user or durable Vercel solution. Source IDs must remain tied
to the same board and assigned identity scope: use a new ID when changing
providers, board tokens, employer IDs, or requisition namespaces. Assign the
same stable `employerId` to sources belonging to the same employer. Assign the
same `requisitionNamespace` only when their IDs come from the same issuer and
mean the same thing. Both use lowercase letters, digits, and hyphens. These
optional values are user configuration, not identities inferred from names.

Successful complete refreshes update `lastSeenAt` and mark missing postings
as possibly closed. Failed, malformed, incomplete, or partially paginated
responses never close jobs. Reappearing jobs regain their previous status.
Refresh status and errors are shown per source, and users may save or dismiss
jobs. Explicit exclusions are retained and displayed as suppressed rather
than deleted.

### Application history

Set `CAREER_PROFILE_ID` explicitly to use application history; the development
seed-profile fallback is not used for it. Each application is one manually
recorded attempt with a stable ID and an immutable snapshot of the selected
source sighting, including available employer, title, location, provider,
board, posting, requisition, URLs and observation dates. It is not attached to
the read-time opportunity ID. Multiple attempts may be recorded. Nothing is
submitted to an employer.

The append-only event history records started, submitted, explicit status,
correction and retraction events. Occurrence time is optional and is never
inferred from recording time. Corrections and retractions reference prior
events; the visible status is derived from effective events. A started
application is not assumed submitted. The Applied tab remains available when
a posting disappears and supports recording status, corrections and
retractions.

Read-time matching compares source/board/posting identity and, where available,
scoped requisitions and recognized detail URLs. ATS provider changes, changed or conflicting
evidence and ambiguous groupings require review; employer and title alone do
not prove an application. Different scoped requisitions at the same employer
remain eligible. Successful refreshes preserve observed disappearance and
reappearance transitions; failures record coverage gaps and do not mark a
posting missing. A positive reappearance after submission is labeled possible
repost. Incomplete history or unknown submission time remains visible for
review. Although the review contract supports suppressing a proven exact
submission with complete coverage and an inbox override, current source
configuration can be changed outside the app and does not establish continuous
monitoring. Consequently exact submissions without positive reappearance
evidence have unknown coverage and are **not automatically suppressed**.
Application history does not change fit assessment or blacklist employers.

Recording a submission requires explicitly confirming that it was actually
submitted; entering a past occurrence time requires a second confirmation of
that time. The API rejects unconfirmed submissions. Follow-ups can be planned
with a due date and marked done; they are separate events and do not change the
application status.

When recording an attempt, explicitly choose an existing browser-local résumé
snapshot if desired. Only its ID, label and storage scope are linked; résumé
content is not copied. The free-text target on a résumé snapshot does not link
it automatically. A snapshot unavailable in the current browser is displayed
as unresolved, not as evidence that no résumé was used.

New attempts may also capture immutable application-time classifications
(role family, career lane, tier, seniority, descriptive taxonomy tags, referral,
and application channel) and the existing multidimensional assessment with
its search-profile and taxonomy versions. Classifications are manually selected;
blank fields remain unknown. Role family is one canonical family per application;
tags are a separate overlapping dimension. Unknown referral and channel values
remain explicit. This does not add numeric fit scores,
qualification-gap inference, or application-history analytics. Older records
without this optional context remain unclassified; they are not backfilled.

Applications are stored separately as versioned JSON in
`.resume-ratt-data/applications/<profileId>.json`, or under
`JOB_DISCOVERY_DIRECTORY` when configured. `GET /api/applications` returns
the selected profile's versioned JSON for manual export in local development.
Back up this data separately: the browser's global workspace backup does not
include Job Discovery or application history. Browser-local résumé snapshots
must also be backed up separately through that workspace backup. The profile ID
is a local partition key, **not an authenticated user or security principal**.
The job store remains shared and writes are serialized only within one running
process; there is no multi-user authorization, interprocess locking, or
enterprise-ready isolation.

The inbox groups source sightings into opportunities at read time; it does not
merge or delete the underlying records. Sightings group only when their stable
employer IDs agree and they share either an explicit, case-sensitive requisition
with the same issuer namespace or the exact same job-detail URL. URL
matching uses source or application URLs whose final path has a numeric-bearing
identifier immediately after `job`, `jobs`, `position`, `positions`, `opening`,
or `openings`. Lever hosted job URLs with UUIDs are recognized as well. Query
strings and fragments are not discarded. Titles must agree ignoring case and
whitespace; if both locations are present they
must agree too. Conflicting requisitions, duplicate records from one source,
or an ambiguous chain of identifiers remain separate and are flagged for
review. Title, location, or a generic careers URL alone never groups jobs.

Each grouped opportunity displays its individual source IDs, URLs, dates,
freshness, verification history, status, and Pull. Decisions remain per sighting,
so an opportunity with different statuses can appear in more than one tab.
The most cautious sighting determines the freshness tier; the best-ranked sighting
breaks ties within that tier. Grouping is recalculated
on each request and is not a permanent opportunity ID or a manual merge.
Greenhouse extracts its explicit `requisition_id` (not its posting ID), retaining
the raw value, source URL, field, observation time, employer and issuer when
both scope values are configured. Lever does not infer a requisition from a
posting ID. Unscoped legacy IDs remain visible but do not independently group
jobs; possible matches are flagged for review. Existing version-1 JSON remains
readable. Raw URLs and prior URLs changed by refresh remain available; there is
no generic query-parameter stripping. No LinkedIn or Indeed adapters are included.

Matching is a deliberately simple, explainable classification—not a validated
fit score. It uses active titles, approved role-family labels, skills,
responsibilities, and location preferences from the existing SearchProfile.
It suppresses explicit rejected titles, negative keywords, excluded locations
or industries, unambiguous title seniority conflicts, and structured annual
compensation below the configured minimum. Missing or ambiguous fields are
not treated as proof of a mismatch. Industry and compensation exclusions
apply only when a source supplies compatible structured values; preferences
alone are not hard geography restrictions.

Pull is your own optional 0–5 rating of how much you believe in the organization,
product, craft, or outcome, with an optional reason. Unrated is not the same as
0. Only you assign it; provider refreshes never assign or overwrite it. Review
the posting and company evidence yourself, including commercial products and
brands as well as public-benefit work. Edit or clear the rating in the inbox.

The inbox shows technical, seniority, location, compensation, employment type,
manual verification, and Pull separately; there is no overall fit score.
The posting-evidence section reports the last configured-board sighting and
the latest manual observation separately. A board sighting or manual open check
becomes stale after eight days; stale does not mean closed. Future timestamps
require review. A failed refresh never updates the sighting or marks jobs
missing. A job absent from a complete refresh remains possibly closed even if
an earlier manual check found it open. Manual verification can be recorded
for saved or possibly closed jobs; it does not change board status. A later
complete refresh that includes the job restores its previous status.

You can optionally attest that a checked URL is an employer-authoritative source
for the same opening, and explicitly confirm an open report. Only then is a
current open observation labeled “Employer source verified — user attested”;
this is not independently authenticated. An explicit closed report can be
recorded in the same way, but a missing or inaccessible page never proves
closure. Employer observations become stale after eight days; conflicting fresh
reports are flagged. Corrections and retractions append events referencing the
original, preserving history without changing the source sighting or Pull.
Legacy manual observations retain unknown authority. Verification is per
sighting; conflicting evidence across sightings still requires human review.

Review ordering first groups current manual open checks, recent board sightings,
items needing a recheck, and finally missing or manually reported closed jobs.
Within each group it puts recognizable nonlocal locations last when relocation
is disabled, then higher
Pull ahead of lower Pull (unrated between 2 and 3), then preferred and nearby
locations, and finally technical fit. A strong technical match with Pull 0 is
therefore below rated higher-Pull jobs in the same freshness and location group.
These are review priorities, not proof that a job is application-ready: the
system does not automatically verify the employer or application path, and a
manual check records the user's observation of the URL they provide.
Explicit exclusions still appear in the Dismissed view. Preferred locations
and a commuting area are recognized; other locations, multiple locations, and
remote eligibility may need manual review. The commuting area comes from
`locationRules.nearbyLocations` in search preferences (a list of `city`,
`region` and optional `countryCode`); when it is not set, a built-in metro
table supplies defaults for a recognized preferred city (currently Portland,
OR, including Vancouver/Camas/Washougal, WA). A job that requires relocation
away from the preferred area is not a fit for a no-relocation preference; a
nonlocal posting is not automatically proof of that requirement.
Location detection is deliberately limited and does not calculate commute times.
Employment type is shown when supplied by the source, otherwise unknown.

The inbox also offers an independent read-time assessment beside the legacy
fit result. It does not change ordering, status, Pull, or stored assessments.
Its compensation constraint compares only explicitly full-time annual ranges
against a user annual floor when currency and an explicitly supplied `basis`
(`base` or `total`) agree. A range entirely below the floor is violated; a
range starting at or above it is satisfied. Missing basis, employment context,
incompatible or hourly intervals, and ranges spanning the floor remain unknown.
Contradictory comparable ranges are shown as conflicting. The optional basis
can be supplied in profile or search-preference compensation rules and in
structured job compensation; current adapters do not supply a basis, so their
compensation is unknown to this assessment unless explicit evidence is added.
There is no hourly conversion. Title, role-family, skill, seniority and legacy
location signals are not proof of qualifications. Trajectory, employer affinity
and lifestyle/access are not assessed yet. Pull remains separate.

## Validation

```bash
pnpm lint
pnpm typecheck
pnpm test
pnpm test:e2e
pnpm build
```

By default Playwright builds and starts the production app with an isolated
synthetic profile and job store. Development-only profile edits, search
preferences, and Job Discovery tests are skipped in that run. To include those
tests on Windows PowerShell, run:

```powershell
$env:RESUME_RATT_E2E_DEVELOPMENT = "true"
pnpm test:e2e
Remove-Item Env:\RESUME_RATT_E2E_DEVELOPMENT
```

### CI/CD history

- The initial release added `.github/workflows/ci.yml`, which ran on pushes
  and pull requests to `main` using Node.js 22 and executed frozen pnpm
  installation, lint, typecheck, unit tests, and build.
- A later commit removed that workflow. No replacement GitHub Actions workflow
  currently exists; CI is not currently active in this repository.
- The reachable Git history contains no merge commits.

### Privacy check

```bash
pnpm privacy:install-hook   # once per clone: enables .githooks/pre-commit
pnpm privacy:check          # staged files (what the hook runs)
pnpm privacy:check:tree     # all tracked and unignored files
```

The check reports paths, line numbers and categories only. See
[Privacy and private workspace](./docs/privacy-and-workspace.md).
