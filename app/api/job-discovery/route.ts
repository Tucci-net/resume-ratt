import { NextResponse } from "next/server";
import { z } from "zod";
import { getDefaultCareerProfileId } from "@/config/career-profile";
import { loadSearchStrategy } from "@/lib/search-intelligence/service";
import { compareJobsForReview, compareOpportunitiesForReview, matchJob } from "@/lib/job-discovery/matching";
import { assessOpportunity } from "@/lib/job-discovery/assessment";
import { groupOpportunities } from "@/lib/job-discovery/deduplication";
import { DiscoveryJobSchema, EmployerAttestationSchema, JobStatusSchema, PullSchema, VerificationObservationSchema } from "@/lib/job-discovery/model";
import { discoveryRuntime } from "@/lib/job-discovery/runtime";
import { loadConfiguredSources } from "@/lib/job-discovery/sources";
import { planProviderQueries } from "@/lib/job-discovery/query-planner";
import { applicationRepository } from "@/lib/application-history/runtime";
import { reviewApplications } from "@/lib/application-history/matching";
import { getApplicationProfileId } from "@/lib/application-history/profile";
import { YamlRoleTaxonomyRepository } from "@/lib/taxonomy/repository";
import { researchHandoffRepository } from "@/lib/research-handoff/runtime";

function unavailable() {
  return NextResponse.json(
    { error: "Job discovery is available in local development only." },
    { status: 501 },
  );
}

async function loadDiscoverySearch() {
  const profileId = getDefaultCareerProfileId();
  if (!profileId) return null;
  const [sources, strategy] = await Promise.all([loadConfiguredSources(), loadSearchStrategy(profileId)]);
  return { sources, strategy, queries: planProviderQueries(sources, strategy.preferences) };
}

function missingProfile() {
  return NextResponse.json({ error: "No career profile selected." }, { status: 400 });
}

async function getInboxResponse(search?: NonNullable<Awaited<ReturnType<typeof loadDiscoverySearch>>>) {
  if (process.env.NODE_ENV !== "development") return unavailable();
  const context = search ?? await loadDiscoverySearch();
  if (!context) return missingProfile();
  const { sources, strategy, queries } = context;
  const applicationProfileId = getApplicationProfileId();
  const [jobs, states, applications, taxonomy, research] = await Promise.all([
    discoveryRuntime.repository.list(),
    discoveryRuntime.repository.sourceStates(),
    applicationProfileId ? applicationRepository.list(applicationProfileId) : Promise.resolve(undefined),
    new YamlRoleTaxonomyRepository().load(),
    researchHandoffRepository.summaries(),
  ]);
  const boards = [
    ...states.map((state) => ({
      sourceId: state.sourceId, providerId: state.providerId, boardId: state.boardId, error: state.error,
      enabled: sources.find((source) => source.id === state.sourceId && source.providerId === state.providerId && source.boardId === state.boardId)?.enabled,
    })),
    ...sources.filter((source) => !states.some((state) => state.sourceId === source.id)).map((source) => ({ sourceId: source.id, providerId: source.providerId, boardId: source.boardId, enabled: source.enabled })),
  ];
  const now = new Date();
  const evaluated = jobs.map((job) => ({ job, match: matchJob(job, strategy.searchProfile, now) })).sort(compareJobsForReview);
  const byId = new Map(evaluated.map((item) => [item.job.id, item]));
  const opportunities = groupOpportunities(jobs).map((opportunity) => ({
    id: opportunity.id,
    matchReasons: opportunity.matchReasons,
    ambiguous: opportunity.ambiguous,
    assessment: assessOpportunity(opportunity.sightings, strategy.searchProfile),
    applicationReview: applications ? reviewApplications(opportunity.sightings, applications, boards) : undefined,
    sightings: opportunity.sightings.map((job) => byId.get(job.id)!).sort(compareJobsForReview),
  })).sort((a, b) => compareOpportunitiesForReview(a, b) || a.id.localeCompare(b.id));
  return NextResponse.json({
    sources,
    providerQueries: queries.map(({ summary }) => summary),
    states,
    jobs: evaluated,
    opportunities,
    applications,
    research,
    discoveryRoleFamilies: taxonomy.families.map((family) => {
      const titles = taxonomy.titles.filter((title) => title.roleFamilyIds.includes(family.id));
      const titleIds = new Set(titles.map((title) => title.id));
      return {
        id: family.id,
        label: family.label,
        terms: [...new Set([
          family.label,
          ...titles.map((title) => title.label),
          ...taxonomy.aliases.filter((alias) => alias.entityType === "role-title" && titleIds.has(alias.entityId))
            .map((alias) => alias.value),
        ])],
      };
    }),
    applicationOptions: {
      roleFamilies: taxonomy.families.map(({ id, label }) => ({ id, label })),
      tags: [
        ...taxonomy.skills.map(({ id, label }) => ({ entityType: "skill" as const, id, label })),
        ...taxonomy.responsibilities.map(({ id, label }) => ({ entityType: "responsibility" as const, id, label })),
        ...taxonomy.industries.map(({ id, label }) => ({ entityType: "industry" as const, id, label })),
        ...taxonomy.tags.map(({ id, label }) => ({ entityType: "tag" as const, id, label })),
      ],
    },
    applicationHistoryError: applicationProfileId ? undefined : "Set CAREER_PROFILE_ID to select a profile for application history.",
  });
}

