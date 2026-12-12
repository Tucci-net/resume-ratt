import type { Assessment } from "../job-discovery/assessment";
import type { RoleTaxonomy } from "../taxonomy/model";
import type { SearchProfile } from "../search-intelligence/model";
import type { ApplicationContext, ApplicationContextInput } from "./model";
import { ApplicationContextSchema } from "./model";

export class ApplicationContextInputError extends Error {}

export function createApplicationContext(
  input: ApplicationContextInput,
  taxonomy: RoleTaxonomy,
  searchProfile: Pick<SearchProfile, "version" | "taxonomyVersion">,
  assessment: Assessment,
  capturedAt: string,
): ApplicationContext {
  const { roleFamilyId, tags, ...classification } = input.classification;
  const roleFamily = roleFamilyId
    ? taxonomy.families.find((family) => family.id === roleFamilyId)
    : undefined;
  if (roleFamilyId && !roleFamily) {
    throw new ApplicationContextInputError("The selected role family is not in the current taxonomy.");
  }
  const taxonomyItems = {
    skill: taxonomy.skills,
    responsibility: taxonomy.responsibilities,
    industry: taxonomy.industries,
    tag: taxonomy.tags,
  };
  const resolvedTags = tags.map((tag) => {
    const item = taxonomyItems[tag.entityType].find((candidate) => candidate.id === tag.id);
    if (!item) {
      throw new ApplicationContextInputError(`The selected ${tag.entityType} tag is not in the current taxonomy.`);
    }
    return { ...tag, label: item.label };
  });
  return ApplicationContextSchema.parse({
    capturedAt,
    classification: {
      ...classification,
      ...(roleFamily ? { roleFamilyId: roleFamily.id, roleFamilyLabel: roleFamily.label } : {}),
      tags: resolvedTags,
    },
    referral: input.referral,
    applicationChannel: input.applicationChannel,
    assessmentSnapshot: {
      searchProfileVersion: searchProfile.version,
      taxonomyVersion: searchProfile.taxonomyVersion,
      assessment,
    },
  });
}
