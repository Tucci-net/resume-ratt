import type { ConfiguredJobSource, NormalizedJob } from "./model";

export interface JobSourceAdapter<TRaw> {
  readonly providerId: ConfiguredJobSource["providerId"];
  fetchJobs(source: ConfiguredJobSource): Promise<TRaw[]>;
  normalizeJob(raw: TRaw, source: ConfiguredJobSource): NormalizedJob;
}
