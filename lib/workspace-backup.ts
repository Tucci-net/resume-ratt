import {
  parseCareerLibraryStore,
  serializeCareerLibraryStore,
} from "./career-library/persistence";
import {
  parseResumeDraftStore,
  serializeResumeDraftStore,
} from "./resume/persistence";
import type { CareerLibraryStore } from "./resume/model";
import type { ResumeDraftStore } from "./resume/persistence";

export const LOCAL_WORKSPACE_BACKUP_FORMAT = "resume-ratt-local-workspace";
export const LOCAL_WORKSPACE_BACKUP_VERSION = 1;

const INCLUDED_DATA = [
  "career-library",
  "evidence-records",
  "wording-variants",
  "artifact-references",
  "working-drafts",
  "submitted-snapshots",
] as const;
const EXCLUDED_DATA = [
  "career-profile",
  "search-preferences",
  "job-discovery",
  "uploaded-font-files",
  "credentials",
] as const;

export function serializeLocalWorkspaceBackup(
  careerLibrary: CareerLibraryStore,
  resumeDrafts: ResumeDraftStore,
  exportedAt = new Date().toISOString(),
): string {
  const parsedCareerLibrary = parseCareerLibraryStore(
    serializeCareerLibraryStore(careerLibrary),
  );
  const parsedResumeDrafts = parseResumeDraftStore(
    serializeResumeDraftStore(resumeDrafts),
  );

  return JSON.stringify(
    {
      format: LOCAL_WORKSPACE_BACKUP_FORMAT,
      version: LOCAL_WORKSPACE_BACKUP_VERSION,
      exportedAt,
      warnings: [
        ...parsedCareerLibrary.warnings,
        ...parsedResumeDrafts.warnings,
      ],
      scope: {
        includes: INCLUDED_DATA,
        excludes: EXCLUDED_DATA,
      },
      data: {
        careerLibrary: parsedCareerLibrary.store,
        resumeDrafts: parsedResumeDrafts.store,
      },
    },
    null,
    2,
  );
}
