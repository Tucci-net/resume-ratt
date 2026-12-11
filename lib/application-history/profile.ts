import { getDefaultCareerProfileId } from "../../config/career-profile";

export function getApplicationProfileId(): string | null {
  if (!process.env.CAREER_PROFILE_ID?.trim()) return null;
  return getDefaultCareerProfileId();
}
