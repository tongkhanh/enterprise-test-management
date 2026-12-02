const sourceTypes = {
  Requirement: "Requirement",
  UserStory: "User Story",
  UseCase: "Use Case",
};

const idOf = (value) => String(value?._id || value || "");

export function getTestCaseSource(item, documents) {
  const primary = item.primaryTestBasis;
  const basisType = primary?.basisType || (item.generatedFrom === "UserStoryAndWeb" ? "UserStory" : item.generatedFrom);
  if (!Object.hasOwn(sourceTypes, basisType)) return null;

  const directSource = basisType === "UserStory" ? item.userStory : basisType === "UseCase" ? item.e2e?.useCase : null;
  const sourceId = idOf(primary?.basisId || directSource);
  const record = documents.get(sourceId);
  const document = record || (typeof directSource === "object" && idOf(directSource) === sourceId ? directSource : null);
  const code = primary?.code || document?.requirementId || document?.code || document?.externalReference?.externalId;
  const title = primary?.title || document?.title || document?.name;
  return code || title ? { type: sourceTypes[basisType], code, title, documentId: record ? sourceId : "" } : null;
}
