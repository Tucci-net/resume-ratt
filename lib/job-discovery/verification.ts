import type { NormalizedJob } from "./model";

export type VerificationDisplayState =
  | "MANUALLY_VERIFIED_OPEN"
  | "MANUALLY_VERIFIED_CLOSED"
  | "COULD_NOT_VERIFY"
  | "NOT_VERIFIED";

export type DerivedVerificationState = {
  displayState: VerificationDisplayState;
  checkedDate?: string;  // ISO date (YYYY-MM-DD)
  checkedUrl?: string;
  userNotes?: string;
};

/**
 * Pure function: derive display state from verification history.
 * No side effects. No configuration. No staleness calculation.
 * Simply: what does the latest observation tell us?
 */
export function deriveVerificationDisplayState(
  job: NormalizedJob,
): DerivedVerificationState {
  const history = job.verificationHistory;

  if (!history || history.length === 0) {
    return {
      displayState: "NOT_VERIFIED",
    };
  }

  const latest = history[history.length - 1]!;

  if (latest.observation === "ACTIVE_APPLICATION_PATH") {
    return {
      displayState: "MANUALLY_VERIFIED_OPEN",
      checkedDate: latest.recordedAt.split("T")[0],
      checkedUrl: latest.checkedUrl,
      userNotes: latest.userNotes,
    };
  }

  if (latest.observation === "EXPLICITLY_CLOSED") {
    return {
      displayState: "MANUALLY_VERIFIED_CLOSED",
      checkedDate: latest.recordedAt.split("T")[0],
      checkedUrl: latest.checkedUrl,
      userNotes: latest.userNotes,
    };
  }

  // UNAVAILABLE_OR_NOT_FOUND and AMBIGUOUS both map to COULD_NOT_VERIFY
  return {
    displayState: "COULD_NOT_VERIFY",
    checkedDate: latest.recordedAt.split("T")[0],
    checkedUrl: latest.checkedUrl,
    userNotes: latest.userNotes,
  };
}
