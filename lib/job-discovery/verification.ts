import { z } from "zod";
import type { NormalizedJob } from "./model";

export const FRESHNESS_DAYS = 8;
const freshnessMs = FRESHNESS_DAYS * 24 * 60 * 60 * 1000;

export type VerificationDisplayState =
  | "MANUALLY_VERIFIED_OPEN"
  | "OPEN_CHECK_STALE"
  | "CHECK_IN_FUTURE"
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
 * Derives the latest manual observation without modifying its history.
 */
export function deriveVerificationDisplayState(
  job: NormalizedJob,
  now: Date = new Date(),
): DerivedVerificationState {
  const history = job.verificationHistory;

  if (!history || history.length === 0) {
    return {
      displayState: "NOT_VERIFIED",
    };
  }

  const latest = history[history.length - 1]!;
  const age = now.getTime() - Date.parse(latest.recordedAt);
  const details = {
    checkedDate: latest.recordedAt.split("T")[0],
    checkedUrl: latest.checkedUrl,
    userNotes: latest.userNotes,
  };

  if (age < 0) return { displayState: "CHECK_IN_FUTURE", ...details };

  if (latest.observation === "ACTIVE_APPLICATION_PATH") {
    return {
      displayState: age >= freshnessMs ? "OPEN_CHECK_STALE" : "MANUALLY_VERIFIED_OPEN",
      ...details,
    };
  }

  if (latest.observation === "EXPLICITLY_CLOSED") {
    return {
      displayState: "MANUALLY_VERIFIED_CLOSED",
      ...details,
    };
  }

  // UNAVAILABLE_OR_NOT_FOUND and AMBIGUOUS both map to COULD_NOT_VERIFY
  return {
    displayState: "COULD_NOT_VERIFY",
    ...details,
  };
}

export const JobFreshnessSchema = z.object({
  source: z.enum(["RECENT", "STALE", "FUTURE", "MISSING"]),
  review: z.enum(["CURRENT_MANUAL", "RECENT_SOURCE", "RECHECK", "CONFLICT"]),
});
export type JobFreshness = z.infer<typeof JobFreshnessSchema>;

export function assessJobFreshness(job: NormalizedJob, now: Date = new Date()): JobFreshness {
  const sourceAge = now.getTime() - Date.parse(job.lastSeenAt);
  const source = job.status === "possibly-closed" ? "MISSING"
    : sourceAge < 0 ? "FUTURE"
    : sourceAge >= freshnessMs ? "STALE" : "RECENT";
  const manual = deriveVerificationDisplayState(job, now).displayState;
  const review = source === "MISSING" || manual === "MANUALLY_VERIFIED_CLOSED" ? "CONFLICT"
    : manual === "MANUALLY_VERIFIED_OPEN" ? "CURRENT_MANUAL"
    : manual !== "NOT_VERIFIED" || source !== "RECENT" ? "RECHECK"
    : "RECENT_SOURCE";
  return { source, review };
}
