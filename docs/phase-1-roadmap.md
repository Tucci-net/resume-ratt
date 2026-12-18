# Phase 1 — Evidence and Portability

This roadmap defines the acceptance contract for Phase 1. It is intentionally
separate from Job Discovery and future job-specific tailoring. Phase 1 will
make existing Career Library claims, resume drafts, snapshots, and exports
traceable and portable without changing the product into an application
automation system.

## Implemented contracts

- `CareerLibraryItem` is stored as version 3 in the existing browser key
  `resume-ratt:career-library`. Items retain canonical text, optional legacy
  source text, claim-level verification status, wording variants, and linked
  Evidence Record IDs. New variant approvals record timestamp and actor;
  edited approved wording is preserved and converted to a new proposal.
  Evidence Records and Artifact References have stable IDs, timestamps, and
  explicit claim/evidence relationships.
- Version 1 and 2 Career Library data migrate forward without discarding source
  text, claim-level status, or evidence records. Source-only version 1 items
  receive visibly `legacy-derived` Evidence Records; items without source text
  do not receive fabricated records. Missing evidence and artifact
  relationships are preserved and reported.
- `ResumeLibraryReference` stores a stable Career Library item ID, a
  presentation copy, evidence and artifact IDs, selected variant, and optional
  provenance status. New insertions capture relevant current IDs. Edited
  wording becomes ambiguous until the user explicitly confirms it.
- Working Drafts and Submitted Snapshots share the versioned
  `resume-ratt:drafts` store. Snapshots are deep-cloned and frozen when created;
  newly created snapshots capture claim/evidence/artifact IDs, selected
  variants, and provenance status. Historical snapshot content is not migrated
  or rewritten.
- Career Library JSON and Markdown preserve claims, Evidence Records, variants,
  Artifact References, and relationships. Resume Markdown, plain text, JSON,
  and PDF are presentation exports. Career Library JSON and Markdown are
  importable interchange formats. Resume JSON is presentation-only and is not
  accepted by the Resume JSON importer. Local-only Artifact Reference URIs are
  labeled non-portable and no local file is uploaded.
- A versioned local workspace backup exports browser-owned Career Library
  records, Working Drafts, and Submitted Snapshots. Export is read-only;
  Career Profile, Search Preferences, Job Discovery data, credentials, and
  session-only uploaded font files are excluded. Restore is previewed and
  merge-only; current IDs and historical snapshots are preserved on conflicts.
- Career Profile and Search Preferences are file-backed and separately owned;
  Job Discovery is a local development feature with its own JSON store.
- Browser-local data is not synchronization or server persistence. The local
  workspace backup covers only its declared browser-owned records; it is not a
  backup of the full application or server-owned data. A browser font upload
  is session-only and is not included in the current draft store.

These current behaviors are implemented in `lib/resume/model.ts`,
`lib/resume/persistence.ts`, `lib/resume/lifecycle.ts`,
`lib/career-library/format.ts`, `lib/career-library/persistence.ts`,
`lib/career-library/merge.ts`, `hooks/use-career-library.ts`,
`hooks/use-resume-drafts.ts`, and `README.md`.

## 1A Alpha — Evidence Records, Provenance, Verification

### Target contract

- Add a versioned Evidence Record with stable ID, source type, human-readable
  label, optional URI and excerpt, verification state, and creation/update
  timestamps.
- Career Library claims reference Evidence Record IDs. Text equality never
  creates or merges evidence identity.
- Existing item source text is retained. A source-only legacy item receives a
  clearly marked legacy-derived, unverified Evidence Record; an item with no
  source remains valid and has no fabricated evidence. Existing claim
  verification is retained as legacy metadata and is not represented as proof
  that an Evidence Record was checked.
- Missing Evidence Record IDs are preserved and visibly reported; no claim or
  relationship is silently deleted to make the data appear valid.
- Evidence is archived rather than hard-deleted when referenced. Archiving
  preserves history and visibly changes the verification state of linked
  claims and variants.
- Working Draft references retain claim ID, evidence IDs, and a provenance
  state: `exact`, `derived`, `user-confirmed`, or `ambiguous`. Ambiguous edits
  require explicit user confirmation before they can be labeled supported.
- New Submitted Snapshots capture stable claim/evidence IDs and provenance
  state for visible, nonempty linked presentation material. Historical
  snapshots are not migrated or rewritten.
