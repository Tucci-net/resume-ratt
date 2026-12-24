"use client";

import Link from "next/link";
import { dailyQueues } from "@/lib/job-discovery/daily-review";
import type { DailyItem, DailyOpportunity } from "@/lib/job-discovery/daily-review";
import type { Application } from "@/lib/application-history/model";
import type { JobResearchSummary } from "@/lib/research-handoff/model";

const button = "rounded-md border border-neutral-300 px-3 py-2 text-sm hover:bg-neutral-100 disabled:opacity-50 dark:border-neutral-700 dark:hover:bg-neutral-800";

export function DailyReview({ opportunities, applications, research, onOpenJob, onOpenApplications }: {
  opportunities: DailyOpportunity[];
  applications: Application[];
  research: Record<string, JobResearchSummary>;
  onOpenJob: (title: string) => void;
  onOpenApplications: (title: string) => void;
}) {
  const queues = dailyQueues(opportunities, applications, research, new Date());
  const sections: Array<[string, DailyItem[], string]> = [
    ["Awaiting review", queues.review, "No new opportunities to review."],
    ["Selected for application", queues.selected, "No saved opportunities without an application."],
    ["Applications in progress", queues.inProgress, "No started applications."],
    ["Follow-ups due", queues.followUps, "No follow-ups due."],
    ["Awaiting employer response", queues.awaiting, "No submitted applications awaiting a response."],
  ];
  return <div className="space-y-6">
    <p className="text-sm text-neutral-600 dark:text-neutral-400">Next actions across jobs and recorded applications. Nothing here submits applications or contacts employers.</p>
    {sections.map(([label, items, empty]) => <section key={label} aria-label={label} className="rounded-lg border border-neutral-200 p-4 dark:border-neutral-800">
      <h2 className="text-lg font-semibold">{label} ({items.length})</h2>
      {items.length === 0 ? <p className="mt-2 text-sm text-neutral-500">{empty}</p> : <ul className="mt-2 space-y-3 text-sm">
        {items.slice(0, 15).map((item) => <li key={item.key} className="border-t border-neutral-200 pt-2 dark:border-neutral-800">
          <p className="font-medium">{item.title}{item.employer ? ` · ${item.employer}` : ""}</p>
          <p className="break-all text-neutral-600 dark:text-neutral-400">{item.detail}</p>
          <p>Next action: {item.nextAction}</p>
          <div className="mt-1 flex flex-wrap gap-2">
            {item.jobId && <Link className={button} href={`/resume?jobId=${encodeURIComponent(item.jobId)}`}>Tailor this job</Link>}
            {item.application
              ? <button type="button" className={button} onClick={() => onOpenApplications(item.title)}>Open application</button>
              : <button type="button" className={button} onClick={() => onOpenJob(item.title)}>Open job</button>}
          </div>
        </li>)}
        {items.length > 15 && <li className="text-neutral-500">{items.length - 15} more; use the other tabs and filters to see all.</li>}
      </ul>}
    </section>)}
  </div>;
}
