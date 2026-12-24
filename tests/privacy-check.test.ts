import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  classifyPath,
  formatReport,
  loadPrivateTerms,
  scanContent,
  scanFiles,
} from "../scripts/privacy-check";

describe("privacy check", () => {
  it("blocks private workspace paths but allows synthetic examples", () => {
    for (const blocked of [
      "profiles/profile-someone.md",
      "profiles/profile-someone/search-preferences.md",
      "profiles/profile-someone-job-sources.yaml",
      ".resume-ratt-data/jobs.json",
      "data/applications/../resume-ratt-private/workspace/file.json",
      ".env.local",
      ".next-diagnostic-1/server/app.js",
      "resume-ratt-local-workspace-2026-01-01.json",
      "repo.bundle",
    ]) {
      expect(classifyPath(blocked)?.category, blocked).toBe("PRIVATE_PATH");
    }
    for (const allowed of [
      "profiles/profile-example.md",
      "profiles/profile-example/search-preferences.md",
      "profiles/profile-example-job-sources.yaml",
      ".env.example",
      "lib/job-discovery/repository.ts",
    ]) {
      expect(classifyPath(allowed), allowed).toBeNull();
    }
  });

  it("detects personal content without echoing values and allows reserved synthetic forms", () => {
    // Assembled at runtime so this source file does not itself trip the scanner.
    const at = "@";
    const text = [
      'name: "Casey Privateperson"',
      `contact: casey${at}realmail.io`,
      ["call 503", "867", "5309"].join("-"),
      ["C:", "Users", "casey", "resume"].join("\\"),
      `apiKey = "${"abcdefghijklmnop"}${"qrstuvwxyz123456"}"`,
      `Jordan Example <jordan${at}example.com>, 503-555-0100, (555) 123-4567`,
      `C:\\Users\\<user>\\resume-ratt-private and https://user:pass${at}boards.greenhouse.io/x`,
    ].join("\n");
    const findings = scanContent("fixture.md", text, ["Casey Privateperson"]);

    expect(findings.map(({ line, category }) => `${line}:${category}`)).toEqual([
      "1:PRIVATE_TERM",
      "2:EMAIL",
      "3:PHONE",
      "4:USER_PATH",
      "5:SECRET",
    ]);
    const report = formatReport(findings, 1, ["private profile"]);
    expect(report).toContain("fixture.md:2  EMAIL");
    expect(report).not.toMatch(/Privateperson|realmail|867|casey|abcdefghij/);
  });

  it("loads private terms from the configured private profile, never from the synthetic one", () => {
    const root = mkdtempSync(path.join(tmpdir(), "privacy-check-"));
    const profiles = path.join(root, "private-profiles");
    mkdirSync(profiles);
    writeFileSync(
      path.join(profiles, "profile-casey.md"),
      '---\nprofileId: profile-casey\nname: "Casey Q. Privateperson"\nlocations:\n  homeBase:\n    postalCode: "12345"\n---\nBody\n',
    );
    writeFileSync(
      path.join(root, ".env.local"),
      `CAREER_PROFILE_ID=profile-casey\nCAREER_PROFILE_DIRECTORY=${profiles.replace(/\\/g, "/")}\n`,
    );

    const { terms, sources } = loadPrivateTerms(root, {});
    expect(terms).toEqual(expect.arrayContaining(["Casey Q. Privateperson", "Casey Privateperson", "12345"]));
    expect(sources).toEqual(["private profile"]);
    expect(loadPrivateTerms(root, { CAREER_PROFILE_ID: "profile-example" }).terms).toEqual([]);
  });

  it("reports path findings once and skips binary content", () => {
    const findings = scanFiles(
      [
        { path: "profiles/profile-someone.md", content: Buffer.from("anything") },
        { path: "public/logo.png", content: Buffer.from([0, 1, 2, 64, 65]) },
      ],
      ["anything"],
    );
    expect(findings).toEqual([expect.objectContaining({ path: "profiles/profile-someone.md", category: "PRIVATE_PATH" })]);
  });
});
