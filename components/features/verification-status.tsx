"use client";

import { deriveVerificationDisplayState } from "@/lib/job-discovery/verification";
import type { NormalizedJob } from "@/lib/job-discovery/model";

interface VerificationStatusProps {
  job: NormalizedJob;
}

export function VerificationStatus({ job }: VerificationStatusProps) {
  const state = deriveVerificationDisplayState(job);

  if (state.displayState === "NOT_VERIFIED") {
    return null;
  }

  const statusColors = {
    MANUALLY_VERIFIED_OPEN: "bg-green-50 text-green-700 dark:bg-green-950 dark:text-green-200",
    MANUALLY_VERIFIED_CLOSED: "bg-red-50 text-red-700 dark:bg-red-950 dark:text-red-200",
    COULD_NOT_VERIFY: "bg-amber-50 text-amber-700 dark:bg-amber-950 dark:text-amber-200",
  };

  const statusLabels = {
    MANUALLY_VERIFIED_OPEN: "Manually verified open",
    MANUALLY_VERIFIED_CLOSED: "Manually verified closed",
    COULD_NOT_VERIFY: "Could not verify",
  };

  const colorClass = statusColors[state.displayState];
  const label = statusLabels[state.displayState];

  return (
    <div className={`mt-3 rounded-md px-3 py-2 text-sm ${colorClass}`}>
      <p className="font-medium">{label}</p>
      <p className="text-xs opacity-75">Checked {state.checkedDate}</p>
      {state.checkedUrl && (
        <p className="mt-1 break-all text-xs opacity-75">
          <a href={state.checkedUrl} target="_blank" rel="noopener noreferrer" className="underline hover:no-underline">
            {state.checkedUrl}
          </a>
        </p>
      )}
      {state.userNotes && <p className="mt-1 text-xs opacity-75">{state.userNotes}</p>}
    </div>
  );
}