export async function GET(request: Request) {
  if (process.env.NODE_ENV !== "development") return unavailable();
  const jobId = new URL(request.url).searchParams.get("jobId");
  if (jobId !== null) {
    if (!jobId.trim()) return NextResponse.json({ error: "A job ID is required." }, { status: 400 });
    const job = await discoveryRuntime.repository.get(jobId);
    if (!job) return NextResponse.json({ error: "Job not found." }, { status: 404 });
    return NextResponse.json(DiscoveryJobSchema.parse(job));
  }
  return getInboxResponse();
}

export async function POST() {
  if (process.env.NODE_ENV !== "development") return unavailable();
  const search = await loadDiscoverySearch();
  if (!search) return missingProfile();
  try {
    await discoveryRuntime.service.refresh(search.queries.map(({ retrieval }) => retrieval));
  } catch (error) {
    if (error instanceof Error && error.message === "A job refresh is already running.") {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    throw error;
  }
  return getInboxResponse(search);
}

const updateRequestSchema = z.union([
  z.object({ id: z.string().min(1), status: JobStatusSchema.exclude(["possibly-closed"]) }).strict(),
  z.object({
    id: z.string().min(1),
    pull: PullSchema.nullable(),
    pull_reason: z.string().trim().max(2000).nullable(),
  }).strict(),
]);

const recordVerificationSchema = z.union([
  z.object({
    jobId: z.string().min(1),
    observation: VerificationObservationSchema,
    checkedUrl: z.string().url(),
    userNotes: z.string().max(2000).optional(),
    employerAttestation: EmployerAttestationSchema.optional(),
    correctsEventId: z.string().uuid().optional(),
  }).strict(),
  z.object({
    jobId: z.string().min(1),
    retractEventId: z.string().uuid(),
    reason: z.string().trim().min(1).max(2000),
  }).strict(),
]);

export async function PATCH(request: Request) {
  if (process.env.NODE_ENV !== "development") return unavailable();
  let value: unknown;
  try {
    value = await request.json();
  } catch (error) {
    if (error instanceof SyntaxError) {
      return NextResponse.json({ error: "Request body must be valid JSON." }, { status: 400 });
    }
    throw error;
  }
  const result = updateRequestSchema.safeParse(value);
  if (!result.success) {
    return NextResponse.json({ error: "Invalid job update request." }, { status: 400 });
  }
  if (!await discoveryRuntime.repository.get(result.data.id)) {
    return NextResponse.json({ error: "Job not found." }, { status: 404 });
  }
  if ("status" in result.data) {
    await discoveryRuntime.repository.setStatus(result.data.id, result.data.status);
  } else {
    await discoveryRuntime.repository.setPull(result.data.id, result.data.pull, result.data.pull_reason);
  }
  return getInboxResponse();
}

export async function PUT(request: Request) {
  if (process.env.NODE_ENV !== "development") return unavailable();
  let value: unknown;
  try {
    value = await request.json();
  } catch (error) {
    if (error instanceof SyntaxError) {
      return NextResponse.json({ error: "Request body must be valid JSON." }, { status: 400 });
    }
    throw error;
  }
  const result = recordVerificationSchema.safeParse(value);
  if (!result.success) {
    const errors = result.error.errors.map((e) => `${e.path.join(".")}: ${e.message}`).join("; ");
    return NextResponse.json({ error: errors || "Invalid verification request." }, { status: 400 });
  }
  try {
    const updated = "retractEventId" in result.data
      ? await discoveryRuntime.service.retractVerification(result.data.jobId, result.data.retractEventId, result.data.reason)
      : await discoveryRuntime.service.recordVerification(
          result.data.jobId, result.data.observation, result.data.checkedUrl,
          result.data.userNotes, result.data.employerAttestation, result.data.correctsEventId,
        );
    return NextResponse.json(DiscoveryJobSchema.parse(updated));
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to record verification.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
