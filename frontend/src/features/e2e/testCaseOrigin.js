const origins = {
  Requirement: ["AI từ Requirement", "purple"],
  UseCase: ["AI từ Use Case", "purple"],
  UserStory: ["AI từ User Story", "purple"],
  UserStoryAndWeb: ["AI từ User Story & Web", "purple"],
  SystemE2E: ["AI E2E từ Profile", "purple"],
  Manual: ["Thủ công", "slate"],
};

export function testCaseOrigin(item) {
  return Object.hasOwn(origins, item.generatedFrom) ? origins[item.generatedFrom] : ["Chưa ghi nhận", "amber"];
}
