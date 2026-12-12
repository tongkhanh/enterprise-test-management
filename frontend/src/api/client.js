import axios from "axios";
import { useAuthStore } from "@/store/authStore";

export const api = axios.create({
  baseURL: import.meta.env.VITE_API_BASE_URL || "http://localhost:5000/api/v1",
  timeout: 120_000,
  headers: { Accept: "application/json" },
});

api.interceptors.request.use((config) => {
  const token =
    useAuthStore.getState().token || localStorage.getItem("etms_token");
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

api.interceptors.response.use(
  (response) => response,
  async (error) => {
    // Download endpoints use responseType: 'blob'.  When the server returns a
    // JSON error Axios otherwise hides the useful reason inside that Blob.
    let data = error.response?.data;
    if (
      typeof Blob !== "undefined" &&
      data instanceof Blob &&
      data.type.includes("json")
    ) {
      try {
        data = JSON.parse(await data.text());
      } catch {
        // Preserve the original transport error if the error body is malformed.
      }
    }
    const message =
      data?.error ||
      data?.message ||
      (error.code === "ECONNABORTED"
        ? "Yêu cầu mất quá nhiều thời gian. Vui lòng thử lại."
        : error.message || "Không thể kết nối máy chủ.");
    const normalized = new Error(message);
    normalized.code = error.code;
    normalized.status = error.response?.status;
    normalized.details = data?.details;
    if (normalized.status === 401) {
      useAuthStore.getState().clearSession();
      if (!location.pathname.endsWith("/login"))
        location.assign("/studio/login");
    }
    return Promise.reject(normalized);
  },
);

const data = (response) => response.data.data;
const allPages = async (path, params = {}) => {
  const first = await api.get(path, { params: { ...params, page: 1, limit: 100 } });
  const rows = [...(first.data.data || [])];
  const pages = Math.max(1, Number(first.data.pagination?.pages || 1));
  if (pages > 1) {
    const remaining = await Promise.all(
      Array.from({ length: pages - 1 }, (_, index) => api.get(path, { params: { ...params, page: index + 2, limit: 100 } })),
    );
    remaining.forEach((response) => rows.push(...(response.data.data || [])));
  }
  return rows;
};
// Keep the normal payload shape intact while exposing the server's explicit
// quota-fallback marker to the E2E studio.  This is intentionally scoped to
// E2E generation endpoints so existing API consumers are unaffected.
const e2eData = (response) => {
  const result = response.data.data;
  if (response.data.fallback && result && typeof result === "object") {
    Object.defineProperty(result, "_e2eFallback", {
      value: true,
      enumerable: false,
    });
  }
  return result;
};
export const authApi = {
  register: (body) => api.post("/auth/register", body).then(data),
  login: (body) => api.post("/auth/login", body).then(data),
  me: () => api.get("/auth/me").then(data),
  logout: () => api.post("/auth/logout").then(data),
};
export const dashboardApi = {
  overview: (project = "") =>
    api
      .get(`/reports/overview${project ? `?project=${project}` : ""}`)
      .then(data),
};
export const workspaceApi = {
  workspaces: () => api.get("/workspaces?limit=100").then(data),
  createWorkspace: (body) => api.post("/workspaces", body).then(data),
  updateWorkspace: (id, body) =>
    api.patch(`/workspaces/${id}`, body).then(data),
  workspaceMemberships: (id) =>
    api.get(`/workspaces/${id}/memberships`).then(data),
  updateWorkspaceMembership: (workspace, membership, body) =>
    api
      .patch(`/workspaces/${workspace}/memberships/${membership}`, body)
      .then(data),
  removeWorkspaceMembership: (workspace, membership) =>
    api.delete(`/workspaces/${workspace}/memberships/${membership}`).then(data),
  workspaceInvitations: (id) =>
    api.get(`/workspaces/${id}/invitations`).then(data),
  inviteToWorkspace: (id, body) =>
    api.post(`/workspaces/${id}/invitations`, body).then(data),
  projects: () => api.get("/projects?limit=100").then(data),
  project: (id) => api.get(`/projects/${id}`).then(data),
  createProject: (body) => api.post("/projects", body).then(data),
  updateProject: (id, body) => api.patch(`/projects/${id}`, body).then(data),
  teams: (project = "", workspace = "") =>
    api
      .get("/teams", {
        params: {
          limit: 100,
          project: project || undefined,
          workspace: workspace || undefined,
        },
      })
      .then(data),
  createTeam: (body) => api.post("/teams", body).then(data),
  invitationTeams: (project) => allPages("/teams", { project, isArchived: false }),
  updateTeam: (id, body) => api.patch(`/teams/${id}`, body).then(data),
  archiveTeam: (id) => api.delete(`/teams/${id}`).then(data),
  linkTeamToProject: (project, team) =>
    api.post(`/projects/${project}/teams/${team}`).then(data),
  unlinkTeamFromProject: (project, team) =>
    api.delete(`/projects/${project}/teams/${team}`).then(data),
  memberships: (project) =>
    api.get(`/projects/${project}/memberships`).then(data),
  updateMembership: (project, membership, body) =>
    api
      .patch(`/projects/${project}/memberships/${membership}`, body)
      .then(data),
  removeMembership: (project, membership) =>
    api.delete(`/projects/${project}/memberships/${membership}`).then(data),
  invitations: (project) =>
    api.get(`/projects/${project}/invitations`).then(data),
  invite: (project, body) =>
    api.post(`/projects/${project}/invitations`, body).then(data),
  resendInvitation: (id) => api.post(`/invitations/${id}/resend`).then(data),
  cancelInvitation: (id) => api.delete(`/invitations/${id}`).then(data),
  integrations: (project = "") =>
    api
      .get(`/integrations?limit=100${project ? `&project=${project}` : ""}`)
      .then(data),
  createIntegration: (body) => api.post("/integrations", body).then(data),
  updateIntegration: (id, body) => api.patch(`/integrations/${id}`, body).then(data),
  testIntegration: (id) => api.post(`/integrations/${id}/test`).then(data),
  integrationLogs: (id) =>
    api.get(`/integrations/${id}/logs?limit=50`).then(data),
  rotateIntegrationWebhook: (id) =>
    api.post(`/integrations/${id}/webhook-secret/rotate`).then(data),
  deleteIntegration: (id) => api.delete(`/integrations/${id}`).then(data),
};
export const invitationApi = {
  get: (token) =>
    api.get(`/invitations/${encodeURIComponent(token)}/public`).then(data),
  accept: (token, body) =>
    api
      .post(`/invitations/${encodeURIComponent(token)}/accept`, body)
      .then(data),
  myPending: () => api.get("/my-invitations").then(data),
  acceptMine: (id) => api.post(`/my-invitations/${id}/accept`).then(data),
};
export const workspaceInvitationApi = {
  get: (token) =>
    api
      .get(`/workspace-invitations/${encodeURIComponent(token)}/public`)
      .then(data),
  accept: (token, body) =>
    api
      .post(`/workspace-invitations/${encodeURIComponent(token)}/accept`, body)
      .then(data),
  myPending: () => api.get("/my-workspace-invitations").then(data),
  acceptMine: (id) =>
    api.post(`/my-workspace-invitations/${id}/accept`).then(data),
};
export const bugApi = {
  list: (params = "limit=100") => api.get(`/bugs?${params}`).then(data),
  get: (id) => api.get(`/bugs/${id}`).then(data),
  create: (body) => api.post("/bugs", body).then(data),
  update: (id, body) => api.patch(`/bugs/${id}`, body).then(data),
  retest: (id, body) => api.post(`/bugs/${id}/retests`, body).then(data),
  analyzeRootCause: (id) => api.post(`/bugs/${id}/root-cause/analyze`).then(data),
  reviewRootCause: (id, body) => api.patch(`/bugs/${id}/root-cause/review`, body).then(data),
  comment: (id, body) => api.post(`/bugs/${id}/comments`, { body }).then(data),
  decide: (id, body) => api.patch(`/bugs/${id}/decision`, body).then(data),
};
export const gamificationApi = {
  leaderboard: (params = "period=all-time&limit=50") =>
    api.get(`/leaderboard?${params}`).then(data),
};
export const catalogApi = {
  projects: workspaceApi.projects,
  stories: (project, limit = 100) =>
    api.get(`/user-stories?project=${project}&limit=${limit}`).then(data),
  allStories: (project) => allPages("/user-stories", { project }),
  suites: (project) => api.get(`/test-suites?project=${project}`).then(data),
  members: (project) => api.get(`/projects/${project}/members`).then(data),
};
export const documentApi = {
  list: (storyId) => api.get(`/user-stories/${storyId}/documents`).then(data),
  upload: (storyId, file, onProgress) => {
    const body = new FormData();
    body.append("document", file);
    return api
      .post(`/user-stories/${storyId}/documents`, body, {
        timeout: 180_000,
        onUploadProgress: (event) =>
          onProgress?.(
            event.total ? Math.round((event.loaded * 100) / event.total) : 0,
          ),
      })
      .then(data);
  },
  preview: (id) => api.get(`/user-story-documents/${id}/preview`).then(data),
  download: (id) =>
    api.get(`/user-story-documents/${id}/download`, { responseType: "blob" }),
  reprocess: (id) =>
    api.post(`/user-story-documents/${id}/reprocess`).then(data),
  remove: (id) => api.delete(`/user-story-documents/${id}`).then(data),
};
export const agileApi = {
  planningSource: (project, testPlanId) =>
    api.get("/cycle-planning", { params: { project, testPlanId } }).then(data),
  suggestCyclePlan: (body) =>
    api.post("/cycle-planning/suggest", body).then(data),
  applyCyclePlan: (body) => api.post("/cycle-planning/apply", body).then(data),
  suggestCycleRoadmap: (body) => api.post("/cycle-planning/roadmap/suggest", body).then(data),
  applyCycleRoadmap: (body) => api.post("/cycle-planning/roadmap/apply", body).then(data),
  cycleProposals: (project, before) => api.get("/cycle-planning/proposals", { params: { project, before } }).then(data),
  cycleAppliedHistory: (project, before) => api.get("/cycle-planning/applied-history", { params: { project, before } }).then(data),
  cycleProposal: (project, id) => api.get(`/cycle-planning/proposals/${id}`, { params: { project } }).then(data),
  cycles: (project = "") =>
    api
      .get(`/cycles?limit=100${project ? `&project=${project}` : ""}`)
      .then(data),
  createCycle: (body) => api.post("/cycles", body).then(data),
  updateCycle: (id, body) => api.patch(`/cycles/${id}`, body).then(data),
  deleteCycle: (id) => api.delete(`/cycles/${id}`).then(data),
  deliveryCycles: (project = "") =>
    api.get(`/delivery-cycles${project ? `?project=${project}` : ""}`).then(data),
  configureDeliveryCycles: (body) => api.post("/delivery-cycles/configure", body).then(data),
  updateDeliveryCycle: (id, body) => api.patch(`/delivery-cycles/${id}`, body).then(data),
  labels: (project) =>
    api.get(`/labels?project=${project}&limit=100`).then(data),
  createLabel: (body) => api.post("/labels", body).then(data),
  updateLabel: (id, body) => api.patch(`/labels/${id}`, body).then(data),
  deleteLabel: (id) => api.delete(`/labels/${id}`).then(data),
  activity: (project) =>
    api.get(`/projects/${project}/activity?limit=100`).then(data),
};
export const aiApi = {
  suggestUserStory: (body) =>
    api.post("/ai/suggest-user-story", body).then(data),
  // Put the project in the query string as well: RBAC runs before multipart
  // fields are parsed, so it needs this value to resolve the workspace role.
  suggestUserStoryDocument: (projectId, file, documentKind = 'Requirement') => {
    const body = new FormData();
    body.append("projectId", projectId);
    body.append("documentKind", documentKind);
    body.append("document", file);
    return api
      .post(
        `/ai/suggest-user-story/document?project=${encodeURIComponent(projectId)}`,
        body,
        { timeout: 180_000 },
      )
      .then(data);
  },
  analyze: (body) => api.post("/ai/analyze-web-page", body).then(data),
  generate: (body) => api.post("/ai/generate-web-test-cases", body).then(data),
  suggestUserStoryGithub: (body) =>
    api.post("/ai/suggest-user-story/github", body).then(data),
  artifact: (url) =>
    api
      .get(url.replace(/^.*\/api\/v1/, ""), { responseType: "blob" })
      .then((response) => response.data),
};
export const e2eApi = {
  ensureDesignSuite: (profile, body) => api.post(`/system-profiles/${profile}/design-suite`, body).then(data),
  proposeDesignSuites: (profile, body) => api.post(`/system-profiles/${profile}/suite-proposal`, body, { timeout: 120000 }).then(data),
  applyDesignSuites: (profile, body) => api.post(`/system-profiles/${profile}/suite-assignment`, body).then(data),
  regroupTestCases: (profile, body) => api.post(`/system-profiles/${profile}/regroup-test-cases`, body).then(data),
  technicalReferences: (project, systemProfile = "") => api.get("/technical-references", { params: { project, systemProfile: systemProfile || undefined } }).then(data),
  uploadTechnicalReference: (project, systemProfile, reference, file) => {
    const body = new FormData();
    body.append("project", project);
    if (systemProfile) body.append("systemProfile", systemProfile);
    body.append("type", reference.type);
    body.append("title", reference.title || file.name);
    body.append("version", reference.version || "");
    body.append("document", file);
    return api.post("/technical-references/upload", body, { timeout: 180_000, headers: { "Content-Type": "multipart/form-data" } }).then(data);
  },
  createTechnicalReferenceLink: (body) => api.post("/technical-references/link", body).then(data),
  functionalGroups: (project) => api.get("/functional-groups", { params: { project } }).then(data),
  updateFunctionalGroups: (project, assignments) => api.patch("/functional-groups", { project, assignments }).then(data),
  requirements: (systemProfile) => api.get("/requirements", { params: { systemProfile } }).then(data),
  createRequirement: (body) => api.post("/requirements", body).then(data),
  updateRequirement: (id, body) => api.patch(`/requirements/${id}`, body).then(data),
  decideRequirement: (id, body) => api.patch(`/requirements/${id}/decision`, body).then(data),
  decideRequirementsBulk: async (body) => {
    const ids = [...new Set(body.ids)];
    const batchSize = 200;
    if (ids.length <= batchSize) return api.post('/requirements/bulk-decision', { ...body, ids }).then(data);
    const results = [];
    for (let offset = 0; offset < ids.length; offset += batchSize) {
      const batch = await api.post('/requirements/bulk-decision', { ...body, ids: ids.slice(offset, offset + batchSize) }).then(data);
      results.push(...batch.results);
    }
    const succeeded = results.filter((result) => result.success).length;
    return { results, summary: { requested: ids.length, succeeded, failed: results.length - succeeded } };
  },
  importBatches: (systemProfile, artifactType) => api.get('/document-import-batches', { params: { systemProfile, artifactType } }).then(data),
  importContext: (id) => api.get(`/document-import-batches/${id}/context`).then(data),
  rollbackImportBatch: (id) => api.post(`/document-import-batches/${id}/rollback`, {}).then(data),
  requirementSourceRevision: (id, file, confirmation) => {
    const body = new FormData();
    body.append("document", file);
    if (confirmation) {
      body.append("token", confirmation.token);
      body.append("fields", JSON.stringify(confirmation.fields));
    }
    return api.request({ url: `/requirements/${id}/source-revision`, method: confirmation ? "patch" : "post", data: body }).then(data);
  },
  batchRequirementSourceRevision: (profileId, documentType, file, selection) => {
    const body = new FormData();
    body.append("document", file);
    body.append("documentType", documentType);
    if (selection) body.append("selection", JSON.stringify(selection));
    return api.request({ url: `/system-profiles/${profileId}/requirement-source-revisions`, method: selection ? "patch" : "post", data: body }).then(data);
  },
  importRequirements: (systemProfile, source, file, scope = null, documentType = "Requirement", references = []) => {
    const body = new FormData();
    body.append("systemProfile", systemProfile);
    body.append("source", JSON.stringify(source));
    if (scope) body.append("scope", JSON.stringify(scope));
    body.append("documentType", documentType);
    if (references.length) body.append("references", JSON.stringify(references));
    body.append("document", file);
    return api.post("/requirements/import", body, { timeout: 180_000, headers: { "Content-Type": "multipart/form-data" } }).then(e2eData);
  },
  profiles: (project = "") =>
    api
      .get("/system-profiles", { params: { project: project || undefined } })
      .then(data),
    ensureProfile: async (project) => {
      try {
        return data(await api.post("/system-profiles/ensure", { project }));
      } catch (error) {
        // Older running servers do not have the convenience endpoint yet.
        // Create the same internal scope through the long-standing endpoint.
        if ((error.status || error.response?.status) !== 404) throw error;
        return data(await api.post("/system-profiles", {
          project,
          name: "Phạm vi kiểm thử",
          description: "Phạm vi kiểm thử được tạo tự động từ đề bài khách hàng.",
          mode: "SystemProfile",
        }));
      }
    },
  startWorkflowRun: (project, body = {}) =>
    api.post("/system-profiles/start-run", { project, ...body }).then(data),
  updateWorkflowProgress: (id, body) =>
    api.patch(`/system-profiles/${id}/progress`, body).then(data),
  confirmTestBasisSelection: (id, body) =>
    api.put(`/system-profiles/${id}/test-basis-selection`, body).then(data),
  finalizeDocumentation: (id) =>
    api.post(`/system-profiles/${id}/finalize-documentation`).then(data),
  createProfile: (body) => api.post("/system-profiles", body).then(data),
  updateProfile: (id, body) =>
    api.patch(`/system-profiles/${id}`, body).then(data),
  analyzeGithub: (body) =>
    api
      .post("/system-profiles/github-analyze", body, { timeout: 180_000 })
      .then(data),
  useCases: (project = "", systemProfile = "") =>
    api
      .get("/use-cases", {
        params: {
          project: project || undefined,
          systemProfile: systemProfile || undefined,
        },
      })
      .then(data),
  createUseCase: (body) => api.post("/use-cases", body).then(data),
  updateUseCase: (id, body) => api.patch(`/use-cases/${id}`, body).then(data),
  decideUseCase: (id, body) =>
    api.patch(`/use-cases/${id}/decision`, body).then(data),
  decideUseCasesBulk: (body) => api.post('/use-cases/bulk-decision', body).then(data),
  suggestUseCases: (profileId) =>
    api
      .post(
        `/system-profiles/${profileId}/suggest-use-cases`,
        {},
        { timeout: 180_000 },
      )
      .then(e2eData),
  importUseCasesDocument: (profileId, file, reference = "") => {
    const body = new FormData();
    if (reference) body.append("reference", reference);
    body.append("document", file);
    return api
      .post(`/system-profiles/${profileId}/import-use-cases`, body, {
        timeout: 180_000,
        headers: { "Content-Type": "multipart/form-data" },
      })
      .then(e2eData);
  },
  supplementUseCasesDocument: (profileId, file, targetUseCaseId = "") => {
    const body = new FormData();
    if (targetUseCaseId) body.append("targetUseCaseId", targetUseCaseId);
    body.append("document", file);
    return api.post(`/system-profiles/${profileId}/supplement-use-cases`, body, { timeout: 180_000, headers: { "Content-Type": "multipart/form-data" } }).then(e2eData);
  },
  applyUseCaseSupplement: (id, body) => api.post(`/use-cases/${id}/apply-supplement`, body).then(data),
  createUseCaseFromSupplement: (profileId, body) => api.post(`/system-profiles/${profileId}/create-use-case-from-supplement`, body).then(data),
  uploadRequirementImage: (requirementId, file) => {
    const body = new FormData();
    body.append("image", file);
    return api.post(`/requirements/${requirementId}/images`, body, { headers: { "Content-Type": "multipart/form-data" } }).then(data);
  },
  exportArtifact: (type, id, format) => {
    // Test Case is a tabular artifact, so it is always delivered as a real Excel workbook.
    const resolvedFormat = type === "test-case" ? "xlsx" : format;
    return api.get(`/e2e-artifacts/${type}/${id}/export`, {
      params: { format: resolvedFormat },
      responseType: "blob",
    });
  },
  generateStory: (useCaseId) =>
    api
      .post(`/use-cases/${useCaseId}/generate-story`, {}, { timeout: 180_000 })
      .then(e2eData),
  derivedTestBasis: (project, systemProfile = "") =>
    api.get("/derived-test-basis", { params: { project, systemProfile: systemProfile || undefined } }).then(data),
  generateDerivedTestBasis: (body) =>
    api.post("/derived-test-basis/generate", body, { timeout: body.documentMode === "Compilation" ? 720_000 : 180_000 }).then(e2eData),
  analyzeTestBasisSources: (body) => api.post("/derived-test-basis/analyze-sources", body, { timeout: 180_000 }).then(data),
  updateDerivedTestBasis: (id, body) => api.patch(`/derived-test-basis/${id}`, body).then(data),
  downloadDerivedTestBasis: (id, format = "docx") => api.get(`/derived-test-basis/${id}/download`, { params: { format }, responseType: "blob" }).then((response) => response.data),
  generateCases: (useCaseId, body) =>
    api
      .post(`/use-cases/${useCaseId}/generate-test-cases`, body, {
        timeout: 180_000,
      })
      .then(e2eData),
  generateCasesFromStory: (storyId, body) =>
    api
      .post(`/user-stories/${storyId}/generate-test-cases`, body, {
        timeout: 180_000,
      })
      .then(e2eData),
  generateCasesFromRequirement: (requirementId, body) =>
    api
      .post(`/requirements/${requirementId}/generate-test-cases`, body, {
        timeout: 180_000,
      })
      .then(e2eData),
};
export const requirementApi = {
  batchStorySourceRevision: (profileId, file, selection) => {
    const body = new FormData();
    body.append("document", file);
    if (selection) body.append("selection", JSON.stringify(selection));
    return api.request({ url: `/user-stories/source-revisions/${profileId}`, method: selection ? "patch" : "post", data: body }).then(data);
  },
  reviewStories: () => allPages("/user-stories"),
  pendingStories: () =>
    api
      .get("/user-stories?approvalStatus=PendingApproval&limit=100")
      .then(data),
  createStory: (body) => api.post("/user-stories", body).then(data),
  importStories: (body) => api.post("/user-stories/import-bulk", body, { timeout: 180_000 }).then(data),
  updateStory: (id, body) => api.patch(`/user-stories/${id}`, body).then(data),
  submitApproval: (id) =>
    api.post(`/user-stories/${id}/submit-approval`).then(data),
  submitApprovalsBulk: (body) =>
    api.post('/user-stories/bulk-submit-approval', body).then(data),
  decideApproval: (id, body) =>
    api.patch(`/user-stories/${id}/approval`, body).then(data),
  decideBusiness: (id, body) =>
    api.patch(`/user-stories/${id}/business-decision`, body).then(data),
  decideQaTestability: (id, body) =>
    api.patch(`/user-stories/${id}/qa-testability`, body).then(data),
};
export const testCaseApi = {
  create: (body) => api.post('/test-cases', body).then(data),
  get: (id) => api.get(`/test-cases/${id}`).then(data),
  list: (params = "limit=100") => api.get(`/test-cases?${params}`).then(data),
  listAll: (project) => allPages("/test-cases", { project }),
  exportMany: (testCaseIds, { systemProfileId, signal } = {}) =>
    api.post("/test-cases/export", { testCaseIds, systemProfileId }, { responseType: "blob", signal }),
  update: (id, body) => api.patch(`/test-cases/${id}`, body).then(data),
  reviews: (params = "") => api.get(`/review-requests?${params}`).then(data),
  reviewsAll: (reviewer) => allPages("/review-requests", { reviewer }),
  submitReview: (id, body) =>
    api.post(`/test-cases/${id}/review`, body).then(data),
  decide: (id, body) =>
    api.patch(`/review-requests/${id}/decision`, body).then(data),
};
export const testSuiteApi = {
  moveCases: (id, body) => api.post(`/test-suites/${id}/move-cases`, body).then(data),
  create: (body) => api.post("/test-suites", body).then(data),
  update: (id, body) => api.patch(`/test-suites/${id}`, body).then(data),
  remove: (id) => api.delete(`/test-suites/${id}`).then(data),
};
export const boardApi = {
  suiteHandoffs: (profile) => api.get(`/system-profiles/${profile}/suite-handoffs`).then(data),
  publishSuite: (profile, suite, token) => api.post(`/system-profiles/${profile}/suite-handoffs/${suite}`, { token }).then(data),
  get: ({ project, cycle, assignee = "", priority = "" }) =>
    api
      .get("/board-items", {
        params: {
          project,
          cycle,
          assignee: assignee || undefined,
          priority: priority || undefined,
        },
      })
      .then(data),
  item: (id) => api.get(`/board-items/${id}`).then(data),
  update: (id, body) => api.patch(`/board-items/${id}`, body).then(data),
  move: (id, body) => api.patch(`/board-items/${id}/move`, body).then(data),
  reorder: (body) => api.post("/board-items/reorder", body).then(data),
  createPlan: (body) => api.post("/board-items/create-plan", body).then(data),
};
export const automationLabApi = {
  dockerStatus: () => api.get("/automation-lab/docker-status").then(data),
  environments: (project) =>
    api.get("/test-environments", { params: { project } }).then(data),
  datasets: (project) =>
    api.get("/automation-datasets", { params: { project } }).then(data),
  fixtures: (project) =>
    api.get("/automation-fixtures", { params: { project } }).then(data),
  createEnvironment: (body) => api.post("/test-environments", body).then(data),
  updateEnvironment: (id, body) => api.patch(`/test-environments/${id}`, body).then(data),
  provision: (id) => api.post(`/test-environments/${id}/provision`).then(data),
  stop: (id) => api.post(`/test-environments/${id}/stop`).then(data),
  scripts: (project, options = {}) =>
    api.get("/automation-scripts", { params: { project, ...options } }).then(data),
  generateScript: (body) => api.post("/automation-scripts", body, { timeout: 90000 }).then(data),
  generateScriptsBulk: (body) => api.post('/automation-scripts/bulk-generate', body, { timeout: 300000 }).then(data),
  checkScriptInputs: (body) => api.post('/automation-scripts/check-inputs', body, { timeout: 300000 }).then(data),
  suiteInputs: (suite, environment) => api.get(`/automation-preparation/suites/${suite}`, { params: { environment } }).then(data),
  saveSuiteInputs: (suite, environment, fields) => api.put(`/automation-preparation/suites/${suite}`, { environment, fields }).then(data),
  saveSuiteCaseInputs: (suite, environment, testCase, fields) => api.put(`/automation-preparation/suites/${suite}/cases/${testCase}`, { environment, fields }).then(data),
  exportSuite: (suite, scripts) => api.post(`/automation-preparation/suites/${suite}/export`, { scripts }, { responseType: 'blob' }),
  preparationProfiles: (project) => api.get('/automation-preparation/profiles', { params: { project } }).then(data),
  createPreparationProfile: (body) => api.post('/automation-preparation/profiles', body).then(data),
  saveLoginProfile: (id, body) => api.put(`/test-environments/${id}/login-profile`, body).then(data),
  checkLoginProfile: (id, body) => api.post(`/test-environments/${id}/check-login`, body, { timeout: 90000 }).then(data),
  inspectLoginPage: (id, loginPath) => api.post(`/test-environments/${id}/inspect-login`, { loginPath }, { timeout: 90000 }).then(data),
  validateScriptsBulk: (body) => api.post('/automation-scripts/bulk-validate', body, { timeout: 300000 }).then(data),
  reviewScriptsBulk: (body) => api.patch('/automation-scripts/bulk-review', body).then(data),
  createBatch: (body) => api.post('/automation-batches', body).then(data),
  validateScript: (id, body = {}) =>
    api.post(`/automation-scripts/${id}/validate`, body).then(data),
  reviewScript: (id, body) =>
    api.patch(`/automation-scripts/${id}/review`, body).then(data),
  archiveScript: (id) => api.patch(`/automation-scripts/${id}/archive`).then(data),
  restoreScript: (id) => api.patch(`/automation-scripts/${id}/restore`).then(data),
  downloadScript: (id) =>
    api.get(`/automation-scripts/${id}/download`, { responseType: "blob" }),
  downloadEvidence: (url) =>
    api.get(url.replace(/^\/api\/v1/, ""), { responseType: "blob" }),
  githubRepos: (integrationId, params = {}) =>
    api.get(`/github/${integrationId}/repos`, { params }).then(data),
  githubBranches: (integrationId, owner, repo) =>
    api
      .get(`/github/${integrationId}/repos/${owner}/${repo}/branches`)
      .then(data),
  githubCommits: (integrationId, owner, repo, ref) =>
    api
      .get(`/github/${integrationId}/repos/${owner}/${repo}/commits`, {
        params: { sha: ref },
      })
      .then(data),
  githubPulls: (integrationId, owner, repo) =>
    api.get(`/github/${integrationId}/repos/${owner}/${repo}/pulls`).then(data),
  githubRuntimeFiles: (integrationId, owner, repo, ref) =>
    api
      .get(`/github/${integrationId}/repos/${owner}/${repo}/runtime-files`, {
        params: { ref },
      })
      .then(data),
  githubSourceFiles: (integrationId, owner, repo, ref, options = {}) =>
    api
      .get(`/github/${integrationId}/repos/${owner}/${repo}/source-files`, {
        params: { ref, ...options },
      })
      .then(data),
  environmentBuilds: (id) =>
    api.get(`/test-environments/${id}/builds`).then(data),
  cancelEnvironmentBuild: (id, buildId) =>
    api.post(`/test-environments/${id}/builds/${buildId}/cancel`).then(data),
  environmentSecrets: (id) =>
    api.get(`/test-environments/${id}/secrets`).then(data),
  upsertEnvironmentSecret: (id, body) =>
    api.post(`/test-environments/${id}/secrets`, body).then(data),
  deleteEnvironmentSecret: (id, secretId) =>
    api.delete(`/test-environments/${id}/secrets/${secretId}`).then(data),
  runs: (project) =>
    api.get("/automation-runs", { params: { project } }).then(data),
  desktopRunnerStatus: () => api.get('/desktop-runner/status').then(data),
  createRun: (body) => api.post("/automation-runs", body).then(data),
  createTrial: (id) => api.post(`/automation-scripts/${id}/trial`).then(data),
  cancelRun: (id) => api.post(`/automation-runs/${id}/cancel`).then(data),
  run: (id) => api.get(`/automation-runs/${id}`).then(data),
  runTestCase: (testCaseId, body) =>
    api.post(`/automation/run-test-case/${testCaseId}`, body).then(data),
  job: (id) => api.get(`/automation/jobs/${id}`).then(data),
};
export const issueApi = {
  list: (project) =>
    api.get("/agile-issues", { params: { project } }).then(data),
  create: (body) => api.post("/agile-issues", body).then(data),
  update: (id, body) => api.patch(`/agile-issues/${id}`, body).then(data),
  decide: (id, body) =>
    api.patch(`/agile-issues/${id}/decision`, body).then(data),
  generateFromPlan: (planId) =>
    api.post(`/test-plans/${planId}/generate-issues`).then(data),
};
export const executionApi = {
  planApprovals: () => api.get("/test-plans/approval-inbox").then(data),
  plans: (project, limit = 100) =>
    api.get("/test-plans", { params: { project, limit } }).then(data),
  allPlans: (project) => allPages("/test-plans", { project }),
  runs: (project) =>
    api.get("/test-runs", { params: { project, limit: 100 } }).then(data),
  run: (id) => api.get(`/test-runs/${id}`).then(data),
  executeScript: (id, body) =>
    api.post(`/test-executions/${id}/auto`, body).then(data),
  automationPreflight: (id, params) => api.get(`/test-executions/${id}/automation-preflight`, { params }).then(data),
  recordExecution: (id, body) =>
    api.patch(`/test-executions/${id}`, body).then(data),
  bugDraft: (id) => api.get(`/test-executions/${id}/bug-draft`).then(data),
  analyzeExecution: (id) => api.post(`/test-executions/${id}/root-cause/analyze`, {}, { timeout: 180000 }).then(data),
  reviewTriage: (id, body) => api.patch(`/test-executions/${id}/triage`, body).then(data),
  startManualBrowser: (id) => api.post(`/test-executions/${id}/manual-browser`).then(data),
  manualBrowserTicket: (id) => api.post(`/test-executions/${id}/manual-browser/ticket`).then(data),
  endManualBrowser: (id) => api.delete(`/test-executions/${id}/manual-browser`).then(data),
  manualBrowserInput: (id, events) => api.post(`/test-executions/${id}/manual-browser/input`, { events }).then(data),
  captureManualBrowser: (id) => api.post(`/test-executions/${id}/manual-browser/screenshot`).then(data),
  uploadExecutionEvidence: (id, files) => {
    const body = new FormData();
    Array.from(files || []).forEach((file) => body.append('evidence', file));
    return api.post(`/test-executions/${id}/evidence`, body, { timeout: 180_000, headers: { 'Content-Type': 'multipart/form-data' } }).then(data);
  },
  createPlan: (body) => api.post("/test-plans", body).then(data),
  updatePlan: (id, body) => api.patch(`/test-plans/${id}`, body).then(data),
  createRun: (body) => api.post("/test-runs", body).then(data),
  updateRun: (id, body) => api.patch(`/test-runs/${id}`, body).then(data),
  executeRun: (id, body = {}) =>
    api.post(`/test-runs/${id}/execute`, body).then(data),
  suggestPlanFromRequirements: (body, options = {}) =>
    api.post("/test-plans/suggest-from-requirements", body, { timeout: 180_000, ...options }).then(data),
  importPlanDocument: (project, systemProfile, file, { supplement = false, signal } = {}) => {
    const body = new FormData();
    body.append("project", project);
    body.append("systemProfile", systemProfile);
    body.append("document", file);
    if (supplement) body.append("mode", "supplement");
    return api.post("/test-plans/import-document", body, {
      signal, timeout: 180_000,
      ...(supplement ? { params: { mode: "supplement" } } : {}),
      headers: { "Content-Type": "multipart/form-data" },
    }).then(data);
  },
  suggestPlan: (body) => api.post("/test-plans/suggest", body).then(data),
  decidePlan: (id, body) =>
    api.patch(`/test-plans/${id}/decision`, body).then(data),
  exportPlan: (id, format) =>
    api.get(`/test-plans/${id}/export`, {
      params: { format },
      responseType: "blob",
    }),
  exportPlanPreview: (project, plan, format) =>
    api.post(
      "/test-plans/export-preview",
      { project, plan },
      { params: { format }, responseType: "blob" },
    ),
  reports: (project) =>
    api.get("/test-reports", { params: { project } }).then(data),
  suggestReport: (testRunId) =>
    api.post(`/test-runs/${testRunId}/reports/suggest`).then(data),
  decideReport: (id, body) =>
    api.patch(`/test-reports/${id}/decision`, body).then(data),
  exportReport: (id, format) =>
    api.get(`/test-reports/${id}/export`, {
      params: { format },
      responseType: "blob",
    }),
};
