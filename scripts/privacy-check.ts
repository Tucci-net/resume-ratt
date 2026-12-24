// Resume Ratt privacy guard. Run directly with Node (type stripping): `node scripts/privacy-check.ts`.
// Reports paths, line numbers, and categories only; matched values are never printed.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { parse as parseYaml } from "yaml";

export type PrivacyCategory =
  | "PRIVATE_PATH"
  | "PRIVATE_TERM"
  | "EMAIL"
  | "PHONE"
  | "USER_PATH"
  | "SECRET";

export type PrivacyFinding = { path: string; line?: number; category: PrivacyCategory; reason: string };

export const SYNTHETIC_PROFILE_ID = "profile-example";

const PUBLIC_PROFILE_PATHS = [
  "profiles/profile-example.md",
  "profiles/profile-example-job-sources.yaml",
  "profiles/profile-example/",
];

const WORKSPACE_STORE_FILES = new Set(["jobs.json", "research-handoffs.json", "job-requirements.json"]);

export function classifyPath(filePath: string): PrivacyFinding | null {
  const normalized = filePath.replace(/\\/g, "/").replace(/^\.\//, "");
  const segments = normalized.split("/");
  const base = segments[segments.length - 1] ?? normalized;
  const finding = (reason: string): PrivacyFinding => ({ path: normalized, category: "PRIVATE_PATH", reason });

  if (
    segments[0] === "profiles" &&
    !PUBLIC_PROFILE_PATHS.some((allowed) =>
      allowed.endsWith("/") ? normalized.startsWith(allowed) : normalized === allowed,
    )
  ) {
    return finding("Real career profiles, preferences, and job sources belong in the private workspace.");
  }
  if (segments.includes(".resume-ratt-data") || segments.includes("resume-ratt-private")) {
    return finding("Private workspace or application data.");
  }
  if (/^\.env(\..+)?$/.test(base) && base !== ".env.example") {
    return finding("Local environment configuration.");
  }
  if (segments[0]?.startsWith(".next")) return finding("Generated build or diagnostic output.");
  if (/^resume-ratt-(local-workspace|career-library).*\.(json|md)$/i.test(base) || /\.bundle$/i.test(base)) {
    return finding("Workspace backup or record export.");
  }
  if (WORKSPACE_STORE_FILES.has(base)) return finding("Local job, requirement, or research store.");
  return null;
}

const RESERVED_EMAIL_DOMAIN =
  /(^|\.)(example\.(com|org|net)|example|test|invalid|localhost)$|^users\.noreply\.github\.com$/i;
const EMAIL = /[A-Za-z0-9._%+-]+@((?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,})/g;
const PHONE = /(?<![\w.-])(?:\+?1[ .-]?)?\(?(\d{3})\)?[ .-](\d{3})[ .-](\d{4})(?![\w-])/g;
const USER_PATH =
  /(?:\b[A-Za-z]:[\\/]{1,2}Users[\\/]{1,2}|(?<![\w.])\/Users\/|(?<![\w.])\/home\/)([^\\/\s"'`<>$%{}*()]+)/g;
const PLACEHOLDER_USERS = new Set([
  "user", "username", "you", "me", "example", "runner", "name", "your-name", "yourname", "public", "default", "shared",
]);
const SECRET_PATTERNS = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\bgh[pousr]_[A-Za-z0-9]{36,}\b/,
  /\bgithub_pat_[A-Za-z0-9_]{40,}\b/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bsk-[A-Za-z0-9_-]{20,}\b/,
  /\bAIza[0-9A-Za-z_-]{35}\b/,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/,
  /(?:api[_-]?key|secret|token|passw(?:or)?d)["']?\s*[:=]\s*["'][A-Za-z0-9_\-+/=.]{16,}["']/i,
];

export function scanContent(filePath: string, text: string, privateTerms: readonly string[]): PrivacyFinding[] {
  const findings: PrivacyFinding[] = [];
  const terms = privateTerms.map((term) => term.toLowerCase());
  text.split(/\r?\n/).forEach((lineText, index) => {
    const line = index + 1;
    const add = (category: PrivacyCategory, reason: string) => {
      if (!findings.some((item) => item.line === line && item.category === category)) {
        findings.push({ path: filePath, line, category, reason });
      }
    };
    const lower = lineText.toLowerCase();
    if (terms.some((term) => lower.includes(term))) add("PRIVATE_TERM", "Matches a private identifier from your workspace.");
    for (const match of lineText.matchAll(EMAIL)) {
      const isUrlUserInfo = lineText[(match.index ?? 0) - 1] === ":";
      if (!isUrlUserInfo && !RESERVED_EMAIL_DOMAIN.test(match[1]!)) {
        add("EMAIL", "Email address outside reserved example domains.");
      }
    }
    for (const match of lineText.matchAll(PHONE)) {
      if (match[1] !== "555" && match[2] !== "555") add("PHONE", "Phone number outside the fictional 555 range.");
    }
    for (const match of lineText.matchAll(USER_PATH)) {
      if (!PLACEHOLDER_USERS.has(match[1]!.toLowerCase())) add("USER_PATH", "Filesystem path containing a real account name.");
    }
    if (SECRET_PATTERNS.some((pattern) => pattern.test(lineText))) add("SECRET", "Possible credential or private key.");
  });
  return findings;
}

function readEnvFile(file: string): Record<string, string> {
  if (!existsSync(file)) return {};
  const values: Record<string, string> = {};
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const match = /^\s*(CAREER_PROFILE_ID|CAREER_PROFILE_DIRECTORY|RESUME_RATT_PRIVATE_TERMS_FILE)\s*=\s*(.*?)\s*$/.exec(line);
    if (match) values[match[1]!] = match[2]!.replace(/^(["'])(.*)\1$/, "$2");
  }
  return values;
}

export function termsFromProfileMarkdown(markdown: string): string[] {
  const frontMatter = /^---\r?\n([\s\S]*?)\r?\n---/.exec(markdown)?.[1];
  if (!frontMatter) return [];
  const profile = parseYaml(frontMatter) as {
    profileId?: string;
    name?: string;
    locations?: {
      homeBase?: { postalCode?: string | number };
      additionalLocations?: Array<{ postalCode?: string | number }>;
    };
  };
  if (profile.profileId === SYNTHETIC_PROFILE_ID) return [];
  const terms: string[] = [];
  if (profile.name) {
    terms.push(profile.name);
    const parts = profile.name.split(/\s+/).filter((part) => part.replace(/\./g, "").length > 1);
    if (parts.length >= 2) terms.push(`${parts[0]} ${parts[parts.length - 1]}`);
  }
  const codes = [
    profile.locations?.homeBase?.postalCode,
    ...(profile.locations?.additionalLocations ?? []).map((item) => item.postalCode),
  ];
  for (const code of codes) if (code !== undefined && String(code).trim()) terms.push(String(code).trim());
  return terms;
}

export function termsFromTermsFile(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"));
}

export function loadPrivateTerms(
  root: string,
  env: Record<string, string | undefined> = process.env,
): { terms: string[]; sources: string[] } {
  const config = { ...readEnvFile(path.join(root, ".env")), ...readEnvFile(path.join(root, ".env.local")) };
  const pick = (key: string) => env[key]?.trim() || config[key];
  const terms: string[] = [];
  const sources: string[] = [];
  const profileId = pick("CAREER_PROFILE_ID");
  const directory = pick("CAREER_PROFILE_DIRECTORY") ?? path.join(root, "profiles");
  if (profileId && profileId !== SYNTHETIC_PROFILE_ID) {
    const file = path.join(directory, `${profileId}.md`);
    if (existsSync(file)) {
      terms.push(...termsFromProfileMarkdown(readFileSync(file, "utf8")));
      sources.push("private profile");
    }
  }
  const termsFiles = [pick("RESUME_RATT_PRIVATE_TERMS_FILE"), path.join(root, ".git", "info", "resume-ratt-private-terms")];
  for (const file of termsFiles) {
    if (file && existsSync(file)) {
      terms.push(...termsFromTermsFile(readFileSync(file, "utf8")));
      sources.push("private terms file");
    }
  }
  return { terms: [...new Set(terms.filter((term) => term.length >= 3))], sources };
}

function isBinary(buffer: Buffer): boolean {
  return buffer.subarray(0, 8000).includes(0);
}

function git(root: string, args: string[]): Buffer {
  return execFileSync("git", args, { cwd: root, maxBuffer: 512 * 1024 * 1024 });
}

export function scanFiles(files: Array<{ path: string; content: Buffer }>, terms: readonly string[]): PrivacyFinding[] {
  const findings: PrivacyFinding[] = [];
  for (const file of files) {
    const pathFinding = classifyPath(file.path);
    if (pathFinding) {
      findings.push(pathFinding);
      continue;
    }
    if (!isBinary(file.content)) findings.push(...scanContent(file.path, file.content.toString("utf8"), terms));
  }
  return findings;
}

const RESOLUTION: Record<PrivacyCategory, string> = {
  PRIVATE_PATH:
    "Unstage it (git restore --staged <path>) and keep it in your private workspace; publish only synthetic examples.",
  PRIVATE_TERM: "Replace the personal value with synthetic data (for example, Jordan Example or a reserved example value).",
  EMAIL: "Use a reserved domain such as example.com, .test, or .invalid.",
  PHONE: "Use a fictional 555 number, such as 503-555-0100.",
  USER_PATH: "Use a relative path, an environment variable, or a placeholder such as C:\\Users\\<user>.",
  SECRET: "Remove the value, keep it in .env.local, and rotate it if it was ever pushed.",
};

export function formatReport(findings: PrivacyFinding[], scanned: number, termSources: string[]): string {
  if (!findings.length) {
    return `Privacy check passed: ${scanned} file(s) scanned; private identifiers loaded from ${termSources.join(" and ") || "no private source"}.`;
  }
  const lines = [`Privacy check found ${findings.length} issue(s) in ${scanned} file(s). Values are not shown.`];
  for (const finding of findings) {
    lines.push(`  ${finding.path}${finding.line ? `:${finding.line}` : ""}  ${finding.category}  ${finding.reason}`);
  }
  lines.push("How to resolve:");
  for (const category of new Set(findings.map((finding) => finding.category))) {
    lines.push(`  ${category}: ${RESOLUTION[category]}`);
  }
  lines.push("See docs/privacy-and-workspace.md. Do not bypass this check to publish private workspace files.");
  return lines.join("\n");
}

function main(argv: string[]) {
  const root = git(process.cwd(), ["rev-parse", "--show-toplevel"]).toString().trim();
  const mode = argv.includes("--tree") ? "tree" : "staged";
  const { terms, sources } = loadPrivateTerms(root);
  const paths =
    mode === "staged"
      ? git(root, ["diff", "--cached", "--name-only", "-z", "--diff-filter=ACMR"]).toString().split("\0").filter(Boolean)
      : [
          ...git(root, ["ls-files", "-z"]).toString().split("\0"),
          ...git(root, ["ls-files", "-z", "--others", "--exclude-standard"]).toString().split("\0"),
        ].filter((file) => file && existsSync(path.join(root, file)));
  const files = paths.map((file) => ({
    path: file,
    content: mode === "staged" ? git(root, ["show", `:${file}`]) : readFileSync(path.join(root, file)),
  }));
  const findings = scanFiles(files, terms);
  if (!sources.length) {
    console.warn("Privacy check: no private profile or terms file found; only generic checks are active.");
  }
  const report = formatReport(findings, files.length, sources);
  if (findings.length) {
    console.error(report);
    process.exitCode = 1;
  } else {
    console.log(report);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main(process.argv.slice(2));
}
