import path from "node:path";
import { JsonApplicationRepository } from "./repository";

const globalRuntime = globalThis as typeof globalThis & { resumeRattApplications?: JsonApplicationRepository };
const directory = process.env.JOB_DISCOVERY_DIRECTORY ?? path.join(process.cwd(), ".resume-ratt-data");
export const applicationRepository = globalRuntime.resumeRattApplications ??
  new JsonApplicationRepository(path.join(directory, "applications"));
globalRuntime.resumeRattApplications = applicationRepository;
