import { z } from "zod";
import type { DiscoveryJob, JobVerificationEvent } from "./model";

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

export function activeVerificationEvents(job: DiscoveryJob): JobVerificationEvent[] {
  const history = job.verificationHistory ?? [];
  const superseded = new Set(history.flatMap((event) => event.referencesEventId ? [event.referencesEventId] : []));
  return history.filter((event) => event.kind !== "retraction" && !superseded.has(event.id));
}

/**
 * Pure function: derive display state from verification history.
 * Derives the latest manual observation without modifying its history.
 */
export function deriveVerificationDisplayState(
  job: DiscoveryJob,
  now: Date = new Date(),
): DerivedVerificationState {
  const history = activeVerificationEvents(job);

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

export const EmployerVerificationSchema = z.enum([
  "EMPLOYER_VERIFIED", "CONFIRMED_CLOSED", "STALE", "UNVERIFIED", "CONFLICT",
]);
export type EmployerVerification = z.infer<typeof EmployerVerificationSchema>;

export function deriveEmployerVerification(job: DiscoveryJob, now: Date = new Date()): EmployerVerification {
  const events = activeVerificationEvents(job);
  const latest = events[events.length - 1];
  if (!latest || Date.parse(latest.recordedAt) > now.getTime()) return "UNVERIFIED";
  const bySource = new Map<string, JobVerificationEvent>();
  for (const event of events) {
    const attestation = event.employerAttestation;
    if (!attestation || (job.employerId && attestation.employerId !== job.employerId)) continue;
    bySource.set(JSON.stringify([attestation.employerId, event.checkedUrl]), event);
  }
  const recent = [...bySource.values()].filter((event) => {
    const age = now.getTime() - Date.parse(event.recordedAt);
    return age >= 0 && age < freshnessMs;
  });
  const open = recent.filter((event) => event.observation === "ACTIVE_APPLICATION_PATH");
  const closed = recent.filter((event) => event.observation === "EXPLICITLY_CLOSED");
  if ((open.length && closed.length) || new Set(recent.map((event) => event.employerAttestation!.employerId)).size > 1) return "CONFLICT";
  if (!latest.employerAttestation || (job.employerId && latest.employerAttestation.employerId !== job.employerId)) return "UNVERIFIED";
  if (now.getTime() - Date.parse(latest.recordedAt) >= freshnessMs) return "STALE";
  if (latest.observation === "ACTIVE_APPLICATION_PATH") return "EMPLOYER_VERIFIED";
  if (latest.observation === "EXPLICITLY_CLOSED") return "CONFIRMED_CLOSED";
  return "UNVERIFIED";
}

export const JobFreshnessSchema = z.object({
  source: z.enum(["RECENT", "STALE", "FUTURE", "MISSING", "UNKNOWN"]),
  review: z.enum(["CURRENT_MANUAL", "RECENT_SOURCE", "RECHECK", "CONFLICT"]),
  closingPassed: z.literal(true).optional(),
});
export type JobFreshness = z.infer<typeof JobFreshnessSchema>;

export function assessJobFreshness(job: DiscoveryJob, now: Date = new Date()): JobFreshness {
  const sourceAge = now.getTime() - Date.parse(job.lastSeenAt);
  const source = job.sourceKind === "pasted" || job.sourceKind === "url" ? "UNKNOWN"
    : job.status === "possibly-closed" ? "MISSING"
    : sourceAge < 0 ? "FUTURE"
    : sourceAge >= freshnessMs ? "STALE" : "RECENT";
  const manualState = deriveVerificationDisplayState(job, now);
  const manual = manualState.displayState;
  const closingTime = job.closingDate ? Date.parse(job.closingDate) : Number.NaN;
  const closingPassed = !Number.isNaN(closingTime) && closingTime < now.getTime();
  // A source closing date is a recheck signal, not closure evidence; deadlines are often extended.
  // Only an open check recorded after the deadline keeps the posting current.
  const activeChecks = activeVerificationEvents(job);
  const latestCheck = activeChecks[activeChecks.length - 1];
  const checkedAfterClosing = Boolean(latestCheck && Date.parse(latestCheck.recordedAt) > closingTime);
  const review = source === "MISSING" || manual === "MANUALLY_VERIFIED_CLOSED" || deriveEmployerVerification(job, now) === "CONFLICT" ? "CONFLICT"
    : manual === "MANUALLY_VERIFIED_OPEN" && (!closingPassed || checkedAfterClosing) ? "CURRENT_MANUAL"
    : manual !== "NOT_VERIFIED" || source !== "RECENT" || closingPassed ? "RECHECK"
    : "RECENT_SOURCE";
  return closingPassed ? { source, review, closingPassed } : { source, review };
}
