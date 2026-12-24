import path from "node:path";
import { getApplicationProfileId } from "../application-history/profile";
import { applicationRepository } from "../application-history/runtime";
import { discoveryRuntime } from "../job-discovery/runtime";
import { JsonResearchHandoffRepository } from "./repository";
import { ResearchHandoffService } from "./service";

const directory = process.env.JOB_DISCOVERY_DIRECTORY ??
  path.join(process.cwd(), ".resume-ratt-data");

// Not cached on globalThis, so a long-running dev server picks up repository code changes on reload.
export const researchHandoffRepository = new JsonResearchHandoffRepository(path.join(directory, "research-handoffs.json"));

export const researchHandoffService = new ResearchHandoffService({
  jobs: discoveryRuntime.repository,
  applications: async () => {
    const profileId = getApplicationProfileId();
    return profileId ? applicationRepository.list(profileId) : [];
  },
  handoffs: researchHandoffRepository,
});
