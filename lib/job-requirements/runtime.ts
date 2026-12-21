import path from "node:path";
import { JsonJobRequirementRepository } from "./repository";

const directory = process.env.JOB_DISCOVERY_DIRECTORY ??
  path.join(process.cwd(), ".resume-ratt-data");

// Not cached on globalThis, so a long-running dev server picks up repository code changes on reload.
export const jobRequirementRepository = new JsonJobRequirementRepository(path.join(directory, "job-requirements.json"));