- Career Library storage and interchange migrations preserve old fields and
  IDs, reject malformed data without replacing the saved value, and surface
  migration or unresolved-reference warnings.
- UI supports creating, reviewing, and archiving Evidence Records, linking
  records to claims, and understanding verification/provenance state.

### Acceptance tests

Cover distinct evidence IDs for duplicate text; legacy migration with and
without source text; missing and archived references; evidence save/reload and
JSON/Markdown interchange; draft linkage and provenance state; ambiguous edits
and explicit confirmation; snapshot attribution; re-addition; and byte-for-byte
preservation of pre-existing snapshots through storage migration.

## 1B Bravo — Approved Wording Variants and Artifact References

### Target contract

- A wording variant belongs to a Career Library claim, has a stable ID and
  supporting Evidence Record IDs, and follows `proposed`, `approved`, or
  `archived` states. Legacy `rejected` values remain readable and are mapped
  or retained without being mistaken for approval.
- Approval is an explicit user action with timestamp and actor metadata.
  Editing approved wording creates a new proposal; approved text is not
  silently edited or approved by generation.
- Archiving a variant preserves it for history. Missing or archived supporting
  evidence is visible and prevents the variant from being presented as
  currently verified.
- An Artifact Reference is a separate stable-ID record describing material
  related to claims and/or evidence. It has a kind, label, optional URI or
  detail, timestamps, and explicit relationship IDs.
- Artifact presence does not independently verify a claim. Broken/unavailable
  links do not remove claims. Local-only references are identified as
  non-portable; the feature does not upload files.
- Variants and artifacts survive storage migration and supported Career
  Library interchange. New snapshots retain the chosen variant and relevant
  IDs; historical snapshots remain untouched.

### Acceptance tests

Cover proposal, approval, attempted edit and reapproval, archival, evidence
removal/archive, artifact relationships and broken references, local-only
portability labels, save/reload, import/export, snapshot provenance, and no
automatic approval.

## 1C Charlie — Export Contracts

### Implemented scope

- Resume exports are labeled and tested as presentation-only; hidden sections
  are excluded, and Markdown is the supported reviewed import path.
- Career Library JSON and Markdown exports preserve their versioned
  interchange schema and are accepted by the Career Library importer.
- The Local Workspace Backup v1 archive contains the declared browser-owned
  Career Library, Working Draft, and Submitted Snapshot data. Export validates
  both stores, does not mutate live data, and reports failures without
  producing a partial archive. Unresolved relationship and unavailable-font
  warnings are retained in the archive manifest.
- Restore and archive import are not included in 1C.

### Target contract

Every export is labeled by purpose:

1. **Presentation:** PDF, Markdown, plain text, and resume JSON intended to
   render or communicate a selected resume. Hidden sections are excluded.
   Internal provenance is omitted unless a format explicitly documents it.
2. **Interchange:** versioned structured Career Library data with evidence,
   variants, and artifact relationships. Its compatible importer is explicit.
   Resume JSON must either become importable or be clearly labeled as
   presentation JSON rather than a round-trip interchange format.
3. **Complete local-workspace backup:** a versioned archive of supported
   browser-owned Career Library records, Evidence Records, variants, Artifact
   References, Working Drafts, and Submitted Snapshots. It excludes secrets,
   environment/provider credentials, and server-owned Career Profile,
   Search Preferences, and Job Discovery files. Those remain separate
   file-backed or development-local data and are not restorable from this
   browser archive. Session-only font uploads are excluded and disclosed.

Export creation is read-only. Failures are shown without clearing or mutating
live data. A backup is distinct from presentation and interchange downloads.

### Acceptance tests

Cover actual PDF/Markdown/plain-text output; JSON version/schema and importer
compatibility; Career Library relationship preservation; backup completeness
for the declared browser-owned scope; hidden-section exclusion in presentation
formats; snapshot preservation; and visible export errors.

## 1D Delta — Round-Trip, Migration, and Restore Hardening

### Implemented scope

- Backup archives are versioned and fully validated before a restore preview.
  Unsupported versions, malformed schemas, and unsupported declared scopes
  fail without writing to local storage.
- Restore adds missing Career Library, Evidence Record, Artifact Reference,
  Working Draft, and Submitted Snapshot IDs. Existing records remain
  unchanged on conflicts; the active draft remains selected and historical
  snapshots are never rewritten.
