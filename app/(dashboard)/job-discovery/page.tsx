import { JobDiscoveryInbox } from "@/components/features/job-discovery-inbox";

export const dynamic = "force-dynamic";

export default function JobDiscoveryPage() {
  if (process.env.NODE_ENV !== "development") {
    return <main className="mx-auto max-w-3xl px-6 py-16">
      <h1 className="text-3xl font-semibold">Job Discovery</h1>
      <p className="mt-4">Job discovery is available in local development only. Production requires durable storage and user isolation.</p>
    </main>;
  }
  return <JobDiscoveryInbox />;
}
