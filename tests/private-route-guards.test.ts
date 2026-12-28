import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Uses only the public synthetic profile; private workspace data is never loaded.
const profileId = "profile-example";
const context = () => ({ params: Promise.resolve({ profileId }) });

async function routes() {
  vi.resetModules();
  const careerProfiles = await import("../app/api/career-profiles/[profileId]/route");
  const searchStrategies = await import("../app/api/search-strategies/[profileId]/route");
  return { careerProfiles, searchStrategies };
}

describe("private profile routes", () => {
  beforeEach(() => {
    vi.stubEnv("CAREER_PROFILE_DIRECTORY", path.join(process.cwd(), "profiles"));
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each(["production", "test"])("refuse profile and preference reads when NODE_ENV=%s", async (env) => {
    vi.stubEnv("NODE_ENV", env);
    const { careerProfiles, searchStrategies } = await routes();
    const responses = [
      await careerProfiles.GET(new Request(`http://localhost/api/career-profiles/${profileId}`), context()),
      await careerProfiles.GET(new Request(`http://localhost/api/career-profiles/${profileId}?format=markdown`), context()),
      await searchStrategies.GET(new Request(`http://localhost/api/search-strategies/${profileId}`), context()),
    ];
    for (const response of responses) {
      expect(response.status).toBe(501);
      const body = await response.text();
      expect(body).not.toContain(profileId);
      expect(JSON.parse(body)).toEqual({ error: expect.stringContaining("local development only") });
    }
  });

  it("still serve the synthetic profile and preferences in local development", async () => {
    vi.stubEnv("NODE_ENV", "development");
    const { careerProfiles, searchStrategies } = await routes();
    const profile = await careerProfiles.GET(new Request(`http://localhost/api/career-profiles/${profileId}`), context());
    expect(profile.status).toBe(200);
    expect(await profile.text()).toContain(profileId);
    const strategy = await searchStrategies.GET(new Request(`http://localhost/api/search-strategies/${profileId}`), context());
    expect(strategy.status).toBe(200);
    expect(await strategy.text()).toContain(profileId);
  });
});
