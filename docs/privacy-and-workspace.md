# Privacy and private workspace

Resume Ratt is a public, reusable, local-first application. This repository
contains application code, documentation, and **synthetic** examples only.
Your real career data lives in a private workspace that you own.

The app must remain fully usable without GitHub, a cloud account,
developer-operated hosting, or a paid storage provider.

## What goes where

| Public repository (this repo) | Private workspace (yours) |
| --- | --- |
| Application code, tests, docs | Real career profile (`profile-<id>.md`) |
| `profiles/profile-example.md` | Search preferences (`profile-<id>/search-preferences.md`) |
| `profiles/profile-example/search-preferences.md` | Job sources (`profile-<id>-job-sources.yaml`) |
| `profiles/profile-example-job-sources.yaml` | Job store, requirements, research handoffs (`data/`) |
| `e2e/fixtures` synthetic fixtures | Application history (`data/applications/<profileId>.json`) |
| | Workspace backups and exports (`backups/`) |

Browser-local data (Career Library, résumé drafts, submitted snapshots) stays
in the browser's localStorage for the app's origin. Back it up with the
résumé builder's workspace export and keep the file in your private
`backups/` folder.

A suggested layout, outside any Git repository and outside folders that sync
to services you have not chosen:

```text
resume-ratt-private/
  workspace/
    profiles/
      profile-<id>.md
      profile-<id>/search-preferences.md
      profile-<id>-job-sources.yaml
    data/
      jobs.json
      job-requirements.json
      research-handoffs.json
      applications/profile-<id>.json
    backups/
```

Keep your existing profile ID when moving data: application history files are
named after it.

## Configuration

Set these in `.env.local` (ignored by Git) and run `pnpm dev`:

| Variable | Purpose |
| --- | --- |
| `CAREER_PROFILE_ID` | Selects the profile; required for application history. |
| `CAREER_PROFILE_DIRECTORY` | Directory containing profile Markdown and search preferences. |
| `JOB_DISCOVERY_SOURCES_FILE` | Job source YAML file. |
| `JOB_DISCOVERY_DIRECTORY` | Job, requirement, research-handoff and application stores. |

Process environment variables override `.env.local`. Without configuration,
development uses the synthetic `profile-example`.

The commuting area used for the **Nearby** location label can be set in search
preferences with `locationRules.nearbyLocations` (`city`, `region`, optional
`countryCode`). When omitted, a built-in metro table provides defaults for a
recognized preferred city.

## Privacy-by-default controls

- `.gitignore` excludes non-example profiles, `.resume-ratt-data/`,
  `resume-ratt-private/`, `.env*`, `.next*/`, workspace backup files,
  Git bundles, patches and temporary output. **`.gitignore` is not a security
  boundary**: `git add -f` bypasses it.
- `scripts/privacy-check.ts` scans staged content and blocks the commit when it
  finds:
  - `PRIVATE_PATH`: private workspace files, local environment files, build or
    diagnostic output, backups and bundles;
  - `PRIVATE_TERM`: your name and postal codes, read locally from the private
    profile selected in `.env.local`, plus any lines in
    `.git/info/resume-ratt-private-terms` or the file named by
    `RESUME_RATT_PRIVATE_TERMS_FILE` (one term per line, `#` comments);
  - `EMAIL`, `PHONE`, `USER_PATH` (a real account name in a home path) and
    `SECRET` (common token formats and key/password assignments).

  It prints only the path, line and category — never the matched value.
  Synthetic data passes when it uses reserved forms: `example.com`, `.test`
  or `.invalid` emails, 555 phone numbers, and placeholder paths such as
  `C:\Users\<user>`. There is no allowlist that publishes private files.

```bash
pnpm privacy:install-hook   # once per clone (sets core.hooksPath=.githooks)
pnpm privacy:check          # staged files
pnpm privacy:check:tree     # all tracked and unignored files
```

To resolve a finding, unstage the file (`git restore --staged <path>`) or
replace the value with synthetic data. Do not use `--no-verify` to publish
workspace data. Publishing anything derived from private data must go through a
separate, reviewed export process (see I below).

## Future capabilities (documented, not implemented)

All of these are optional. None may become a requirement for using the app.

- **A. Full-workspace backup and restore** — one versioned archive containing
  profile, preferences, sources, server-side stores, application history and
  the browser workspace, with schema versions, checksums and a dry-run restore
  that reports conflicts before writing.
- **B. Individual record exports** — export a single application, snapshot,
  research handoff or Career Library item with stable record IDs.
- **C. Optional GitHub authentication** — sign-in only to enable the user's
  own sync target; never required for local use.
- **D. One private repository per user workspace** — the workspace (not this
  public repository) may be stored in a user-owned private repository or any
  self-hosted Git remote.
- **E. Manual synchronization** — explicit push/pull of the workspace with a
  preview of what will change.
- **F. Scheduled backup** — local scheduled archives to a user-chosen folder,
  with retention limits.
- **G. Automatic synchronization with conflict detection** — record-level
  revisions; concurrent edits are surfaced for review, never silently
  overwritten; append-only history stays append-only.
- **H. Client-side encrypted workspace exports** — encryption with a
  user-held passphrase before data leaves the device; no key escrow.
- **I. Explicit reviewed public-data publishing** — a separate export that
  produces a redacted, user-reviewed artifact; it never stages raw workspace
  files and still runs the privacy check.
- **J. User-facing sync errors and recovery guidance** — clear states
  (offline, conflict, authentication expired, remote unavailable) with steps
  to recover from the last local backup.
