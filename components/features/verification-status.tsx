"use client";

import type { DiscoveryJob } from "@/lib/job-discovery/model";
import { activeVerificationEvents } from "@/lib/job-discovery/verification";
import type { EmployerVerification, JobFreshness, VerificationDisplayState } from "@/lib/job-discovery/verification";

interface VerificationStatusProps {
  job: DiscoveryJob;
  freshness: JobFreshness;
  manual: VerificationDisplayState;
  employer: EmployerVerification;
}

export function VerificationStatus({ job, freshness, manual, employer }: VerificationStatusProps) {
  const sourceLabels = {
    RECENT: "Recently seen on configured board",
    STALE: "Board sighting is stale; refresh or recheck",
    FUTURE: "Board sighting is dated in the future; check the clock",
    MISSING: "Missing from latest complete board refresh; possibly closed",
    UNKNOWN: job.sourceKind === "url"
      ? "Imported from URL; point-in-time snapshot, not refreshed"
      : "Pasted description; source freshness unknown",
  };
  const manualLabels = {
    MANUALLY_VERIFIED_OPEN: "Manual check found an active application path",
    OPEN_CHECK_STALE: "Manual open check is stale; reverify",
    CHECK_IN_FUTURE: "Manual check is dated in the future; check the clock",
    MANUALLY_VERIFIED_CLOSED: "Manual check reported closed",
    COULD_NOT_VERIFY: "Manual check could not verify",
    NOT_VERIFIED: "Not manually verified",
  };
  const employerLabels: Record<EmployerVerification, string> = {
    EMPLOYER_VERIFIED: "Employer source verified — user attested",
    CONFIRMED_CLOSED: "Employer source explicitly reported closed — user attested",
    STALE: "Employer-source observation is stale; reverify",
    UNVERIFIED: "Employer source not verified",
    CONFLICT: "Conflicting employer-source observations; review",
  };
  const active = activeVerificationEvents(job);
  const latest = active[active.length - 1];

  return (
    <div className="mt-3 rounded-md bg-neutral-100 px-3 py-2 text-sm dark:bg-neutral-800">
      <p className="font-medium">Posting evidence</p>
      <p>{sourceLabels[freshness.source]}</p>
      {freshness.closingPassed && <p className="font-medium">Source closing date has passed ({job.closingDate}); recheck before applying.</p>}
      <p className="text-xs opacity-75">{job.sourceKind === "pasted" ? "Added" : job.sourceKind === "url" ? "Retrieved" : "Last seen"}: {job.lastSeenAt}</p>
      <p>{manualLabels[manual]}{latest ? ` · ${latest.recordedAt}` : ""}</p>
      <p>{employerLabels[employer]}</p>
      {freshness.review === "CONFLICT" && <p className="font-medium">Closure evidence needs review before applying.</p>}
      {latest && (
        <p className="mt-1 break-all text-xs opacity-75">
          <a href={latest.checkedUrl} target="_blank" rel="noopener noreferrer" className="underline hover:no-underline">
            {latest.checkedUrl}
          </a>
        </p>
      )}
      {latest?.userNotes && <p className="mt-1 text-xs opacity-75">{latest.userNotes}</p>}
    </div>
  );
}