- A pristine, untouched starter draft is treated as an empty-workspace
  placeholder so its matching archived draft can be restored without losing
  user content or reporting a false ID conflict.
- The preview lists additions, ID conflicts, and unresolved relationships.
  Applying is an explicit action; canceling makes no writes. A stale preview
  is rejected if either local storage key changed before apply.
- Two-key storage writes attempt rollback if a write fails and report when
  rollback itself is incomplete. Browser-local storage remains same-browser;
  concurrent cross-tab writes are not transactional.
- Clean-browser restore, conflict preservation, malformed archive rejection,
  stale-preview prevention, write rollback, and post-reload data are covered by
  unit and browser E2E tests.

### Target contract

- Each format is documented as presentation-only, one-way interchange,
  round-trip interchange, or complete local-workspace backup/restore.
- Round trips preserve promised stable IDs, relationships, verification,
  variant states, artifact references, drafts, and snapshot history.
- Legacy data migrates forward without replacing the original value on parse
  or validation failure. Unsupported future versions fail safely.
- Restore validates the entire archive and shows a preview/report before
  writing. Restore is **merge-only**: it adds missing stable IDs, preserves
  current records on ID/revision conflicts, never deletes or replaces current
  data, and never rewrites an existing snapshot. The user can cancel before
  applying the validated merge.
- Conflicting or unresolved references are included in the report and
  preserved for review. Corrupt and unsupported archives do not modify current
  storage.
- Browser storage is same-browser only. Cross-tab writes are not transactional;
  the UI and documentation disclose this boundary. Restore validates all
  records before writes and rolls back a failed multi-key write where possible.

### Acceptance tests

Cover export-import-export equivalence, stable ID/reference reconciliation,
snapshot immutability, complete declared-scope backup restoration into a clean
browser, merge conflicts, duplicate IDs, partial/unresolved references,
malformed and future-version archives, failed writes, and reload after restore.
The E2E journey must verify restored Career Library, evidence, approved
variants, artifacts, Working Drafts, Submitted Snapshots, and working exports.

## Delivery and validation

Each milestone is committed independently after its acceptance tests pass.
No live provider availability is required. At the end of each milestone run
targeted tests; at the end of 1D run:

```powershell
pnpm lint
pnpm typecheck
pnpm test
pnpm build
pnpm test:e2e
$env:RESUME_RATT_E2E_DEVELOPMENT = "true"
pnpm test:e2e
Remove-Item Env:\RESUME_RATT_E2E_DEVELOPMENT
```

The original Phase 1 acceptance criteria intentionally exclude the Saved Job → evidence selection → tailored Working Draft boundary. 

### Target contract

- An individual stored Discovery sighting links to the resume editor with its
  exact stored job ID. The editor resolves and displays employer, title,
  source, and available description; a missing description is disclosed.
- The user explicitly creates a separate job-specific Working Draft by
  duplicating the active draft. The source draft and Career Library remain
  unchanged.
- Existing tag/skill overlap logic presents candidate items and the exact
  matching job text field. Each suggestion displays claim and linked Evidence
  Record verification states. Matches are suggestions, not qualification
  verdicts; inserting an item remains an explicit user action.
- Existing editing, ATS review, preview, export, and snapshot behavior is
  reused. A selected job's exact ID is automatically used as the snapshot
  target.
- The existing application form automatically selects a browser-local snapshot
  with the same target job ID when one is available. The application is still
  manually recorded against the selected stored sighting; no employer
  submission occurs.
- The selected job and job-specific draft remain resolvable after reload.
  Existing draft persistence and snapshot immutability are preserved.

### Acceptance tests

Cover the synthetic Discovery-to-application journey; exact job ID continuity;
original draft and Career Library immutability; explicit evidence insertion
and provenance; job-specific draft persistence after reload; export content
matching the reviewed draft; snapshot target and evidence provenance; automatic
snapshot selection; application opening and snapshot linkage; and existing
manual application-history behavior.

This follow-up does not add pasted/manual job ingestion, structured
requirements extraction, qualification scoring, generated claims, automatic
application submission, or later-phase functionality.

### Completion

The selected-job workflow and regression coverage are implemented. The full
unit suite (157 passed, 2 skipped), affected E2E suites (28 passed), changed
file lint, typecheck, and production build pass. Repository-wide lint still
reports an existing `no-explicit-any` error in `tests/job-discovery.test.ts`;
that unrelated file was not changed.
