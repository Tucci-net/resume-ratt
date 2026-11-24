import path from "node:path";
import { JsonJobRepository } from "./repository";
import { JobDiscoveryService } from "./service";

const globalRuntime = globalThis as typeof globalThis & {
  resumeRattDiscovery?: { repository: JsonJobRepository; service: JobDiscoveryService };
};
const directory = process.env.JOB_DISCOVERY_DIRECTORY ??
  path.join(process.cwd(), ".resume-ratt-data");
const repository = new JsonJobRepository(path.join(directory, "jobs.json"));
export const discoveryRuntime = globalRuntime.resumeRattDiscovery ?? {
  repository,
  service: new JobDiscoveryService(repository),
};
globalRuntime.resumeRattDiscovery = discoveryRuntime;
