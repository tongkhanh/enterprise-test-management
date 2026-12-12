import "./documentWorkflow.css";
import { testCaseOrigin } from "./testCaseOrigin";
import { getTestCaseSource } from "./testCaseSource";
import { documentGroup, FunctionalDocumentList, FunctionalGroupFilter, FunctionalGroupReview, inheritedGroupLabels, matchesFunctionalGroup, ProjectFunctionalGroupInput, useFunctionalGroups } from "./FunctionalGroups";
import derivedDocumentSections from "./derivedDocumentSections.json";
import { isReadyForBaseline } from "./requirementBaselineFeedback";
import { getTestBasisExcerpt, getTestBasisSections } from "./testBasisExcerpt";
import SourceEvidence from "./SourceEvidence";
import RequirementFileRevision, { BatchRequirementFileRevision, BatchUserStoryFileRevision } from "./RequirementFileRevision";
import { cloneElement, createContext, useContext, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowRight,
  BarChart3,
  Bot,
  Columns2,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  CheckCircle2,
  ClipboardCheck,
  FileCheck2,
  FileCode2,
  FileUp,
  Download,
  Layers3,
  ListChecks,
  Plus,
  Search,
  Server,
  Sparkles,
  RotateCcw,
  X,
} from "lucide-react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import {
  agileApi,
  aiApi,
  e2eApi,
  executionApi,
  requirementApi,
  testCaseApi,
} from "@/api/client";
import { Badge, Button, Card, Dialog, Input, Select, Textarea } from "@/components/ui";
import { PageHeader, SectionTitle } from "@/components/common/PageKit";
import { DocumentQualityBadge, DocumentQualityNotice } from "@/components/common/DocumentQuality";
import AutomationLabPage from "@/features/automation/AutomationLabPage";
import TestRunExecutionPanel from "./TestRunExecutionPanel";
import { flattenSuites, TestSuiteWorkspace } from "./TestSuiteWorkspace";
import SuiteHandoffPanel from "./SuiteHandoffPanel";

const statusTone = {
  Draft: "slate",
  PendingApproval: "amber",
  Approved: "green",
  Rejected: "red",
  Baselined: "green",
  NeedsReview: "amber",
  Changed: "amber",
  Retired: "red",
};

function ImportUndoButton({ profileId, artifactType, onDone }) {
  const batches = useQuery({ queryKey: ["document-import-batches", profileId, artifactType], queryFn: () => e2eApi.importBatches(profileId, artifactType), enabled: Boolean(profileId) });
  const latest = batches.data?.[0];
  const rollback = useMutation({
    mutationFn: () => e2eApi.rollbackImportBatch(latest._id),
    onSuccess: (result) => {
      toast.success(result.message || "Đã hoàn tác lần nhập.");
      batches.refetch();
      onDone?.();
    },
    onError: (error) => toast.error(error.message || "Không thể hoàn tác lần nhập."),
  });
  if (!latest) return null;
  const retainedStatus = artifactType === "UserStory" ? "Cancelled" : "Retired";
  return <Button size="sm" variant="outline" disabled={rollback.isPending} onClick={() => { if (window.confirm(`Hoàn tác lần nhập ${latest.fileName}? Bản nháp chưa được tham chiếu sẽ bị xóa; tài liệu đã liên kết sẽ chuyển sang ${retainedStatus} để giữ truy vết.`)) rollback.mutate(); }}><RotateCcw className="h-4 w-4" />{rollback.isPending ? "Đang hoàn tác…" : `Hoàn tác lần nhập · ${latest.artifactCount}`}</Button>;
}
const runtimeUrlForProfile = (profile) =>
  profile?.environment
    ? profile.environment.status === "Ready"
      ? profile.environment.targetUrl
      : ""
    : profile?.baseUrl || "";
const lines = (value = "") => String(value).split("\n").map((item) => item.trim()).filter(Boolean);
const workflowSteps = [
  ["requirement", "Nguồn & Test Basis"],
  ["plan", "Test Plan"],
  ["testcase", "Test Case"],
  ["suite", "Tổ chức Test Suite"],
  ["documents", "Hoàn tất & xuất file"],
];
const executionWorkspaceSteps = new Set(["agile", "runtime", "automation", "execution", "result"]);
const executionWorkspaceLabels = {
  agile: "Bàn giao Agile",
  runtime: "Môi trường chạy",
  automation: "Automation",
  execution: "Thực thi Test Run",
  result: "Kết quả & báo cáo",
};
const sourceTabs = [
  ["requirement", "Requirement"],
  ["usecase", "Use Case"],
  ["story", "User Story"],
];
const primaryStepId = (step) => ["requirement", "evidence", "usecase", "story", "derived"].includes(step) ? "requirement" : step === "review" ? "suite" : step;
const workflowStepLabel = (step) => workflowSteps.find(([id]) => id === primaryStepId(step))?.[1] || "Nguồn & Test Basis";

function uniqueTestBasis(items) {
  const seen = new Set();
  return items.filter((item) => {
    const id = String(item._id);
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

function getDerivationGuidance(requirementCount, useCaseCount, storyCount) {
  const total = requirementCount + useCaseCount + storyCount;
  if (!total) return { tone: "slate", title: "Chưa có nguồn được xác nhận", description: "AI chỉ tạo tài liệu dẫn xuất sau khi có ít nhất một Test Basis nguồn được xác nhận.", action: false };
  return { tone: "blue", title: "Workspace tài liệu AI dẫn xuất", description: "Tùy chọn: chọn nguồn cụ thể và định dạng đích. Kết quả không được tính là nguồn, không ảnh hưởng điều kiện sang Test Plan.", action: true, actionLabel: "Mở workspace AI" };
}

export default function QAWorkflow(props) {
  const navigate = useNavigate();
  const {
    activeStep,
    setActiveStep,
    activeProject,
    projects,
    setProject,
    currentProfile,
    profiles,
    startWorkflowRun,
    updateWorkflowProgress,
    selectProfile,
    updateProfile,
    environments,
    useCases,
    useCase,
    setUseCase,
    addUseCase,
    approveUseCase,
    currentStories: storyRecords,
    suites,
    createSuite,
    currentCases,
    plans,
    StoryDraftCard,
    TestCaseStep,
  } = props;
  const currentStories = uniqueTestBasis(storyRecords || []);
  const [caseTabOnEntry, setCaseTabOnEntry] = useState("generate");
  // One intake record accompanies the user until the document is normalized.
  // It prevents the same source/version from being re-entered on every screen.
  const [intake, setIntake] = useState(() => ({
    documentType: "Requirement",
    sourceSystem: "Customer",
    officialStatus: "NeedsConfirmation",
    title: "",
    provider: "",
    version: "",
    receivedAt: new Date().toISOString().slice(0, 10),
    externalId: "",
    reference: "",
    scopeLevel: "Feature",
    scopeName: "",
  }));
  const currentWorkflowStep = primaryStepId(activeStep);
  const executionWorkspace = executionWorkspaceSteps.has(activeStep);
  const workflowStepIndex = Math.max(0, workflowSteps.findIndex(([id]) => id === currentWorkflowStep));
  const testPlans = (plans.data || []).filter(
    (item) =>
      (item.kind || "TestPlan") === "TestPlan" &&
      (item.planLevel || "Feature") === "Feature" &&
      String(item.systemProfile?._id || item.systemProfile || "") ===
        String(currentProfile?._id || ""),
  );
  const approvedPlan = testPlans.find(
    (item) => item.approvalStatus === "Approved",
  );
  const designPlan = approvedPlan;
  const approvedCaseCount = currentCases.filter(
    (item) => item.status === "Approved",
  ).length;
  const scopedSuites = flattenSuites((props.projectSuites || suites).data || []).filter((suite) => !suite.systemProfile || String(suite.systemProfile._id || suite.systemProfile) === String(currentProfile?._id));
  const assignableSuiteIds = new Set(scopedSuites.filter((suite) => !suite.isDesignIntake).map((suite) => String(suite._id)));
  const assignedCaseCount = currentCases.filter((item) => item.status === "Approved" && assignableSuiteIds.has(String(item.testSuite?._id || item.testSuite))).length;
  const baselineRequirementCount = (props.requirements?.data || []).filter((item) => item.status === "Baselined").length;
  const approvedUseCaseCount = (useCases.data || []).filter((item) => item.status === "Approved" && item.origin !== "AIProfile").length;
  const approvedStoryCount = currentStories.filter((item) => item.approvalStatus === "Approved" && item.source !== "AI").length;
  const sourceUseCaseCount = (useCases.data || []).filter((item) => item.origin !== "AIProfile").length;
  const sourceStoryCount = currentStories.filter((item) => item.source !== "AI").length;
  const approvedTestBasisCount = baselineRequirementCount + approvedUseCaseCount + approvedStoryCount;
  const confirmedSelection = currentProfile?.workflow?.testBasisSelection;
  const selectedBasisCount = (confirmedSelection?.requirements?.length || 0) + (confirmedSelection?.useCases?.length || 0) + (confirmedSelection?.userStories?.length || 0);
  const hasApprovedTestBasis = Boolean(confirmedSelection?.confirmed && selectedBasisCount > 0);
  const reviewNeededCount = (props.requirements?.data || []).filter((item) => ["Draft", "NeedsReview", "Changed", "PendingApproval"].includes(item.status)).length
    + (useCases.data || []).filter((item) => ["Draft", "PendingApproval"].includes(item.status)).length
    + currentStories.filter((item) => ["Draft", "PendingApproval"].includes(item.approvalStatus)).length;
  const derivationGuidance = getDerivationGuidance(baselineRequirementCount, approvedUseCaseCount, approvedStoryCount);
  const openTestBasisLibrary = (type, imported = []) => navigate(`/documents?${new URLSearchParams({ project: String(activeProject || ""), profile: String(currentProfile?._id || ""), type }).toString()}`, { state: { groupReviewIds: imported.map((item) => item._id) } });
  const stepStatus = {
    requirement: baselineRequirementCount ? `${baselineRequirementCount} đã Baseline` : "",
    evidence: currentProfile?.repository?.fullName ? "Đã phân tích" : "Tuỳ chọn",
    usecase: (useCases.data || []).some((item) => item.status === "Approved" && item.origin !== "AIProfile")
      ? "Có mục đã duyệt"
      : "",
    story: currentStories.some((item) => item.approvalStatus === "Approved" && item.source !== "AI")
      ? "Có mục đã duyệt"
      : "",
    plan: approvedPlan ? "Đã duyệt" : "",
    testcase: currentCases.length ? "Đã có Test Case" : "",
    review: currentCases.some((item) => item.status === "Approved")
      ? "Có mục đã duyệt"
      : "",
    agile:
      approvedPlan && approvedCaseCount
        ? `${approvedCaseCount} case sẵn sàng vào Backlog`
        : "",
    runtime: currentProfile?.environment?.status === "Ready" ? "Sẵn sàng" : "",
  };
  const workflowStepStatus = {
    requirement: approvedTestBasisCount ? `${approvedTestBasisCount} Test Basis đã duyệt${hasApprovedTestBasis ? " · đã xác nhận phạm vi" : " · chờ xác nhận phạm vi"}` : "",
    plan: testPlans.length ? `${testPlans.length} Test Plan đã lưu` : "",
    testcase: currentCases.length ? `${currentCases.length} Test Case đã lưu` : "",
    suite: assignedCaseCount ? `${assignedCaseCount} Test Case đã phân Suite` : "",
    documents: approvedCaseCount ? "Sẵn sàng xuất file" : "",
  };
  const artifactStepCounts = {
    requirement: props.requirements?.data?.length || 0,
    evidence: currentProfile?.repository?.fullName ? 1 : 0,
    usecase: sourceUseCaseCount,
    story: sourceStoryCount,
    plan: testPlans.length,
    suite: suites.data?.length || 0,
    testcase: currentCases.length,
  };
  const savedDocumentCount = Object.entries(artifactStepCounts).filter(([id]) => !["evidence", "suite"].includes(id)).reduce((total, [, count]) => total + count, 0);
  const content = {
    evidence: (
      <TechnicalEvidenceStep
        profile={currentProfile}
        github={props.github}
        integrations={props.integrations}
        git={props.git}
        setGit={props.setGit}
        analyzeGithub={props.analyzeGithub}
        activeProject={activeProject}
        GitHubForm={props.GitHubForm}
        requirements={props.requirements}
        updateProfile={updateProfile}
        onNext={() => setActiveStep("requirement")}
      />
    ),
    usecase: (
      <UseCaseStep
        useCase={useCase}
        profile={currentProfile}
        setUseCase={setUseCase}
        addUseCase={addUseCase}
        approveUseCase={approveUseCase}
        useCases={useCases}
        requirements={props.requirements}
        canContinue={hasApprovedTestBasis}
        onStored={(imported) => openTestBasisLibrary("Use Case", imported)}
        onNext={() => setActiveStep("plan")}
      />
    ),
    story: (
      <UserStoryStep
        project={activeProject}
        profile={currentProfile}
        intake={intake}
        useCases={useCases}
        requirements={props.requirements}
        stories={currentStories}
        StoryDraftCard={StoryDraftCard}
        user={props.user}
        updateStory={props.updateStory}
        submitStory={props.submitStory}
        qaReviewStory={props.qaReviewStory}
        download={props.download}
        canContinue={hasApprovedTestBasis}
        onStored={(imported) => openTestBasisLibrary("User Story", imported)}
        onNext={() => setActiveStep("plan")}
      />
    ),
    derived: (
      <DerivedDocumentsStep
        key={`${activeProject}:${currentProfile?._id || ""}`}
        project={activeProject}
        profile={currentProfile}
        requirements={props.requirements}
        useCases={useCases}
        stories={currentStories}
        onUseCasesStored={() => openTestBasisLibrary("Use Case")}
        onStoryStored={() => openTestBasisLibrary("User Story")}
      />
    ),
    plan: (
      <TestPlanningDocumentEditor
        key={`${activeProject}:${currentProfile?._id}`}
        setActiveStep={setActiveStep}
        activeProject={activeProject}
        profile={currentProfile}
        stories={currentStories}
        items={testPlans}
        requirements={props.requirements?.data || []}
        useCases={useCases.data || []}
        onNext={() => setActiveStep("testcase")}
      />
    ),
    suite: designPlan && currentProfile ? (
      <Card className="document-stage p-5">
        <div className="document-stage-title"><SectionTitle title="Tổ chức Test Suite" description="Nhóm các Test Case đã duyệt trước khi bàn giao Suite lên Test Board." /></div>
        <TestSuiteWorkspace key={currentProfile._id} suites={scopedSuites} cases={currentCases}
          profileId={currentProfile._id} designPlan={designPlan} onReviewCases={() => { setCaseTabOnEntry("saved"); setActiveStep("testcase"); }} />
        <div className="mt-5 flex justify-end">
          <Button disabled={!approvedCaseCount} onClick={() => setActiveStep("documents")}>Hoàn tất & xuất file <ArrowRight className="h-4 w-4" /></Button>
        </div>
      </Card>
    ) : <Blocked title="Cần Test Plan đã duyệt" description="Duyệt Test Plan và các Test Case trước khi phân Suite." onClick={() => setActiveStep("plan")} />,
    testcase: designPlan ? (
      <>
        <TestCaseStep
          {...props}
          initialCaseTab={caseTabOnEntry}
          currentStories={currentStories}
          requirements={props.requirements}
          designPlan={designPlan}
        />
        <Button
          variant="outline"
          disabled={!approvedCaseCount}
          onClick={() => setActiveStep("suite")}
        >
          Tổ chức Test Suite <ArrowRight className="h-4 w-4" />
        </Button>
      </>
    ) : (
      <Blocked
        title="Cần tạo bản nháp Test Plan"
        description="Test Plan cần xác định phạm vi và cách tiếp cận trước khi thiết kế Test Case; có thể review và duyệt song song sau đó."
        onClick={() => setActiveStep("plan")}
      />
    ),
    agile: (
      <AgileHandoffStep
        project={activeProject}
        plan={approvedPlan}
        cases={currentCases}
        setActiveStep={setActiveStep}
      />
    ),
    runtime: (
      <RuntimeBindingStep
        key={currentProfile?._id}
        profile={currentProfile}
        environments={environments}
        project={activeProject}
        requestedEnvironment={props.requestedEnvironment}
        updateProfile={updateProfile}
        run={props.requestedRun}
        onBound={() => { if (props.requestedRun) setActiveStep("execution"); }}
      />
    ),
    automation: (
      <AutomationStep profile={currentProfile} project={activeProject} run={props.requestedRun} />
    ),
    execution: (
      <ExecutionStep
        key={activeProject}
        setActiveStep={setActiveStep}
        project={activeProject}
        profile={currentProfile}
        cases={currentCases}
        plans={plans}
        requestedRun={props.requestedRun}
      />
    ),
    result: (
      <Overview
        title="Results & Triage"
        description="Kiểm tra kết quả và evidence, xác nhận QA verdict, phân loại nguyên nhân và ghi Bug trước khi đánh giá hoàn tất hoặc tạo báo cáo."
        action="Mở Results & Triage"
        to={`/results?project=${activeProject}`}
      />
    ),
    documents: (
      <>
      <DocumentRegister
        project={activeProject}
        profile={currentProfile}
        profiles={profiles.data || []}
        requirements={props.requirements?.data || []}
        useCases={useCases.data || []}
        stories={currentStories}
        plans={testPlans}
        suites={suites.data || []}
        cases={currentCases}
        setActiveStep={setActiveStep}
        onResolveGap={(item) => {
          props.setCaseTarget?.({
            requirementId: item.type === "Requirement" ? String(item.id) : "",
            storyId: item.type === "UserStory" ? String(item.id) : "",
            useCaseId: item.type === "UseCase" ? String(item.id) : "",
            suiteId: "",
          });
          setActiveStep("testcase");
        }}
      />
      <DocumentExports useCases={useCases.data || []} stories={currentStories} plans={testPlans} cases={currentCases} download={props.download} />
      </>
    ),
  };
  const requirementContent = (
      <RequirementStep
        profile={currentProfile}
        requirements={props.requirements}
        draft={currentProfile?.workflow?.drafts?.requirement}
        onDraftSave={(data) => updateWorkflowProgress.mutate({ lastStep: "requirement", draft: { step: "requirement", data } })}
        onDraftClear={() => updateWorkflowProgress.mutate({ draft: { step: "requirement", data: null } })}
        intake={intake}
        setIntake={setIntake}
        evidenceContent={content.evidence}
        alternateContent={["UserStory", "UseCase"].includes(intake.documentType) ? cloneElement(content[{ UserStory: "story", UseCase: "usecase" }[intake.documentType]], { intakeOnly: true, reference: intake.reference }) : null}
        canContinue={hasApprovedTestBasis}
        onStored={(imported) => openTestBasisLibrary("Requirement", imported)}
        onNext={() => setActiveStep("plan")}
      />
  );

  return (
    <div className={`e2e-workflow space-y-5 pb-8 ${executionWorkspace ? "" : "document-workflow"}`}>
      {executionWorkspace ? <header className="flex flex-wrap items-center justify-between gap-x-8 gap-y-4 rounded-2xl border border-indigo-700 bg-gradient-to-br from-slate-950 via-indigo-950 to-violet-800 px-5 py-5 text-white shadow-lg shadow-indigo-900/15 sm:px-6">
        <div className="flex min-w-0 items-center gap-3">
          <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl border border-indigo-300/40 bg-indigo-400/25 text-indigo-100">
            <ClipboardCheck aria-hidden="true" className="h-5 w-5" />
          </span>
          <h1 className="text-xl font-bold tracking-tight sm:text-2xl">{executionWorkspaceLabels[activeStep]}</h1>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <div className="w-full min-w-0 sm:w-56">
            <label className="mb-1 block text-xs font-semibold text-indigo-100" htmlFor="execution-project">Project đang xem</label>
            <Select id="execution-project" className="border-indigo-300 bg-indigo-100 font-bold text-indigo-950 hover:bg-indigo-200 focus:ring-indigo-300 [&>option]:bg-indigo-100 dark:border-indigo-500 dark:bg-indigo-900 dark:text-indigo-50 dark:[&>option]:bg-indigo-900" value={activeProject}
              disabled={projects.isPending || !(projects.data || []).length}
              onChange={(event) => {
                const nextProject = event.target.value;
                if (nextProject && nextProject !== activeProject) {
                  navigate({ pathname: "/test-execution", search: "?" + new URLSearchParams({ project: nextProject, step: activeStep }).toString() });
                }
              }}>
              <option value="" disabled>{projects.isPending ? "Đang tải Project…" : projects.isError ? "Không tải được Project" : "Chọn Project"}</option>
              {(projects.data || []).map((item) => <option key={item._id} value={item._id}>{item.key ? `${item.key} · ` : ""}{item.name}</option>)}
            </Select>
          </div>
          <Button variant="outline" className="border-indigo-300/50 bg-indigo-900 text-white hover:bg-indigo-800 dark:border-indigo-400/50 dark:bg-indigo-900 dark:text-white" asChild><Link to={`/board?project=${activeProject}`}>Quay lại Test Board</Link></Button>
          <Button variant="outline" className="border-indigo-300/50 bg-indigo-900 text-white hover:bg-indigo-800 dark:border-indigo-400/50 dark:bg-indigo-900 dark:text-white" asChild><Link to={`/ai-generator?${new URLSearchParams({ project: String(activeProject || ""), profile: String(currentProfile?._id || ""), step: "documents" }).toString()}`}><FileCheck2 className="h-4 w-4" />Tài liệu nguồn</Link></Button>
        </div>
      </header> : <PageHeader eyebrow="QA delivery workflow" title="Luồng E2E theo quy trình QA"
        description="Chọn đúng mục tiêu cho lần làm việc này. Mọi tài liệu được lưu độc lập, nên bạn có thể dừng và quay lại bất cứ lúc nào."
        actions={currentProfile && <Button variant="outline" asChild><Link to={`/documents?${new URLSearchParams({ project: String(activeProject || ""), profile: String(currentProfile._id || "") }).toString()}`}><FileCheck2 className="h-4 w-4" />Mở thư viện tài liệu</Link></Button>}
      />}
      {!executionWorkspace && <WorkflowRunPanel
        profile={currentProfile}
        profiles={profiles.data || []}
        liveCounts={{ requirements: props.requirements?.data?.length || 0, useCases: sourceUseCaseCount, stories: sourceStoryCount, plans: testPlans.length, suites: suites.data?.length || 0, testCases: currentCases.length }}
        selectProfile={selectProfile}
        setActiveStep={setActiveStep}
        startWorkflowRun={startWorkflowRun}
        updateWorkflowProgress={updateWorkflowProgress}
        currentStep={currentWorkflowStep}
      />}
      {!executionWorkspace && <Card className="document-stage overflow-hidden border-slate-200 shadow-sm dark:border-slate-700">
        <div className="flex flex-col gap-3 border-b border-slate-200 px-5 py-4 dark:border-slate-700 sm:flex-row sm:items-end sm:justify-between">
          <div className="w-full sm:max-w-sm">
            <label className="label" htmlFor="workflow-project">
              Project
            </label>
            <Select
              id="workflow-project"
              value={activeProject}
              onChange={(event) => {
                setProject(event.target.value);
                setActiveStep("requirement");
              }}
            >
              <option value="">Chọn Project</option>
              {(projects.data || []).map((item) => (
                <option key={item._id} value={item._id}>
                  {item.key} · {item.name}
                </option>
              ))}
            </Select>
          </div>
          <div className="text-right text-xs text-slate-600 dark:text-slate-300">
            <p className="font-semibold text-slate-800 dark:text-white">Bước {workflowStepIndex + 1}/{workflowSteps.length} · {workflowStepLabel(activeStep)}</p>
            <p className="mt-1">Flow hiện tại dừng sau khi Test Case được duyệt và xuất file.</p>
          </div>
        </div>
        <nav
          aria-label="Quy trình thiết kế kiểm thử"
          className="grid grid-cols-1 gap-2 p-4 sm:grid-cols-2 xl:grid-cols-5"
        >
          {workflowSteps.map(([id, label], position) => {
            const active = currentWorkflowStep === id;
            const completed = Boolean(workflowStepStatus[id]);
            const blocked = (id === "plan" && !hasApprovedTestBasis) || (id === "testcase" && !approvedPlan) || (id === "suite" && !approvedCaseCount) || (id === "documents" && !approvedCaseCount);
            const hasSavedStop = Boolean(currentProfile?.workflow?.lastPausedStep);
            const stoppedHere = hasSavedStop && primaryStepId(currentProfile.workflow.lastPausedStep) === id;
            return <div key={id} className="relative min-w-0">
              <button type="button" aria-current={active ? "step" : undefined} onClick={() => setActiveStep(id)} className={`flex h-full w-full min-w-0 items-center gap-3 rounded-xl border px-3 py-3 ${stoppedHere || (active && !hasSavedStop) ? "pr-24" : "pr-3"} text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-600 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-slate-900 ${active ? completed ? "border-emerald-700 bg-emerald-600 text-white shadow-md ring-2 ring-violet-200 dark:border-emerald-500 dark:bg-emerald-700 dark:ring-violet-950" : "border-violet-700 bg-violet-700 text-white shadow-md dark:border-violet-500 dark:bg-violet-700" : completed ? "border-emerald-200 bg-emerald-50 text-emerald-900 hover:border-emerald-400 dark:border-emerald-900 dark:bg-emerald-950/20 dark:text-emerald-200" : "border-indigo-200 bg-indigo-50/80 text-slate-800 hover:border-violet-400 hover:bg-violet-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800"}`}>
                <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-full text-xs font-bold ${active ? "bg-white/20" : completed ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300" : "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200"}`}>{completed ? <CheckCircle2 className="h-4 w-4" /> : position + 1}</span>
                <span className="min-w-0"><span className="text-sm font-bold">{label}</span><span className={`mt-0.5 block text-[11px] ${active ? completed ? "text-emerald-50" : "text-violet-100" : "text-slate-500 dark:text-slate-400"}`}>{active ? completed ? workflowStepStatus[id] : "Đang thực hiện" : blocked ? id === "plan" ? "Cần xác nhận Test Basis Selection" : id === "testcase" ? "Cần Test Plan đã duyệt" : id === "review" ? "Cần Test Case nháp" : "Cần Test Case đã duyệt" : workflowStepStatus[id] || "Chưa có dữ liệu"}</span></span>
              </button>
              {(stoppedHere || (active && !hasSavedStop)) && <button type="button" title={stoppedHere ? "Đây là mốc làm việc đã lưu gần nhất" : "Lưu bước đang mở làm mốc để lần sau tiếp tục"} disabled={updateWorkflowProgress.isPending || stoppedHere} onClick={(event) => { event.stopPropagation(); updateWorkflowProgress.mutate({ status: "Paused", lastStep: id }); }} className={`absolute right-2 top-2 rounded-full border px-2 py-1 text-[9px] font-bold shadow-sm transition ${stoppedHere ? "cursor-default border-amber-400 bg-amber-100 text-amber-900" : "border-white/40 bg-white/15 text-white hover:bg-white/25"}`}>{stoppedHere ? "Đã dừng ở đây" : "Dừng ở đây"}</button>}
            </div>;
          })}
        </nav>
        <div className="border-t border-slate-200 px-4 py-3 dark:border-slate-700">
          <div className="flex flex-wrap items-center justify-between gap-3"><div><p className="text-xs font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-300">{workflowStepLabel(activeStep)}</p><p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{savedDocumentCount} tài liệu đã lưu trong đợt này. Bản đang nhập dở được tự động khôi phục.</p></div><Button variant="outline" onClick={() => setActiveStep("documents")}><FileCheck2 className="h-4 w-4" /> Thư viện tài liệu <span className="rounded-full bg-violet-100 px-2 py-0.5 text-xs text-violet-700 dark:bg-violet-950 dark:text-violet-200">{savedDocumentCount}</span></Button></div>
          {currentWorkflowStep === "requirement" && <div className="mt-4 space-y-4">
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2"><div><p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">Chọn loại Test Basis</p><p className="mt-1 text-xs text-slate-500">Requirement, Use Case và User Story là ba đầu vào ngang hàng. Dự án chỉ cần ít nhất một loại đã được xác nhận.</p></div><Badge tone="blue">Ít nhất 1 loại</Badge></div>
              <nav aria-label="Loại Test Basis nguồn" className="mt-3 flex flex-wrap gap-2">{sourceTabs.map(([id, label]) => <button key={id} type="button" aria-current={activeStep === id ? "page" : undefined} onClick={() => setActiveStep(id)} className={`inline-flex min-h-10 items-center rounded-lg border px-3 py-2 text-sm font-semibold transition ${activeStep === id ? "border-violet-600 bg-violet-50 text-violet-800 dark:border-violet-400 dark:bg-violet-950/40 dark:text-violet-200" : "border-slate-200 text-slate-600 hover:border-violet-300 dark:border-slate-700 dark:text-slate-300"}`}>{label}{stepStatus[id] && <span className="ml-1 text-xs font-medium text-emerald-700 dark:text-emerald-300">· {stepStatus[id]}</span>}</button>)}</nav>
            </div>
            {approvedTestBasisCount > 0 && <TestBasisSelectionGate key={currentProfile?._id} profile={currentProfile} requirements={(props.requirements?.data || []).filter((item) => item.status === "Baselined")} useCases={(useCases.data || []).filter((item) => item.status === "Approved" && item.origin !== "AIProfile")} stories={currentStories.filter((item) => item.approvalStatus === "Approved" && item.source !== "AI")} onConfirmed={() => profiles.refetch()} />}
            <div className="grid gap-3 xl:grid-cols-2">
              <section className={`rounded-xl border p-4 ${hasApprovedTestBasis ? "border-emerald-200 bg-emerald-50 dark:border-emerald-900 dark:bg-emerald-950/20" : "border-amber-200 bg-amber-50 dark:border-amber-900 dark:bg-amber-950/20"}`}><div className="flex flex-wrap items-center justify-between gap-3"><div className="flex min-w-0 items-start gap-3">{hasApprovedTestBasis ? <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" /> : <ClipboardCheck className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />}<div><p className="text-sm font-bold">{hasApprovedTestBasis ? "Đã sẵn sàng sang Test Plan" : reviewNeededCount ? `${reviewNeededCount} bản nháp cần được rà soát` : "Chưa có Test Basis được xác nhận"}</p><p className="mt-1 text-xs leading-5 text-slate-600 dark:text-slate-300">{hasApprovedTestBasis ? `${approvedTestBasisCount} tài liệu đã được xác nhận. Rà soát không phải bước riêng; chỉ mở Thư viện khi còn bản nháp cần sửa hoặc duyệt.` : approvedTestBasisCount ? "Chọn tài liệu ở mục Xác nhận Test Basis và lưu phạm vi để mở Test Plan." : reviewNeededCount ? "Mở Thư viện tài liệu, kiểm tra nội dung rồi gửi duyệt hoặc Baseline. Sau đó chọn và xác nhận phạm vi Test Basis." : "Hãy tự nhập hoặc tải lên một Requirement, Use Case hay User Story."}</p>{reviewNeededCount > 0 && hasApprovedTestBasis && <p className="mt-1 text-[11px] font-semibold text-amber-700 dark:text-amber-300">Ngoài ra còn {reviewNeededCount} bản nháp chưa được xác nhận.</p>}</div></div><div className="flex flex-wrap gap-2">{reviewNeededCount > 0 && <Button size="sm" variant="outline" onClick={() => setActiveStep("documents")}><FileCheck2 className="h-4 w-4" />Mở Thư viện để rà soát</Button>}{hasApprovedTestBasis && <Button size="sm" onClick={() => setActiveStep("plan")}>Tiếp tục Test Plan <ArrowRight className="h-4 w-4" /></Button>}</div></div></section>
              <section className={`rounded-xl border p-4 ${activeStep === "derived" ? "border-violet-400 bg-violet-50 ring-2 ring-violet-100 dark:border-violet-700 dark:bg-violet-950/30 dark:ring-violet-950" : "border-sky-200 bg-sky-50/60 dark:border-sky-900 dark:bg-sky-950/20"}`}><div className="flex flex-wrap items-center justify-between gap-3"><div className="min-w-0 flex-1"><div className="flex items-center gap-2"><Layers3 className="h-5 w-5 shrink-0 text-sky-700 dark:text-sky-300" /><p className="text-sm font-bold">Gợi ý AI <span className="font-medium text-sky-700 dark:text-sky-300">· Không bắt buộc</span></p></div><p className="mt-1 text-xs font-semibold text-slate-700 dark:text-slate-200">{derivationGuidance.title}</p><p className="mt-1 text-xs leading-5 text-slate-600 dark:text-slate-300">{derivationGuidance.description}</p></div>{derivationGuidance.action && <Button size="sm" variant={activeStep === "derived" ? "default" : "outline"} onClick={() => setActiveStep("derived")}>{derivationGuidance.actionLabel}</Button>}</div></section>
            </div>
          </div>}
        </div>
      </Card>}
      {executionWorkspace && (
        <nav aria-label="Khu vực thực thi" className="grid grid-cols-2 gap-2 rounded-xl border border-indigo-200 bg-indigo-100/80 p-2 dark:border-indigo-800 dark:bg-indigo-950 sm:flex sm:flex-wrap">
          {[["runtime", "Môi trường", Server], ["automation", "Tự động hóa", Bot], ["execution", "Test Run", ListChecks], ["result", "Báo cáo", BarChart3]].map(([id, label, Icon]) => (
            <button key={id} type="button" aria-current={activeStep === id ? "page" : undefined} onClick={() => setActiveStep(id)}
              className={`flex min-h-10 items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-600 ${activeStep === id ? "bg-violet-700 text-white shadow-sm dark:bg-violet-500 dark:text-slate-950" : "text-indigo-950 hover:bg-indigo-200 dark:text-indigo-100 dark:hover:bg-indigo-900"}`}>
              <Icon aria-hidden="true" className="h-4 w-4 shrink-0" />{label}
            </button>
          ))}
        </nav>
      )}
      {activeStep === "documents" || currentProfile || activeStep === "requirement" ||
      (activeStep === "execution" && (props.requestedRun || (executionWorkspace && activeProject))) ? (
        activeStep === "requirement" ? requirementContent : content[activeStep === "review" ? "suite" : activeStep]
      ) : (
        <Blocked
          title="Cần chọn System Profile"
          description="Chọn hoặc tạo Profile trước khi bắt đầu Use Case; chưa cần môi trường chạy."
          onClick={() => setActiveStep("requirement")}
        />
      )}
    </div>
  );
}

function TestBasisSelectionGate({ profile, requirements, useCases, stories, onConfirmed }) {
  const saved = profile?.workflow?.testBasisSelection;
  const [changes, setChanges] = useState({});
  const sources = { requirements, stories, useCases };
  const savedSources = { requirements: saved?.requirements, stories: saved?.userStories, useCases: saved?.useCases };
  const hasSavedSelection = saved?.confirmed || Object.values(savedSources).some((ids) => ids?.length);
  const groups = Object.entries(sources).map(([kind, items]) => {
    const savedIds = new Set((savedSources[kind] || []).map((item) => String(item?._id || item)));
    const original = items.filter((item) => !hasSavedSelection || savedIds.has(String(item._id)));
    const originalIds = new Set(original.map((item) => String(item._id)));
    const selected = items.filter((item) => changes[kind]?.[String(item._id)] ?? originalIds.has(String(item._id)));
    const changed = original.length !== selected.length || selected.some((item) => !originalIds.has(String(item._id)));
    return { kind, items, selected, changed };
  });
  const selectedIds = Object.fromEntries(groups.map(({ kind, selected }) => [kind, selected.map((item) => item._id)]));
  const selectedCount = groups.reduce((count, group) => count + group.selected.length, 0);
  const availableCount = groups.reduce((count, group) => count + group.items.length, 0);
  const hasChanges = groups.some((group) => group.changed);
  const setGroupSelection = (kind, ids, checked) => setChanges((current) => ({
    ...current,
    [kind]: { ...current[kind], ...Object.fromEntries(ids.map((id) => [String(id), checked])) },
  }));
  const confirm = useMutation({
    mutationFn: () => e2eApi.confirmTestBasisSelection(profile._id, {
      requirements: selectedIds.requirements,
      useCases: selectedIds.useCases,
      userStories: selectedIds.stories,
      scopeSummary: saved?.scopeSummary || "",
      conflicts: saved?.conflicts || [],
      gaps: saved?.gaps || [],
    }),
    onSuccess: async () => {
      toast.success("Đã xác nhận phạm vi Test Basis cho Test Plan.");
      const result = await onConfirmed?.();
      if (!result?.isError) setChanges({});
    },
    onError: (error) => toast.error(error.message || "Không thể xác nhận Test Basis."),
  });
  return (
    <details className="group/gate rounded-xl border border-indigo-200 bg-indigo-50 p-4 dark:border-indigo-900 dark:bg-indigo-950/25" open={!saved?.confirmed}>
      <summary className="flex cursor-pointer list-none flex-wrap items-center gap-2 text-indigo-950 dark:text-indigo-100 [&::-webkit-details-marker]:hidden">
        <ChevronRight aria-hidden="true" className="h-4 w-4 shrink-0 group-open/gate:rotate-90" />
        <span className="flex-1 text-base font-bold">Xác nhận Test Basis dùng cho đợt này</span>
        {saved?.confirmed && (hasChanges ? <Badge tone="amber">Chưa lưu thay đổi</Badge> : <Badge tone="green">Đã xác nhận</Badge>)}
        <span className="rounded-full bg-indigo-100 px-3 py-1 text-sm font-bold tabular-nums dark:bg-indigo-900/60" aria-live="polite">{selectedCount}/{availableCount} tài liệu đã chọn</span>
      </summary>
      <p className="mt-2 text-xs text-slate-600 dark:text-slate-300">Mở từng nhóm để chọn tài liệu nguồn dùng cho Test Plan.</p>
      <fieldset disabled={confirm.isPending} className="mt-3 grid min-w-0 gap-2">
        <legend className="sr-only">Tài liệu trong phạm vi Test Basis</legend>
        {groups.map(({ kind, items }) => (
          <TestBasisScopeGroup
            key={kind}
            kind={kind}
            items={items}
            selectedIds={selectedIds[kind]}
            onToggle={(id, checked) => setGroupSelection(kind, [id], checked)}
            onSelectAll={() => setGroupSelection(kind, items.map((item) => item._id), true)}
            onClear={() => setGroupSelection(kind, items.map((item) => item._id), false)}
          />
        ))}
      </fieldset>
      {saved?.scopeSummary && <p className="mt-3 whitespace-pre-wrap break-words text-xs text-slate-600 dark:text-slate-300"><strong>Ghi chú phạm vi đã lưu</strong> · {saved.scopeSummary}</p>}
      {!!saved?.conflicts?.some((item) => ["High", "Critical"].includes(item.severity) && !item.resolution) && <p className="mt-2 text-xs font-semibold text-rose-700 dark:text-rose-300">Còn xung đột High/Critical chưa được xử lý; chưa thể xác nhận.</p>}
      <div className="mt-3 flex justify-end">
        <Button type="button" disabled={!profile?._id || !selectedCount || confirm.isPending} onClick={() => confirm.mutate()}>
          <ClipboardCheck aria-hidden="true" className="h-4 w-4" />
          {confirm.isPending ? "Đang xác nhận…" : "Xác nhận phạm vi Test Basis"}
        </Button>
      </div>
    </details>
  );
}

function WorkflowRunPanel({ profile, profiles, liveCounts, selectProfile, setActiveStep, startWorkflowRun, updateWorkflowProgress, currentStep }) {
  const workflow = profile?.workflow || {};
  const summary = profile?.workflowSummary || {};
  const counts = { ...(summary.artifactCounts || {}), ...(liveCounts || {}) };
  const status = workflow.status || "Active";
  const lastStep = workflow.lastStep || "requirement";
  const lastStepLabel = workflowStepLabel(lastStep);
  const statusLabel = { Active: "Đang thực hiện", Paused: "Tạm dừng", Completed: "Đã hoàn tất" }[status] || status;
  const tone = status === "Active" ? "green" : status === "Completed" ? "blue" : "amber";
  const startNewRun = () => {
    if (window.confirm("Bắt đầu một đợt mới từ bước Nguồn & Test Basis? Đợt hiện tại và toàn bộ tài liệu đã sinh sẽ được giữ nguyên để tra cứu.")) startWorkflowRun.mutate();
  };
  if (!profile) return null;
  return <Card className="border-violet-200 bg-gradient-to-r from-violet-50 via-white to-sky-50 p-5 dark:border-violet-900 dark:from-violet-950/30 dark:via-slate-900 dark:to-sky-950/20">
    <div className="flex flex-col gap-4 xl:flex-row xl:items-start xl:justify-between">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2"><span className="text-xs font-bold uppercase tracking-wide text-violet-700 dark:text-violet-300">Đợt tạo tài liệu</span><Badge tone={tone}>{statusLabel}</Badge></div>
        <div className="mt-2 flex flex-col gap-3 lg:flex-row lg:items-center">
          <Select className="max-w-xl" value={profile._id} onChange={(event) => selectProfile(event.target.value)} aria-label="Chọn đợt tạo tài liệu">
            {profiles.map((item, index) => <option key={item._id} value={item._id}>{`#${item.workflow?.runNumber || profiles.length - index} · ${item.name} · ${formatDocumentDate(item.workflow?.startedAt || item.createdAt)}`}</option>)}
          </Select>
          <p className="text-sm text-slate-600 dark:text-slate-300">{status === "Paused" ? "Đã dừng ở" : "Đang ở"} <strong className="text-slate-900 dark:text-white">{lastStepLabel}</strong> · Hoạt động {formatDocumentDate(summary.latestActivityAt || workflow.lastActivityAt || profile.updatedAt)}</p>
        </div>
        <div className="mt-4 grid gap-2 sm:grid-cols-3 lg:grid-cols-6">
          {[["Requirement", counts.requirements], ["Use Case", counts.useCases], ["User Story", counts.stories], ["Test Plan", counts.plans], ["Test Case", counts.testCases]].map(([label, value]) => <div key={label} className="rounded-lg border border-white bg-white/80 px-3 py-2 shadow-sm dark:border-slate-700 dark:bg-slate-900/70"><p className="text-lg font-bold">{value || 0}</p><p className="text-[11px] text-slate-500">{label}</p></div>)}
        </div>
      </div>
      <div className="flex shrink-0 flex-wrap gap-2">
        {status !== "Active" && <Button variant="outline" disabled={updateWorkflowProgress.isPending} onClick={() => { setActiveStep(lastStep); updateWorkflowProgress.mutate({ status: "Active", lastStep }); }}>Tiếp tục từ {lastStepLabel}</Button>}
        {status === "Active" && <Button variant="outline" disabled={updateWorkflowProgress.isPending} onClick={() => updateWorkflowProgress.mutate({ status: "Paused", lastStep: currentStep || lastStep })}>Dừng ở đây</Button>}
        <Button disabled={startWorkflowRun.isPending} onClick={startNewRun}>{startWorkflowRun.isPending ? "Đang tạo…" : "Bắt đầu đợt mới"}</Button>
      </div>
    </div>
    <p className="mt-3 text-xs text-slate-500">Mỗi đợt là một phạm vi độc lập. Bắt đầu đợt mới không xoá, ghi đè hay trộn tài liệu của đợt cũ.</p>
  </Card>;
}

function RequirementStep({ profile, requirements, intake, setIntake, draft, onDraftSave, onDraftClear, onNext, onStored, canContinue, alternateContent, evidenceContent }) {
  const blank = () => ({ requirementId: "", title: "", functionalGroup: "", type: "Functional", priority: "Medium", release: "", description: "", objective: "", actors: "", inScope: "", outOfScope: "", businessRules: "", acceptanceCriteria: "", nonFunctionalRequirements: "", risks: "", assumptions: "", dependencies: "", testDataRequirements: "", dataRestrictions: "", source: { type: "ManualCustomerBrief", title: "", provider: "", receivedAt: new Date().toISOString().slice(0, 10), version: "", reference: "", section: "" } });
  const [form, setForm] = useState(() => ({ ...blank(), ...(draft?.form || {}) }));
  const [mode, setMode] = useState("modern");
  const [referenceImages, setReferenceImages] = useState([]);
  const draftSnapshot = useRef({ form, intake });
  draftSnapshot.current = { form, intake };
  const update = (key, value) => setForm((current) => ({ ...current, [key]: value }));
  const updateIntake = (key, value) => setIntake((current) => ({ ...current, [key]: value, ...(key === "documentType" ? { reference: "" } : {}) }));
  useEffect(() => {
    setForm({ ...blank(), ...(draft?.form || {}) });
    if (draft?.intake) setIntake((current) => ({ ...current, ...draft.intake }));
  }, [profile?._id]);
  useEffect(() => {
    const hasDraftContent = Boolean(form.title || form.description || form.objective || intake.title || intake.provider || intake.scopeName);
    if (!profile?._id || !hasDraftContent) return undefined;
    const timer = window.setTimeout(() => onDraftSave?.({ form, intake, savedAt: new Date().toISOString() }), 900);
    return () => window.clearTimeout(timer);
  }, [form, intake, profile?._id]);
  useEffect(() => () => {
    const snapshot = draftSnapshot.current;
    const hasDraftContent = Boolean(snapshot.form.title || snapshot.form.description || snapshot.form.objective || snapshot.intake.title || snapshot.intake.provider || snapshot.intake.scopeName);
    if (hasDraftContent) onDraftSave?.({ ...snapshot, savedAt: new Date().toISOString() });
  }, [profile?._id]);
  const mutation = useMutation({
    mutationFn: async () => {
      const created = await e2eApi.createRequirement({ ...form, type: intake.documentType === "ChangeRequest" ? "ChangeRequest" : form.type, source, scope: { level: intake.scopeLevel, name: intake.scopeName }, systemProfile: profile._id, actors: lines(form.actors), inScope: lines(form.inScope), outOfScope: lines(form.outOfScope), businessRules: lines(form.businessRules), acceptanceCriteria: lines(form.acceptanceCriteria), nonFunctionalRequirements: lines(form.nonFunctionalRequirements), risks: lines(form.risks), assumptions: lines(form.assumptions), dependencies: lines(form.dependencies), testDataRequirements: lines(form.testDataRequirements), dataRestrictions: lines(form.dataRestrictions) });
      await Promise.all(referenceImages.map(({ file }) => e2eApi.uploadRequirementImage(created._id, file)));
      return created;
    },
    onSuccess: () => { toast.success(referenceImages.length ? "Đã lưu Requirement và đính kèm ảnh tham chiếu." : "Đã lưu Requirement nháp từ đề bài khách hàng."); setForm(blank()); setReferenceImages([]); onDraftClear?.(); requirements.refetch(); onStored?.(); },
    onError: (error) => toast.error(error.message),
  });
  const importDocument = useMutation({
    mutationFn: (file) => {
      return e2eApi.importRequirements(profile._id, { ...source, type: "CustomerDocument" }, file, { level: intake.scopeLevel, name: intake.scopeName }, intake.documentType, []);
    },
    onSuccess: (result) => { toast.success(result.message || "Đã trích xuất Requirement nháp; hãy rà soát trước khi Baseline."); requirements.refetch(); onStored?.(result.requirements || []); },
    onError: (error) => toast.error(error.message),
  });
  const decide = useMutation({
    mutationFn: ({ id, decision }) => e2eApi.decideRequirement(id, { decision }),
    onSuccess: () => { toast.success("Đã cập nhật trạng thái Requirement."); requirements.refetch(); },
    onError: (error) => toast.error(error.message),
  });
  if (!profile) return <Blocked title="Đang chuẩn bị phạm vi kiểm thử" description="Hệ thống đang tạo không gian liên kết tài liệu cho Project này; bạn không cần cấu hình trước." />;
  const items = requirements.data || [];
  const baselined = items.filter((item) => item.status === "Baselined");
  const source = { ...form.source, title: intake.title, provider: intake.provider, receivedAt: intake.receivedAt, version: intake.version, reference: intake.reference };
  const scopeReady = intake.scopeLevel === "System" || intake.scopeName.trim();
  const canSave = form.title && form.description && form.objective && lines(form.actors).length && lines(form.inScope).length && lines(form.acceptanceCriteria).length && source.title.trim() && source.receivedAt && scopeReady;
  if (mode === "modern") return <ModernRequirementEditor {...{ profile, intake, updateIntake, form, update, source, canSave, mutation, importDocument, items, baselined, decide, onNext, canContinue, alternateContent, evidenceContent, referenceImages, setReferenceImages, draft }} onImportRollback={() => requirements.refetch()} />;
  return <Card className="p-5 sm:p-6">
    <SectionTitle title="Nhập nguồn yêu cầu" description="Chọn loại đầu vào để nhập ngay tại đây. Yêu cầu mô tả hành vi mong đợi. URL kiểm thử, thiết kế giao diện và mã nguồn giúp đối chiếu khi thiết kế hoặc chạy test." />
    <section className="mt-5 rounded-xl border border-violet-200 bg-violet-50/40 p-4 dark:border-violet-900 dark:bg-violet-950/20">
      <p className="text-sm font-semibold">1. Phân loại và xác nhận nguồn</p>
      <div className="mt-3 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        <Field label="Loại đầu vào *"><Select value={intake.documentType} onChange={(event) => updateIntake("documentType", event.target.value)}><option value="Requirement">Requirement / BRD / SRS / PRD</option><option value="UserStory">User Story / Product Backlog</option><option value="UseCase">Use Case / quy trình nghiệp vụ</option><option value="ChangeRequest">Change Request / đặc tả sửa lỗi</option></Select></Field>
        {["Requirement", "ChangeRequest"].includes(intake.documentType) && <>
        <Field label="Nguồn từ đâu? *"><Select value={intake.sourceSystem} onChange={(event) => updateIntake("sourceSystem", event.target.value)}>{["Customer", "ProductOwner", "Jira", "AzureDevOps", "Internal", "GitHub"].map((item) => <option key={item}>{item}</option>)}</Select></Field>
        <Field label="Trạng thái nguồn *"><Select value={intake.officialStatus} onChange={(event) => updateIntake("officialStatus", event.target.value)}><option value="Official">Nguồn chính thức</option><option value="NeedsConfirmation">Cần Business Owner xác nhận</option></Select></Field>
        <Field label="Ngày nhận *"><Input type="date" value={intake.receivedAt} onChange={(event) => updateIntake("receivedAt", event.target.value)} /></Field>
        <Field label="Tên tài liệu / ticket *"><Input value={intake.title} onChange={(event) => updateIntake("title", event.target.value)} placeholder="BRD thanh toán / PROJ-123" /></Field>
        <Field label="Người/đơn vị cung cấp (tùy chọn)"><Input list="requirement-provider-suggestions" value={intake.provider} onChange={(event) => updateIntake("provider", event.target.value)} placeholder="Chọn gợi ý hoặc nhập tự do" /><datalist id="requirement-provider-suggestions"><option value="Khách hàng" /><option value="Business Owner" /><option value="Đội nội bộ" /><option value="Đối tác bên ngoài" /></datalist></Field>
        <Field label="Phiên bản"><Input value={intake.version} onChange={(event) => updateIntake("version", event.target.value)} placeholder="v1.0" /></Field>
        <Field label="External ID / liên kết"><Input value={intake.externalId || intake.reference} onChange={(event) => { updateIntake("externalId", event.target.value); updateIntake("reference", event.target.value); }} placeholder="JIRA-123 hoặc URL" /></Field>
        </>}
      </div>
    </section>
    {alternateContent || <>
    <div className="mt-6 border-t border-slate-200 pt-5 dark:border-slate-700"><p className="text-sm font-semibold">2. Chuẩn hóa Requirement</p><p className="mt-1 text-xs text-slate-500">Chỉ dùng phần này khi loại đầu vào bên trên là BRD, SRS, PRD, email hoặc yêu cầu khách hàng.</p></div>
    <div className="mt-5 grid gap-3 md:grid-cols-2">
      <button type="button" onClick={() => setMode("manual")} className={`rounded-xl border p-4 text-left ${mode === "manual" ? "border-violet-600 bg-violet-50 ring-1 ring-violet-600 dark:bg-violet-950/30" : "border-slate-200 dark:border-slate-700"}`}><p className="font-semibold">Nhập đề bài / yêu cầu khách hàng</p><p className="mt-1 text-xs text-slate-600 dark:text-slate-300">Dùng cho email, họp, ticket hoặc trao đổi trực tiếp có thể truy vết.</p></button>
      <button type="button" onClick={() => setMode("document")} className={`rounded-xl border p-4 text-left ${mode === "document" ? "border-violet-600 bg-violet-50 ring-1 ring-violet-600 dark:bg-violet-950/30" : "border-slate-200 dark:border-slate-700"}`}><p className="font-semibold">Tải đề bài khách hàng</p><p className="mt-1 text-xs text-slate-600 dark:text-slate-300">PDF, DOC hoặc DOCX; AI trích xuất Requirement nháp để bạn xác nhận.</p></button>
    </div>
    {mode === "document" ? <div className="mt-5 rounded-xl border border-dashed border-violet-300 bg-violet-50/50 p-5 dark:border-violet-900 dark:bg-violet-950/20"><p className="font-semibold">Tải đề bài khách hàng</p><p className="mt-1 text-xs leading-5 text-slate-600 dark:text-slate-300">Điền tên nguồn và ngày nhận trước. Hệ thống chỉ tạo bản nháp, không tự Baseline Requirement.</p><label className="mt-4 inline-flex h-10 cursor-pointer items-center rounded-lg bg-violet-600 px-4 text-sm font-semibold text-white"><FileUp className="mr-2 h-4 w-4" />{importDocument.isPending ? "Đang trích xuất…" : "Chọn PDF, DOC hoặc DOCX"}<input className="hidden" type="file" accept=".pdf,.doc,.docx" disabled={!source.title.trim() || !source.receivedAt || importDocument.isPending} onChange={(event) => { const file = event.target.files?.[0]; if (file) importDocument.mutate(file); event.target.value = ""; }} /></label></div> : <div className="mt-5 space-y-4 rounded-xl border border-slate-200 p-4 dark:border-slate-700"><div className="grid gap-4 md:grid-cols-2"><Field label="Requirement ID"><Input value={form.requirementId} onChange={(e) => update("requirementId", e.target.value)} placeholder="REQ-ORDER-001 (để trống để tự sinh)" /></Field><Field label="Release / version áp dụng"><Input value={form.release} onChange={(e) => update("release", e.target.value)} placeholder="Release 1.2" /></Field><ProjectFunctionalGroupInput project={profile.project?._id || profile.project} value={form.functionalGroup} onChange={(value) => update("functionalGroup", value)} /><Field label="Tiêu đề yêu cầu *"><Input value={form.title} onChange={(e) => update("title", e.target.value)} placeholder="Customer đặt đơn hàng" /></Field><Field label="Loại / ưu tiên"><div className="grid grid-cols-2 gap-2"><Select value={form.type} onChange={(e) => update("type", e.target.value)}>{["Functional", "NonFunctional", "BusinessRule", "Integration"].map((item) => <option key={item}>{item}</option>)}</Select><Select value={form.priority} onChange={(e) => update("priority", e.target.value)}>{["Critical", "High", "Medium", "Low"].map((item) => <option key={item}>{item}</option>)}</Select></div></Field></div><Field label="Mô tả yêu cầu *"><Textarea rows={3} value={form.description} onChange={(e) => update("description", e.target.value)} placeholder="Hệ thống phải…" /></Field><Field label="Mục tiêu nghiệp vụ *"><Textarea rows={2} value={form.objective} onChange={(e) => update("objective", e.target.value)} placeholder="Giá trị/kết quả khách hàng mong đợi…" /></Field><div className="grid gap-4 md:grid-cols-2"><Field label="Actor / role * · mỗi dòng một mục"><Textarea rows={3} value={form.actors} onChange={(e) => update("actors", e.target.value)} placeholder="Customer" /></Field><Field label="Phạm vi trong kiểm thử * · mỗi dòng một mục"><Textarea rows={3} value={form.inScope} onChange={(e) => update("inScope", e.target.value)} placeholder="Đặt hàng\nThanh toán" /></Field><Field label="Acceptance Criteria * · mỗi dòng một tiêu chí"><Textarea rows={4} value={form.acceptanceCriteria} onChange={(e) => update("acceptanceCriteria", e.target.value)} placeholder="Given… When… Then…" /></Field><Field label="Business rules · mỗi dòng một quy tắc"><Textarea rows={4} value={form.businessRules} onChange={(e) => update("businessRules", e.target.value)} placeholder="Chỉ được đặt món từ một nhà hàng trong cùng giỏ." /></Field></div><details><summary className="cursor-pointer text-sm font-semibold text-violet-700 dark:text-violet-300">Bổ sung NFR, rủi ro, dependency và chính sách dữ liệu</summary><div className="mt-4 grid gap-4 md:grid-cols-2"><Field label="Ngoài phạm vi"><Textarea rows={3} value={form.outOfScope} onChange={(e) => update("outOfScope", e.target.value)} /></Field><Field label="Yêu cầu phi chức năng"><Textarea rows={3} value={form.nonFunctionalRequirements} onChange={(e) => update("nonFunctionalRequirements", e.target.value)} /></Field><Field label="Rủi ro"><Textarea rows={3} value={form.risks} onChange={(e) => update("risks", e.target.value)} /></Field><Field label="Giả định / phụ thuộc"><Textarea rows={3} value={`${form.assumptions}${form.assumptions && form.dependencies ? "\n" : ""}${form.dependencies}`} onChange={(e) => { const value = e.target.value; update("assumptions", value); update("dependencies", ""); }} /></Field><Field label="Dữ liệu test cần có"><Textarea rows={3} value={form.testDataRequirements} onChange={(e) => update("testDataRequirements", e.target.value)} /></Field><Field label="Dữ liệu cấm sử dụng"><Textarea rows={3} value={form.dataRestrictions} onChange={(e) => update("dataRestrictions", e.target.value)} placeholder="PII thật, token, mật khẩu, dữ liệu production" /></Field></div></details><div className="flex justify-end"><Button disabled={!canSave || mutation.isPending} onClick={() => mutation.mutate()}>{mutation.isPending ? "Đang lưu…" : "Lưu Requirement nháp"}</Button></div></div>}
    <div className="mt-7 border-t border-slate-200 pt-5 dark:border-slate-700"><div className="flex flex-wrap items-center justify-between gap-3"><div><p className="font-semibold">Requirement trong đợt</p><p className="mt-1 text-xs text-slate-500">{baselined.length} Requirement đã Baseline. Requirement, Use Case và User Story đều có thể được dùng độc lập làm Test Basis.</p></div><Button variant="outline" disabled={!canContinue} onClick={onNext}>Tiếp tục Test Plan <ArrowRight className="h-4 w-4" /></Button></div>{items.length ? <div className="mt-4 overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700"><table className="min-w-[800px] w-full text-left text-sm"><thead className="bg-slate-50 text-xs uppercase text-slate-500 dark:bg-slate-800"><tr><th className="p-3">Requirement</th><th className="p-3">Nguồn khách hàng</th><th className="p-3">Trạng thái</th><th className="p-3 text-right">Thao tác</th></tr></thead><tbody>{items.map((item) => <tr key={item._id} className="border-t border-slate-200 dark:border-slate-700"><td className="p-3"><p className="font-semibold">{item.requirementId} · {item.title}</p><p className="mt-1 text-xs text-slate-500">{item.actors?.join(", ")} · {item.inScope?.join(", ")}</p></td><td className="p-3 text-xs">{item.source?.title}<br />{item.source?.provider}</td><td className="p-3"><Badge tone={item.status === "Baselined" ? "green" : item.status === "Rejected" ? "red" : "amber"}>{item.status}</Badge></td><td className="p-3 text-right">{item.status !== "Baselined" && <Button size="sm" variant="outline" disabled={decide.isPending} onClick={() => decide.mutate({ id: item._id, decision: "Baselined" })}>Baseline</Button>}</td></tr>)}</tbody></table></div> : <p className="mt-4 text-sm text-slate-500">Chưa có Requirement. Bạn có thể nhập Requirement hoặc chọn Use Case/User Story làm Test Basis.</p>}</div>
    </>}
  </Card>;
}

function ModernRequirementEditor({ profile, intake, updateIntake, form, update, source, canSave, mutation, importDocument, items, baselined, decide, onNext, canContinue, alternateContent, evidenceContent, referenceImages, setReferenceImages, draft, onImportRollback }) {
  const [entryMode, setEntryMode] = useState("manual");
  const [activeSection, setActiveSection] = useState(1);
  const [selectedDocument, setSelectedDocument] = useState(null);
  const completed = [form.title, form.description, form.objective, form.actors, form.inScope, form.acceptanceCriteria].filter(Boolean).length;
  const itemCount = items.length;
  const libraryUrl = `/documents?${new URLSearchParams({ project: String(profile?.project?._id || profile?.project || ""), profile: String(profile?._id || ""), type: "Requirement", mode: "governance" }).toString()}`;
  const sourceReady = source.title.trim() && source.receivedAt;
  const requirementLike = ["Requirement", "ChangeRequest"].includes(intake.documentType);
  return <Card className="document-stage document-form overflow-hidden p-0">
    <div className="border-b border-violet-100 bg-gradient-to-r from-violet-100 via-indigo-50 to-sky-100 px-5 py-5 dark:border-violet-900/50 dark:from-violet-950/30 dark:via-slate-950 dark:to-sky-950/20 sm:px-6">
      <p className="text-xs font-bold uppercase tracking-[0.16em] text-violet-700 dark:text-violet-300">Test Basis workspace</p>
      <div className="mt-2 flex flex-wrap items-start justify-between gap-4"><div><h2 className="text-xl font-bold text-slate-950 dark:text-white">Requirement</h2><p className="mt-1 max-w-2xl text-sm leading-6 text-slate-600 dark:text-slate-300">Requirement là một trong ba loại Test Basis ngang hàng với Use Case và User Story. Bạn có thể nhập riêng loại này hoặc liên kết với các loại khác khi có căn cứ.</p></div><div className="rounded-xl border border-violet-200 bg-white/80 px-3 py-2 text-right text-xs shadow-sm dark:border-violet-800 dark:bg-slate-900/70"><p className="font-semibold text-violet-800 dark:text-violet-200">{completed}/6 nội dung cốt lõi</p><p className="mt-1 text-slate-500">{draft?.savedAt ? `Đã khôi phục bản nhập dở ${formatDocumentDate(draft.savedAt)}` : "Nội dung nhập dở được tự động lưu"}</p></div></div>
    </div>
    <div className="grid gap-0 lg:grid-cols-[220px_minmax(0,1fr)]">
      <aside className="border-b border-indigo-200 bg-indigo-50/80 p-4 dark:border-slate-800 dark:bg-slate-900/50 lg:border-b-0 lg:border-r">
        <p className="text-xs font-bold uppercase tracking-wide text-slate-500">Cấu trúc tài liệu</p>
        <ol className="mt-3 space-y-2 text-sm">{[[1, "Nguồn & định danh"], [2, "Mục tiêu & yêu cầu"], [3, "Phạm vi & tiêu chí"], [4, "Chi tiết bổ sung"]].map(([step, label]) => <li key={step}><button type="button" onClick={() => setActiveSection(step)} className={`w-full rounded-lg px-3 py-2 text-left transition ${activeSection === step ? "bg-violet-100 font-semibold text-violet-800 dark:bg-violet-950/50 dark:text-violet-200" : "text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"}`}>{step}. {label}</button></li>)}</ol>
        <Link to={libraryUrl} className="mt-3 flex w-full items-center justify-between rounded-lg border border-violet-200 bg-white px-3 py-2 text-left text-sm font-semibold text-violet-700 shadow-sm transition hover:border-violet-400 hover:bg-violet-50 dark:border-violet-900 dark:bg-slate-900 dark:text-violet-200 dark:hover:bg-violet-950/30"><span>Mở Thư viện Requirement</span><span className="rounded-full bg-violet-100 px-2 py-0.5 text-xs dark:bg-violet-950">{itemCount}</span></Link>
        <div className="mt-5 rounded-lg border border-dashed border-slate-300 p-3 text-xs leading-5 text-slate-600 dark:border-slate-700 dark:text-slate-300"><p className="font-semibold text-slate-800 dark:text-white">Mẹo soạn nhanh</p><p className="mt-1">Chỉ cần hoàn tất 6 trường cốt lõi. Các trường nâng cao có thể bổ sung khi QA lập Test Plan.</p></div>
      </aside>
      <main className="space-y-5 p-5 sm:p-6">
        {activeSection === 1 && <section className="document-tinted rounded-xl border border-indigo-200 p-4 shadow-sm dark:border-slate-700 dark:bg-slate-900/40">
          <div className="flex flex-wrap items-center justify-between gap-3"><div><h3 className="font-semibold">1. Nguồn & định danh</h3><p className="mt-1 text-xs text-slate-500">Thông tin truy vết được giữ lại cùng tài liệu, không lẫn với nội dung Requirement.</p></div>{requirementLike && <div className="inline-flex rounded-lg bg-slate-100 p-1 dark:bg-slate-800"><button type="button" onClick={() => setEntryMode("manual")} className={`rounded-md px-3 py-1.5 text-xs font-semibold ${entryMode === "manual" ? "bg-white text-violet-700 shadow-sm dark:bg-slate-700 dark:text-violet-200" : "text-slate-500"}`}>Soạn tay</button><button type="button" onClick={() => setEntryMode("document")} className={`rounded-md px-3 py-1.5 text-xs font-semibold ${entryMode === "document" ? "bg-white text-violet-700 shadow-sm dark:bg-slate-700 dark:text-violet-200" : "text-slate-500"}`}>Tải tài liệu</button></div>}</div>
          <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-4"><Field label="Loại đầu vào *"><Select value={intake.documentType} onChange={(event) => updateIntake("documentType", event.target.value)}><option value="Requirement">Requirement / BRD / SRS / PRD</option><option value="UserStory">User Story / Product Backlog</option><option value="UseCase">Use Case / quy trình</option><option value="ChangeRequest">Change Request / đặc tả sửa lỗi</option></Select></Field>{["Requirement", "ChangeRequest"].includes(intake.documentType) && <><Field label="Tên nguồn *"><Input value={intake.title} onChange={(event) => updateIntake("title", event.target.value)} placeholder="BRD / CR / email khách hàng" /></Field><Field label="Người/đơn vị cung cấp (tùy chọn)"><Input list="modern-provider-suggestions" value={intake.provider} onChange={(event) => updateIntake("provider", event.target.value)} placeholder="Chọn gợi ý hoặc nhập tự do" /><datalist id="modern-provider-suggestions"><option value="Khách hàng" /><option value="Business Owner" /><option value="Đội nội bộ" /><option value="Đối tác bên ngoài" /></datalist></Field><Field label="Ngày nhận *"><Input type="date" value={intake.receivedAt} onChange={(event) => updateIntake("receivedAt", event.target.value)} /></Field></>}</div>
          {requirementLike && <div className="mt-3 rounded-lg border border-sky-200 bg-sky-50/70 p-3 dark:border-sky-900 dark:bg-sky-950/20"><div className="grid gap-3 md:grid-cols-[240px_minmax(0,1fr)]"><Field label="Phạm vi tài liệu *"><Select value={intake.scopeLevel} onChange={(event) => updateIntake("scopeLevel", event.target.value)}><option value="System">Toàn hệ thống</option><option value="Module">Một module</option><option value="Feature">Một feature</option><option value="Flow">Một flow / hành trình</option></Select></Field><Field label={intake.scopeLevel === "System" ? "Tên hệ thống (tuỳ chọn)" : "Tên phạm vi *"}><Input value={intake.scopeName} onChange={(event) => updateIntake("scopeName", event.target.value)} placeholder={intake.scopeLevel === "System" ? "FoodRush" : "Ví dụ: Checkout"} /></Field></div></div>}
          {requirementLike && entryMode === "document" && <div className="mt-4 rounded-lg border border-dashed border-violet-300 bg-violet-50/50 p-4 dark:border-violet-900 dark:bg-violet-950/20"><p className="text-sm font-semibold">Tải BRD, SRS, PRD, Change Request hoặc email đã xuất file</p><p className="mt-1 text-xs text-slate-600 dark:text-slate-300">AI chỉ trích xuất bản nháp; Business Owner vẫn là người Baseline.</p><div className="mt-3 flex flex-wrap items-center gap-3"><label className="inline-flex h-9 cursor-pointer items-center rounded-lg bg-violet-600 px-3 text-xs font-semibold text-white hover:bg-violet-700"><FileUp className="mr-2 h-4 w-4" />Chọn PDF, DOC hoặc DOCX<input className="hidden" type="file" accept=".pdf,.doc,.docx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document" disabled={importDocument.isPending} onChange={(event) => { const file = event.target.files?.[0]; if (file) { setSelectedDocument(file); if (!intake.title.trim()) updateIntake("title", file.name); } event.target.value = ""; }} /></label>{selectedDocument && <span className="max-w-sm truncate text-xs font-medium text-slate-700 dark:text-slate-200">Đã chọn: {selectedDocument.name}</span>}</div>{selectedDocument && <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-violet-200 bg-white/80 p-3 text-xs dark:border-violet-800 dark:bg-slate-950/40"><span className={sourceReady ? "text-slate-600 dark:text-slate-300" : "text-amber-700 dark:text-amber-300"}>{sourceReady ? "Sẵn sàng trích xuất bản nháp." : "Cần điền Tên nguồn và Ngày nhận."}</span><Button size="sm" disabled={!sourceReady || importDocument.isPending} onClick={() => importDocument.mutate(selectedDocument)}>{importDocument.isPending ? "Đang trích xuất…" : "Trích xuất bản nháp"}</Button></div>}</div>}
        </section>}
        {!requirementLike ? <section className="rounded-xl border border-violet-200 bg-violet-50/40 p-5 dark:border-violet-900 dark:bg-violet-950/20"><p className="text-sm font-semibold">Đã phân loại: {intake.documentType === "UserStory" ? "User Story / Product Backlog" : "Use Case / quy trình nghiệp vụ"}</p><p className="mt-1 text-xs leading-5 text-slate-600 dark:text-slate-300">Hệ thống giữ nguyên loại tài liệu đầu vào; người dùng xác nhận liên kết.</p><div className="mt-4">{alternateContent}</div></section> : entryMode === "manual" && <>
          {activeSection === 2 && <section className="document-tinted rounded-xl border border-indigo-200 p-4 shadow-sm dark:border-slate-700 dark:bg-slate-900/40"><div className="flex items-center gap-2"><span className="flex h-6 w-6 items-center justify-center rounded-full bg-violet-100 text-xs font-bold text-violet-700 dark:bg-violet-950/50 dark:text-violet-200">2</span><div><h3 className="font-semibold">Nhu cầu nghiệp vụ</h3><p className="text-xs text-slate-500">Viết như một tài liệu ngắn, không phải bảng dữ liệu.</p></div></div><div className="mt-4 grid gap-4 md:grid-cols-[minmax(0,1fr)_260px]"><ProjectFunctionalGroupInput project={profile.project?._id || profile.project} value={form.functionalGroup} onChange={(value) => update("functionalGroup", value)} /><Field label="Tên Requirement *"><Input className="h-11 text-base font-medium" value={form.title} onChange={(e) => update("title", e.target.value)} placeholder="Ví dụ: Khách hàng có thể đặt đơn hàng" /></Field><div className="grid grid-cols-2 gap-2"><Field label="Loại"><Select value={form.type} onChange={(e) => update("type", e.target.value)}>{["Functional", "NonFunctional", "BusinessRule", "Integration"].map((item) => <option key={item}>{item}</option>)}</Select></Field><Field label="Ưu tiên"><Select value={form.priority} onChange={(e) => update("priority", e.target.value)}>{["Critical", "High", "Medium", "Low"].map((item) => <option key={item}>{item}</option>)}</Select></Field></div></div><div className="mt-4 grid gap-4 md:grid-cols-2"><Field label="Mục tiêu nghiệp vụ *" hint="Khách hàng nhận được giá trị gì?"><Textarea rows={4} value={form.objective} onChange={(e) => update("objective", e.target.value)} placeholder="Khách hàng có thể hoàn tất đặt hàng nhanh và biết đơn đã được ghi nhận." /></Field><Field label="Yêu cầu chi tiết *" hint="Hệ thống cần làm gì để đạt mục tiêu?"><Textarea rows={4} value={form.description} onChange={(e) => update("description", e.target.value)} placeholder="Hệ thống phải cho phép khách hàng chọn sản phẩm, xác nhận thông tin và tạo đơn hàng." /></Field></div></section>}
          {activeSection === 3 && <section className="document-tinted rounded-xl border border-indigo-200 p-4 shadow-sm dark:border-slate-700 dark:bg-slate-900/40"><div className="flex items-center gap-2"><span className="flex h-6 w-6 items-center justify-center rounded-full bg-violet-100 text-xs font-bold text-violet-700 dark:bg-violet-950/50 dark:text-violet-200">3</span><div><h3 className="font-semibold">Phạm vi và tiêu chí chấp nhận</h3><p className="text-xs text-slate-500">Đây là cơ sở Business Owner xác nhận và QA đánh giá khả năng kiểm thử.</p></div></div><div className="mt-4 grid gap-4 md:grid-cols-2"><Field label="Ai sử dụng? *" hint="Mỗi vai trò một dòng"><Textarea rows={3} value={form.actors} onChange={(e) => update("actors", e.target.value)} placeholder={"Khách hàng\nNhân viên vận hành"} /></Field><Field label="Trong phạm vi *" hint="Mỗi hạng mục một dòng"><Textarea rows={3} value={form.inScope} onChange={(e) => update("inScope", e.target.value)} placeholder={"Tạo đơn hàng\nXác nhận trạng thái đơn"} /></Field></div><Field className="mt-4" label="Acceptance Criteria *" hint="Mỗi tiêu chí một dòng, ưu tiên Given / When / Then"><Textarea rows={5} value={form.acceptanceCriteria} onChange={(e) => update("acceptanceCriteria", e.target.value)} placeholder={"Given giỏ hàng hợp lệ\nWhen khách hàng xác nhận đặt hàng\nThen hệ thống tạo đơn và hiển thị mã đơn hàng"} /></Field></section>}
          {activeSection === 4 && <section className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-700 dark:bg-slate-900/30"><div className="flex items-center gap-2"><span className="flex h-6 w-6 items-center justify-center rounded-full bg-violet-100 text-xs font-bold text-violet-700 dark:bg-violet-950/50 dark:text-violet-200">4</span><div><h3 className="font-semibold">Chi tiết bổ sung</h3><p className="text-xs text-slate-500">Tùy chọn. Chỉ bổ sung khi cần làm rõ phạm vi hoặc chuẩn bị kiểm thử.</p></div></div><div className="mt-4 grid gap-4 md:grid-cols-2"><Field label="Business rules"><Textarea rows={3} value={form.businessRules} onChange={(e) => update("businessRules", e.target.value)} placeholder="Mỗi quy tắc một dòng" /></Field><Field label="Ngoài phạm vi"><Textarea rows={3} value={form.outOfScope} onChange={(e) => update("outOfScope", e.target.value)} placeholder="Các hạng mục chưa xử lý ở phiên bản này" /></Field><Field label="Rủi ro / phụ thuộc"><Textarea rows={3} value={`${form.risks}${form.risks && form.dependencies ? "\n" : ""}${form.dependencies}`} onChange={(e) => { update("risks", e.target.value); update("dependencies", ""); }} /></Field><Field label="Dữ liệu test cần có / hạn chế"><Textarea rows={3} value={`${form.testDataRequirements}${form.testDataRequirements && form.dataRestrictions ? "\n" : ""}${form.dataRestrictions}`} onChange={(e) => { update("testDataRequirements", e.target.value); update("dataRestrictions", ""); }} placeholder="Không dùng PII, mật khẩu hoặc dữ liệu production" /></Field></div></section>}
          <div className="flex items-center justify-between gap-3 border-t border-slate-200 pt-4 dark:border-slate-700"><Button variant="outline" disabled={activeSection === 1} onClick={() => setActiveSection((step) => Math.max(1, step - 1))}>Quay lại</Button><div className="flex items-center gap-2"><span className="text-xs text-slate-500">Bước {activeSection}/4</span>{activeSection < 4 && <Button variant="outline" onClick={() => setActiveSection((step) => Math.min(4, step + 1))}>Tiếp theo <ArrowRight className="h-4 w-4" /></Button>}</div></div>
          <div className="sticky bottom-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-violet-200 bg-violet-100/95 p-3 shadow-lg backdrop-blur dark:border-violet-900 dark:bg-slate-950/95"><p className="text-sm font-medium text-slate-700 dark:text-slate-300">{canSave ? "Đủ nội dung cốt lõi. Lưu thành tài liệu nháp để Business Owner rà soát." : `Còn ${6 - completed} phần cốt lõi; phần đang nhập vẫn được tự động lưu.`}</p><Button disabled={!canSave || mutation.isPending} onClick={() => mutation.mutate()}>{mutation.isPending ? "Đang lưu…" : "Lưu Requirement nháp"}</Button></div>
        </>}
        <div className="flex justify-end"><ImportUndoButton profileId={profile._id} artifactType="Requirement" onDone={onImportRollback} /></div>
        <RequirementLibraryPreview items={items} baselined={baselined} libraryUrl={libraryUrl} />
        <div className="flex justify-end"><Button variant="outline" disabled={!canContinue} onClick={onNext}>Tiếp tục Test Plan <ArrowRight className="h-4 w-4" /></Button></div>
      </main>
    </div>
  </Card>;
}

const requirementStatusLabel = {
  Draft: "Bản nháp",
  Reviewed: "Đã rà soát",
  Baselined: "Đã chốt",
  Rejected: "Từ chối",
  Changed: "Có thay đổi",
  Retired: "Ngừng áp dụng",
};

const requirementTone = (status) => status === "Baselined" ? "green" : status === "Rejected" || status === "Retired" ? "red" : status === "Draft" ? "slate" : "amber";

function DetailList({ title, values }) {
  const items = Array.isArray(values) ? values.filter(Boolean) : values ? [values] : [];
  return <section className={`rounded-xl border p-4 ${items.length ? "border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-950" : "border-dashed border-slate-200 bg-slate-50/70 dark:border-slate-800 dark:bg-slate-900/40"}`}><div className="flex items-center justify-between gap-3"><h4 className="text-xs font-bold uppercase tracking-wide text-slate-500">{title}</h4>{!items.length && <span className="rounded-full bg-slate-200 px-2 py-0.5 text-[10px] font-semibold text-slate-500 dark:bg-slate-800 dark:text-slate-400">Chưa có dữ liệu</span>}</div>{items.length ? <ul className="mt-2 space-y-2 text-sm leading-6 text-slate-700 dark:text-slate-200">{items.map((value, index) => <li key={`${title}-${index}`} className="flex gap-2"><span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-violet-500" /><span>{value}</span></li>)}</ul> : <p className="mt-2 text-sm leading-6 text-slate-400">Tài liệu nguồn chưa nêu rõ nội dung này; cần Business Owner bổ sung hoặc xác nhận.</p>}</section>;
}

function RequirementLibraryPreview({ items, baselined, libraryUrl }) {
  const recent = [...items].sort((left, right) => new Date(right.updatedAt || right.createdAt || 0) - new Date(left.updatedAt || left.createdAt || 0));
  const draftCount = items.filter((item) => item.status === "Draft").length;
  const changedCount = items.filter((item) => item.status === "Changed").length;
  return <section className="border-t border-slate-200 pt-5 dark:border-slate-700">
    <div className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="text-base font-semibold">Requirement đã lưu</h3><p className="mt-1 text-xs text-slate-500">Tóm tắt đợt hiện tại. Việc rà soát, Baseline và Từ chối được thực hiện trong Thư viện riêng.</p></div><Button asChild><Link to={libraryUrl}>Mở Thư viện Requirement <ArrowRight className="h-4 w-4" /></Link></Button></div>
    <div className="mt-4 grid gap-3 sm:grid-cols-3"><div className="rounded-xl border border-indigo-200 bg-indigo-50 p-3 dark:border-slate-700 dark:bg-slate-900"><p className="text-2xl font-bold">{items.length}</p><p className="text-xs text-slate-500">Tổng Requirement</p></div><div className="rounded-xl border border-amber-200 bg-amber-50/60 p-3 dark:border-amber-900 dark:bg-amber-950/20"><p className="text-2xl font-bold text-amber-800 dark:text-amber-200">{draftCount + changedCount}</p><p className="text-xs text-amber-700 dark:text-amber-300">Cần rà soát</p></div><div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-3 dark:border-emerald-900 dark:bg-emerald-950/20"><p className="text-2xl font-bold text-emerald-800 dark:text-emerald-200">{baselined.length}</p><p className="text-xs text-emerald-700 dark:text-emerald-300">Đã Baseline</p></div></div>
    {recent.length ? <FunctionalDocumentList items={recent}>{(visible) => <div className="mt-4 overflow-hidden rounded-xl border border-slate-200 dark:border-slate-700">{visible.map((item) => <Link key={item._id} to={`${libraryUrl}&requirement=${item._id}`} className="flex items-center justify-between gap-3 border-b border-slate-100 px-4 py-3 text-sm transition last:border-0 hover:bg-violet-50 dark:border-slate-800 dark:hover:bg-violet-950/20"><div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><span className="text-xs font-bold text-violet-700 dark:text-violet-300">{item.requirementId}</span><Badge tone={requirementTone(item.status)}>{requirementStatusLabel[item.status] || item.status}</Badge><DocumentQualityBadge quality={item.quality} /></div><p className="mt-1 truncate font-semibold">{item.title}</p></div><span className="shrink-0 text-xs font-semibold text-violet-700 dark:text-violet-300">Mở <ChevronRight className="inline h-4 w-4" /></span></Link>)}</div>}</FunctionalDocumentList> : <p className="mt-4 rounded-xl border border-dashed border-slate-300 p-5 text-sm text-slate-500 dark:border-slate-700">Chưa có Requirement đã lưu. Nội dung form đang nhập dở vẫn được tự động lưu trong đợt này.</p>}
  </section>;
}

export function RequirementLibrary({ items, baselined, decide, bulkDecide, update, supplementDocument, profileId, documentType, onNext, initialRequirementId = "" }) {
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("All");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(5);
  const [sortBy, setSortBy] = useState("updated");
  const [dateField, setDateField] = useState("updated");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [selected, setSelected] = useState(() => items.find((item) => item._id === initialRequirementId) || null);
  const [editing, setEditing] = useState(false);
  const [editForm, setEditForm] = useState(null);
  const [selectedIds, setSelectedIds] = useState([]);
  const supplementInputRef = useRef(null);
  useEffect(() => {
    if (initialRequirementId) setSelected(items.find((item) => item._id === initialRequirementId) || null);
  }, [initialRequirementId, items]);
  useEffect(() => {
    if (!selected?._id) return;
    const fresh = items.find((item) => item._id === selected._id);
    if (fresh && fresh.updatedAt !== selected.updatedAt) setSelected(fresh);
  }, [items, selected?._id, selected?.updatedAt]);
  const [reviewConfirmed, setReviewConfirmed] = useState(false);
  const statusOptions = [
    ["All", "Tất cả", items.length],
    ["Draft", "Bản nháp", items.filter((item) => item.status === "Draft").length],
    ["Baselined", "Đã chốt", baselined.length],
    ["Changed", "Có thay đổi", items.filter((item) => item.status === "Changed").length],
    ["Rejected", "Từ chối", items.filter((item) => item.status === "Rejected").length],
  ];
  const normalizedQuery = query.trim().toLocaleLowerCase("vi");
  const localDateKey = (value) => {
    const date = value ? new Date(value) : null;
    if (!date || Number.isNaN(date.getTime())) return "";
    const offset = date.getTimezoneOffset() * 60000;
    return new Date(date.getTime() - offset).toISOString().slice(0, 10);
  };
  const dateLabel = (value) => {
    const date = value ? new Date(value) : null;
    if (!date || Number.isNaN(date.getTime())) return "Không rõ ngày";
    const today = new Date();
    const yesterday = new Date(); yesterday.setDate(today.getDate() - 1);
    const key = localDateKey(date);
    if (key === localDateKey(today)) return "Hôm nay";
    if (key === localDateKey(yesterday)) return "Hôm qua";
    return date.toLocaleDateString("vi-VN", { weekday: "long", day: "2-digit", month: "2-digit", year: "numeric" });
  };
  const selectedDateValue = (item) => dateField === "created" ? item.createdAt : (item.updatedAt || item.createdAt);
  const filtered = items.filter((item) => {
    const matchesStatus = status === "All" || item.status === status;
    const haystack = [item.requirementId, item.title, item.description, item.source?.title, item.source?.provider, ...(item.actors || []), ...(item.inScope || [])].filter(Boolean).join(" ").toLocaleLowerCase("vi");
    const itemDate = localDateKey(selectedDateValue(item));
    const matchesDateFrom = !dateFrom || (itemDate && itemDate >= dateFrom);
    const matchesDateTo = !dateTo || (itemDate && itemDate <= dateTo);
    return matchesStatus && matchesDateFrom && matchesDateTo && (!normalizedQuery || haystack.includes(normalizedQuery));
  }).sort((left, right) => {
    if (sortBy === "priority") return ({ Critical: 0, High: 1, Medium: 2, Low: 3 }[left.priority] ?? 4) - ({ Critical: 0, High: 1, Medium: 2, Low: 3 }[right.priority] ?? 4);
    if (sortBy === "created") return new Date(right.createdAt || 0) - new Date(left.createdAt || 0);
    return new Date(right.updatedAt || right.createdAt || 0) - new Date(left.updatedAt || left.createdAt || 0);
  });
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const currentPage = Math.min(page, pageCount);
  const visible = filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  const changeFilter = (nextStatus) => { setStatus(nextStatus); setPage(1); };
  const changeQuery = (value) => { setQuery(value); setPage(1); };
  const setDatePreset = (days) => {
    const end = new Date();
    const start = new Date();
    start.setDate(end.getDate() - Math.max(0, days - 1));
    setDateFrom(localDateKey(start)); setDateTo(localDateKey(end)); setPage(1);
  };
  const clearFilters = () => { setQuery(""); setStatus("All"); setDateFrom(""); setDateTo(""); setPage(1); };
  const readyFiltered = filtered.filter(isReadyForBaseline);
  const selectableIds = new Set(readyFiltered.map((item) => item._id));
  const selectableVisible = visible.filter((item) => selectableIds.has(item._id));
  const baselineIds = selectedIds.filter((id) => selectableIds.has(id));
  const allVisibleSelected = selectableVisible.length > 0 && selectableVisible.every((item) => selectedIds.includes(item._id));
  const baselinePending = bulkDecide?.isPending;
  const baselineAllPending = baselinePending && bulkDecide.variables?.scope === "all";
  const baselineSelectedPending = baselinePending && bulkDecide.variables?.scope === "selection";
  const toggleSelected = (id) => setSelectedIds((current) => current.includes(id) ? current.filter((value) => value !== id) : [...current, id]);
  const toggleVisible = () => setSelectedIds((current) => allVisibleSelected ? current.filter((id) => !selectableVisible.some((item) => item._id === id)) : [...new Set([...current, ...selectableVisible.map((item) => item._id)])]);
  const bulkBaseline = (ids, scope) => {
    if (baselinePending || !ids.length || !window.confirm(`Baseline ${ids.length} mục trong kết quả lọc của đợt hiện tại?`)) return;
    const reviewNote = window.prompt("Ghi chú duyệt. Nếu dùng ngoại lệ tự duyệt, nêu lý do tối thiểu 10 ký tự.", "");
    if (reviewNote === null) return;
    bulkDecide?.mutate({ ids, scope, decision: "Baselined", reviewNote: reviewNote.trim() }, {
      onSuccess: ({ results }) => setSelectedIds(results.filter((entry) => !entry.success).map(({ id }) => id)),
    });
  };
  const openDetails = (item) => { setReviewConfirmed(false); setEditing(false); setEditForm(null); setSelected(item); };
  const startEditing = (item) => {
    const textList = (value) => Array.isArray(value) ? value.join("\n") : String(value || "");
    setReviewConfirmed(false);
    setEditForm({
      title: item.title || "", type: item.type || "Functional", priority: item.priority || "Medium", release: item.release || "",
      description: item.description || "", objective: item.objective || "", actors: textList(item.actors), inScope: textList(item.inScope), outOfScope: textList(item.outOfScope),
      acceptanceCriteria: textList(item.acceptanceCriteria), businessRules: textList(item.businessRules), nonFunctionalRequirements: textList(item.nonFunctionalRequirements),
      risks: textList(item.risks), assumptions: textList(item.assumptions), dependencies: textList(item.dependencies), testDataRequirements: textList(item.testDataRequirements), dataRestrictions: textList(item.dataRestrictions),
    });
    setEditing(true);
  };
  const saveEdits = () => {
    const arrayFields = ["actors", "inScope", "outOfScope", "acceptanceCriteria", "businessRules", "nonFunctionalRequirements", "risks", "assumptions", "dependencies", "testDataRequirements", "dataRestrictions"];
    const body = { ...editForm, scope: selected.scope };
    arrayFields.forEach((field) => { body[field] = lines(editForm[field]); });
    update.mutate({ id: selected._id, body }, { onSuccess: (saved) => { setSelected(saved); setEditing(false); setEditForm(null); } });
  };
  const baseline = (item) => {
    if (window.confirm(`Chốt ${item.requirementId || "Requirement này"} làm bản chuẩn? Sau khi chốt, mục này sẽ được dùng để sinh Use Case.`)) decide.mutate({ id: item._id, decision: "Baselined" }, { onSuccess: () => { setSelected(null); setReviewConfirmed(false); } });
  };
  const reject = (item) => {
    if (window.confirm(`Từ chối ${item.requirementId || "Requirement này"}? Mục này sẽ không được dùng để sinh Use Case.`)) decide.mutate({ id: item._id, decision: "Rejected" }, { onSuccess: () => { setSelected(null); setReviewConfirmed(false); } });
  };
  const selectedDetails = selected ? [selected.objective, selected.description, selected.actors, selected.inScope, selected.outOfScope, selected.acceptanceCriteria, selected.businessRules, selected.nonFunctionalRequirements, selected.risks, selected.assumptions, selected.dependencies, selected.testDataRequirements, selected.dataRestrictions] : [];
  const completedDetailCount = selectedDetails.filter((value) => Array.isArray(value) ? value.some(Boolean) : Boolean(value)).length;
  const missingBaselineFields = selected ? [
    !selected.title && "tiêu đề",
    !selected.description && "mô tả",
    !selected.objective && "mục tiêu",
    !selected.actors?.length && "actor",
    !selected.inScope?.length && "phạm vi",
    !selected.acceptanceCriteria?.length && "Acceptance Criteria",
  ].filter(Boolean) : [];
  const canBaselineSelected = missingBaselineFields.length === 0;

  return <section id="requirements-library" className="scroll-mt-5 border-t border-slate-200 pt-5 dark:border-slate-700">
    <input ref={supplementInputRef} className="sr-only" type="file" accept=".pdf,.doc,.docx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document" onChange={(event) => { const file = event.target.files?.[0]; const referenceItem = selected || items[0]; if (file) supplementDocument.mutate({ file, source: referenceItem?.source, scope: referenceItem?.scope }); event.target.value = ""; }} />
    <div className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="text-base font-semibold">Thư viện Requirement</h3><p className="mt-1 text-xs text-slate-500">{items.length} mục · {baselined.length} đã chốt</p></div><div className="flex flex-wrap gap-2"><Button variant="outline" disabled={supplementDocument.isPending} onClick={() => supplementInputRef.current?.click()}><FileUp className="h-4 w-4" />{supplementDocument.isPending ? "Đang nhập…" : "Nhập Requirement mới"}</Button>{baselined.length > 0 && <Button variant="outline" onClick={onNext}>Tiếp tục Test Plan <ArrowRight className="h-4 w-4" /></Button>}</div></div>
    {items.length > 0 && <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-indigo-200 bg-indigo-50 p-4 text-sm text-indigo-950 dark:border-indigo-800 dark:bg-indigo-950/40 dark:text-indigo-100"><div><p className="font-semibold">Cập nhật Requirement đã lưu</p><p className="mt-1 text-xs">Đối chiếu cả file theo mã và chọn nội dung đưa vào revision mới.</p></div><BatchRequirementFileRevision key={`${profileId}-${documentType}`} profileId={profileId} documentType={documentType} /></div>}
    {items.length ? <div className="mt-4 overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900/40">
      <div className="sticky top-0 z-10 border-b border-slate-200 bg-white/95 p-3 backdrop-blur dark:border-slate-700 dark:bg-slate-950/95">
        <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
          <label className="relative block w-full xl:max-w-sm"><Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" /><Input value={query} onChange={(event) => changeQuery(event.target.value)} className="pl-9" placeholder="Tìm theo mã, tên, actor hoặc nguồn…" aria-label="Tìm Requirement" /></label>
          <div className="flex flex-wrap items-center gap-2"><Select className="h-9 min-w-36 text-xs" value={sortBy} onChange={(event) => { setSortBy(event.target.value); setPage(1); }} aria-label="Sắp xếp Requirement"><option value="updated">Mới cập nhật</option><option value="created">Mới tạo</option><option value="priority">Theo ưu tiên</option></Select><Select className="h-9 w-28 text-xs" value={pageSize} onChange={(event) => { setPageSize(Number(event.target.value)); setPage(1); }} aria-label="Số Requirement mỗi trang"><option value="5">5 / trang</option><option value="10">10 / trang</option><option value="20">20 / trang</option></Select></div>
        </div>
        <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50/80 p-3 dark:border-slate-800 dark:bg-slate-900/70">
          <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
            <div className="flex flex-wrap items-center gap-2"><span className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-600 dark:text-slate-300"><CalendarDays className="h-4 w-4 text-violet-600" />Lọc theo thời gian</span><Select className="h-8 min-w-36 text-xs" value={dateField} onChange={(event) => { setDateField(event.target.value); setPage(1); }} aria-label="Chọn loại ngày"><option value="updated">Ngày cập nhật</option><option value="created">Ngày tạo</option></Select><div className="flex flex-wrap gap-1"><button type="button" onClick={() => setDatePreset(1)} className="rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-600 hover:border-violet-300 hover:text-violet-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300">Hôm nay</button><button type="button" onClick={() => setDatePreset(7)} className="rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-600 hover:border-violet-300 hover:text-violet-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300">7 ngày</button><button type="button" onClick={() => setDatePreset(30)} className="rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-600 hover:border-violet-300 hover:text-violet-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300">30 ngày</button></div></div>
            <div className="flex flex-wrap items-center gap-2"><label className="flex items-center gap-2 text-xs text-slate-500"><span>Từ</span><Input type="date" className="h-8 w-36 text-xs" value={dateFrom} max={dateTo || undefined} onChange={(event) => { setDateFrom(event.target.value); setPage(1); }} aria-label="Từ ngày" /></label><label className="flex items-center gap-2 text-xs text-slate-500"><span>Đến</span><Input type="date" className="h-8 w-36 text-xs" value={dateTo} min={dateFrom || undefined} onChange={(event) => { setDateTo(event.target.value); setPage(1); }} aria-label="Đến ngày" /></label>{(dateFrom || dateTo) && <button type="button" onClick={() => { setDateFrom(""); setDateTo(""); setPage(1); }} className="inline-flex items-center gap-1 rounded-md px-2 py-1.5 text-xs font-semibold text-violet-700 hover:bg-violet-100 dark:text-violet-300 dark:hover:bg-violet-950"><X className="h-3.5 w-3.5" />Bỏ lọc ngày</button>}</div>
          </div>
          {(dateFrom || dateTo) && <p className="mt-2 text-xs font-medium text-violet-700 dark:text-violet-300">Tìm thấy {filtered.length} Requirement theo {dateField === "created" ? "ngày tạo" : "ngày cập nhật"}{dateFrom ? ` từ ${new Date(`${dateFrom}T00:00:00`).toLocaleDateString("vi-VN")}` : ""}{dateTo ? ` đến ${new Date(`${dateTo}T00:00:00`).toLocaleDateString("vi-VN")}` : ""}.</p>}
        </div>
        <div className="mt-3 flex gap-1 overflow-x-auto pb-1">{statusOptions.map(([value, label, count]) => <button key={value} type="button" onClick={() => changeFilter(value)} className={`whitespace-nowrap rounded-lg px-3 py-2 text-xs font-semibold transition ${status === value ? "bg-violet-600 text-white shadow-sm" : "bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"}`}>{label} <span className={status === value ? "text-violet-100" : "text-slate-400"}>{count}</span></button>)}</div>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-violet-200 bg-violet-50/70 px-3 py-2 dark:border-violet-900 dark:bg-violet-950/20">
          <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
            <input type="checkbox" checked={allVisibleSelected} onChange={toggleVisible} disabled={!selectableVisible.length || baselinePending} className="h-4 w-4 accent-violet-600" />Chọn các mục đủ điều kiện trên trang
          </label>
          <Button type="button" size="sm" aria-busy={Boolean(baselineAllPending)} disabled={!readyFiltered.length || baselinePending}
            onClick={() => bulkBaseline(readyFiltered.map((item) => item._id), "all")}>
            {baselineAllPending && <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" aria-hidden="true" />}
            {baselineAllPending ? `Đang Baseline tất cả (${bulkDecide.variables.ids.length})…` : `Baseline tất cả (${readyFiltered.length})`}
          </Button>
          <span role="status" className="sr-only">
            {baselinePending ? `Đang Baseline ${bulkDecide.variables.ids.length} mục.` : ""}
          </span>
          {baselineIds.length > 0 && <div className="flex items-center gap-2">
            <span className="text-xs font-semibold text-violet-700 dark:text-violet-300">Đã chọn {baselineIds.length}</span>
            <Button type="button" size="sm" aria-busy={Boolean(baselineSelectedPending)} onClick={() => bulkBaseline(baselineIds, "selection")} disabled={baselinePending}>
              <CheckCircle2 className="h-3.5 w-3.5" />{baselineSelectedPending ? "Đang Baseline các mục đã chọn…" : `Baseline ${baselineIds.length} mục`}
            </Button>
            <button type="button" disabled={baselinePending} className="text-xs font-semibold text-slate-500 hover:text-violet-700 disabled:opacity-50" onClick={() => setSelectedIds([])}>Bỏ chọn</button>
          </div>}
        </div>
      </div>
      <div className="divide-y divide-slate-100 dark:divide-slate-800">{visible.map((item, index) => { const itemDate = selectedDateValue(item); const currentDateKey = localDateKey(itemDate); const previousDateKey = index > 0 ? localDateKey(selectedDateValue(visible[index - 1])) : ""; return <div key={item._id}>{currentDateKey !== previousDateKey && <div className="flex items-center justify-between border-y border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-950/70"><span className="font-bold capitalize text-slate-700 dark:text-slate-200">{dateLabel(itemDate)}</span><span className="text-slate-400">{currentDateKey}</span></div>}<div className="flex items-start gap-2"><input type="checkbox" aria-label={`Chọn ${item.requirementId || item.title}`} checked={selectedIds.includes(item._id)} disabled={!selectableIds.has(item._id) || baselinePending} onChange={() => toggleSelected(item._id)} className="ml-3 mt-5 h-4 w-4 shrink-0 accent-violet-600" /><button type="button" onClick={() => openDetails(item)} className="group grid min-w-0 flex-1 gap-3 px-1 py-3 text-left transition hover:bg-violet-50/60 focus:bg-violet-50 focus:outline-none focus:ring-2 focus:ring-inset focus:ring-violet-500 dark:hover:bg-violet-950/20 md:grid-cols-[minmax(0,1fr)_150px_150px_96px] md:items-center">
        <div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><span className="text-xs font-bold text-violet-700 dark:text-violet-300">{item.requirementId || "Chưa có mã"}</span><Badge tone={requirementTone(item.status)}>{requirementStatusLabel[item.status] || item.status}</Badge><DocumentQualityBadge quality={item.quality} /></div><p className="mt-1 truncate text-sm font-semibold text-slate-900 dark:text-white">{item.title}</p><p className="mt-1 line-clamp-1 text-xs text-slate-500">{item.description || item.objective || "Chưa có mô tả"}</p></div>
        <div className="text-xs text-slate-500"><p className="font-medium text-slate-700 dark:text-slate-300">{item.source?.title || "Chưa rõ nguồn"}</p><p className="mt-1">{item.source?.provider || "Chưa có người cung cấp"}</p></div>
        <div className="text-xs text-slate-500"><p>{item.type || "Requirement"} · {item.priority || "Medium"}</p><p className="mt-1">Tạo {formatDocumentDate(item.createdAt)}</p><p className="mt-0.5">Cập nhật {formatDocumentDate(item.updatedAt)}</p></div>
        <span className="inline-flex items-center justify-end gap-1 text-xs font-semibold text-violet-700 dark:text-violet-300">Xem chi tiết <ChevronRight className="h-4 w-4 transition group-hover:translate-x-0.5" /></span>
      </button></div></div>; })}</div>
      {!visible.length && <div className="p-10 text-center"><Search className="mx-auto h-8 w-8 text-slate-300" /><p className="mt-3 text-sm font-semibold">Không tìm thấy Requirement phù hợp</p><button type="button" onClick={clearFilters} className="mt-2 text-xs font-semibold text-violet-600 hover:underline">Xóa toàn bộ bộ lọc</button></div>}
      {filtered.length > 0 && <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50/70 px-4 py-3 text-xs text-slate-500 dark:border-slate-700 dark:bg-slate-900/60"><span>Hiển thị {(currentPage - 1) * pageSize + 1}–{Math.min(currentPage * pageSize, filtered.length)} trong {filtered.length} mục</span><div className="flex items-center gap-2"><Button size="sm" variant="outline" disabled={currentPage === 1} onClick={() => setPage((value) => Math.max(1, value - 1))}><ChevronLeft className="h-4 w-4" /> Trước</Button><span className="font-semibold text-slate-700 dark:text-slate-200">{currentPage}/{pageCount}</span><Button size="sm" variant="outline" disabled={currentPage === pageCount} onClick={() => setPage((value) => Math.min(pageCount, value + 1))}>Sau <ChevronRight className="h-4 w-4" /></Button></div></div>}
    </div> : <p className="mt-3 rounded-lg border border-dashed p-4 text-sm text-slate-500">Chưa có Requirement. Bạn có thể soạn tay hoặc tải tài liệu ở phía trên.</p>}

    {selected && <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/40 backdrop-blur-[1px]" role="dialog" aria-modal="true" aria-label={`Chi tiết ${selected.requirementId}`} onMouseDown={(event) => { if (event.target === event.currentTarget) setSelected(null); }}>
      <div className="flex h-full w-full max-w-2xl flex-col bg-white shadow-2xl dark:bg-slate-950">
        <header className="border-b border-slate-200 p-5 dark:border-slate-800"><div className="flex items-start justify-between gap-4"><div><div className="flex flex-wrap items-center gap-2"><span className="text-sm font-bold text-violet-700 dark:text-violet-300">{selected.requirementId || "Chưa có mã"}</span><Badge tone={requirementTone(selected.status)}>{requirementStatusLabel[selected.status] || selected.status}</Badge><DocumentQualityBadge quality={selected.quality} /></div><h3 className="mt-2 text-xl font-bold text-slate-950 dark:text-white">{selected.title}</h3><p className="mt-2 text-xs text-slate-500">{selected.type || "Requirement"} · Ưu tiên {selected.priority || "Medium"} · Tạo {formatDocumentDate(selected.createdAt)} · Cập nhật {formatDocumentDate(selected.updatedAt)}</p></div><div className="flex shrink-0 flex-wrap items-center justify-end gap-2">{!editing && <><Button size="sm" onClick={() => startEditing(selected)}>Chỉnh sửa & bổ sung</Button><RequirementFileRevision key={selected._id} item={selected} onSaved={(saved) => { setSelected(saved); setReviewConfirmed(false); }} /></>}<button type="button" onClick={() => setSelected(null)} className="rounded-lg p-2 text-slate-500 transition hover:bg-slate-100 hover:text-slate-900 dark:hover:bg-slate-800 dark:hover:text-white" aria-label="Đóng chi tiết"><X className="h-5 w-5" /></button></div></div></header>
        <div className="flex-1 space-y-6 overflow-y-auto p-5">
          <SourceEvidence item={selected} kind="Requirement" />
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-700 dark:bg-slate-900"><p className="text-xs font-semibold text-slate-600 dark:text-slate-300">Phạm vi</p><p className="mt-1 text-sm font-semibold">{selected.scope?.name || selected.release || "Chưa ghi tên phạm vi"}</p><p className="mt-1 text-xs text-slate-500">{selected.scope?.level || "Chưa ghi cấp phạm vi"}</p></div>
          <div className="rounded-xl border border-indigo-100 bg-indigo-50/50 p-3 text-indigo-950 dark:border-indigo-900 dark:bg-indigo-950/20 dark:text-indigo-100"><p className="text-sm font-semibold">{completedDetailCount}/13 nhóm thông tin có dữ liệu</p><p className="mt-1 text-xs leading-5">Số này đếm các nhóm đã điền, gồm cả nhóm tùy theo phạm vi. Xem điều kiện Baseline và bằng chứng nguồn để rà soát nội dung.</p></div>
          {!canBaselineSelected && <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-rose-900 dark:border-rose-900 dark:bg-rose-950/20 dark:text-rose-100"><div className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-sm font-semibold">Chưa thể Baseline Requirement này</p><p className="mt-1 text-xs leading-5">Cần bổ sung: {missingBaselineFields.join(", ")}. {selected.reviewNote || "Business Owner cần hoàn thiện nội dung có thể kiểm thử trước khi chốt."}</p></div>{!editing && <Button size="sm" onClick={() => startEditing(selected)}>Bổ sung ngay</Button>}</div></div>}
          {editing ? <div className="space-y-4 rounded-xl border border-violet-200 bg-violet-50/30 p-4 dark:border-violet-900 dark:bg-violet-950/10">
            <div><h4 className="font-semibold">Bổ sung Requirement</h4><p className="mt-1 text-xs leading-5 text-slate-500">Có thể lưu từng phần khi còn là Draft. Các trường có dấu * phải đủ trước khi Baseline.</p></div>
            {selected.status === "Baselined" && <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800 dark:border-amber-900 dark:bg-amber-950/20 dark:text-amber-200">Sửa Requirement đã Baseline sẽ chuyển trạng thái thành “Có thay đổi” và cần Baseline lại.</p>}
            <div className="grid gap-4 sm:grid-cols-2"><Field label="Tiêu đề *"><Input value={editForm.title} onChange={(event) => setEditForm({ ...editForm, title: event.target.value })} /></Field><Field label="Loại và ưu tiên"><div className="grid grid-cols-2 gap-2"><Select value={editForm.type} onChange={(event) => setEditForm({ ...editForm, type: event.target.value })}>{["Functional", "NonFunctional", "BusinessRule", "Integration"].map((value) => <option key={value}>{value}</option>)}</Select><Select value={editForm.priority} onChange={(event) => setEditForm({ ...editForm, priority: event.target.value })}>{["Critical", "High", "Medium", "Low"].map((value) => <option key={value}>{value}</option>)}</Select></div></Field></div>
            <Field label="Mô tả *"><Textarea rows={3} value={editForm.description} onChange={(event) => setEditForm({ ...editForm, description: event.target.value })} /></Field>
            <Field label="Mục tiêu nghiệp vụ *"><Textarea rows={2} value={editForm.objective} onChange={(event) => setEditForm({ ...editForm, objective: event.target.value })} /></Field>
            <div className="grid gap-4 sm:grid-cols-2"><Field label="Actor / vai trò *" hint="Mỗi dòng một mục"><Textarea rows={3} value={editForm.actors} onChange={(event) => setEditForm({ ...editForm, actors: event.target.value })} /></Field><Field label="Trong phạm vi *" hint="Mỗi dòng một mục"><Textarea rows={3} value={editForm.inScope} onChange={(event) => setEditForm({ ...editForm, inScope: event.target.value })} /></Field></div>
            <Field label="Acceptance Criteria *" hint="Mỗi dòng một tiêu chí; ưu tiên Given / When / Then"><Textarea rows={6} value={editForm.acceptanceCriteria} onChange={(event) => setEditForm({ ...editForm, acceptanceCriteria: event.target.value })} /></Field>
            <details className="rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-900"><summary className="cursor-pointer text-sm font-semibold text-violet-700 dark:text-violet-300">Thông tin khuyến nghị</summary><div className="mt-4 grid gap-4 sm:grid-cols-2"><Field label="Ngoài phạm vi"><Textarea rows={3} value={editForm.outOfScope} onChange={(event) => setEditForm({ ...editForm, outOfScope: event.target.value })} /></Field><Field label="Business rules"><Textarea rows={3} value={editForm.businessRules} onChange={(event) => setEditForm({ ...editForm, businessRules: event.target.value })} /></Field><Field label="Yêu cầu phi chức năng"><Textarea rows={3} value={editForm.nonFunctionalRequirements} onChange={(event) => setEditForm({ ...editForm, nonFunctionalRequirements: event.target.value })} /></Field><Field label="Rủi ro"><Textarea rows={3} value={editForm.risks} onChange={(event) => setEditForm({ ...editForm, risks: event.target.value })} /></Field><Field label="Giả định"><Textarea rows={3} value={editForm.assumptions} onChange={(event) => setEditForm({ ...editForm, assumptions: event.target.value })} /></Field><Field label="Phụ thuộc"><Textarea rows={3} value={editForm.dependencies} onChange={(event) => setEditForm({ ...editForm, dependencies: event.target.value })} /></Field><Field label="Dữ liệu test cần có"><Textarea rows={3} value={editForm.testDataRequirements} onChange={(event) => setEditForm({ ...editForm, testDataRequirements: event.target.value })} /></Field><Field label="Hạn chế dữ liệu"><Textarea rows={3} value={editForm.dataRestrictions} onChange={(event) => setEditForm({ ...editForm, dataRestrictions: event.target.value })} /></Field></div></details>
          </div> : <>
            <DetailList title="Mục tiêu nghiệp vụ" values={selected.objective} />
            <DetailList title="Mô tả yêu cầu" values={selected.description} />
            <DetailList title="Actor / vai trò" values={selected.actors} />
            <DetailList title="Trong phạm vi" values={selected.inScope} />
            <DetailList title="Ngoài phạm vi" values={selected.outOfScope} />
            <DetailList title="Acceptance Criteria" values={selected.acceptanceCriteria} />
            <DetailList title="Business rules" values={selected.businessRules} />
            <DetailList title="Yêu cầu phi chức năng" values={selected.nonFunctionalRequirements} />
            <DetailList title="Rủi ro" values={selected.risks} />
            <DetailList title="Giả định" values={selected.assumptions} />
            <DetailList title="Phụ thuộc" values={selected.dependencies} />
            <DetailList title="Dữ liệu test cần có" values={selected.testDataRequirements} />
            <DetailList title="Hạn chế dữ liệu" values={selected.dataRestrictions} />
          </>}
        </div>
        <footer className="border-t border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-950">{editing ? <div className="flex flex-wrap items-center justify-between gap-3"><p className="text-xs text-slate-500">Sau khi lưu, điểm chất lượng và danh sách còn thiếu sẽ được tính lại.</p><div className="flex gap-2"><Button variant="outline" disabled={update.isPending} onClick={() => { setEditing(false); setEditForm(null); }}>Hủy</Button><Button disabled={!editForm.title.trim() || !editForm.description.trim() || update.isPending} onClick={saveEdits}>{update.isPending ? "Đang lưu…" : "Lưu nội dung bổ sung"}</Button></div></div> : <><label className="flex cursor-pointer items-start gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm dark:border-slate-700 dark:bg-slate-900"><input type="checkbox" className="mt-0.5 h-4 w-4 accent-violet-600" checked={reviewConfirmed} onChange={(event) => setReviewConfirmed(event.target.checked)} /><span><strong>Tôi đã đọc nội dung chi tiết</strong><span className="mt-0.5 block text-xs text-slate-500">Xác nhận trước khi Baseline hoặc Từ chối Requirement.</span></span></label><div className="mt-3 flex flex-wrap items-center justify-between gap-3"><p className="max-w-md text-xs leading-5 text-slate-500">{canBaselineSelected ? "Baseline cho phép dùng Requirement làm đầu vào chính thức để sinh Use Case." : `Nút Baseline bị khóa vì còn thiếu ${missingBaselineFields.join(", ")}.`}</p><div className="flex flex-wrap gap-2"><Button variant="outline" onClick={() => setSelected(null)}>Đóng</Button>{selected.status !== "Baselined" && <><Button variant="outline" disabled={!reviewConfirmed || decide.isPending} onClick={() => reject(selected)}>Từ chối</Button><Button disabled={!reviewConfirmed || !canBaselineSelected || decide.isPending} onClick={() => baseline(selected)}>{decide.isPending ? "Đang cập nhật…" : "Baseline Requirement"}</Button></>}</div></div></>}</footer>
      </div>
    </div>}
  </section>;
}

function TechnicalEvidenceStep({ profile, github, integrations, git, setGit, analyzeGithub, activeProject, GitHubForm, requirements, updateProfile, onNext, intakeOnly = false }) {
  const [url, setUrl] = useState(null);
  const [designReference, setDesignReference] = useState(null);
  const [selectedRequirement, setSelectedRequirement] = useState("");
  const imageInputRef = useRef(null);
  const website = url ?? profile?.baseUrl ?? "";
  const figmaUrl = designReference ?? profile?.referenceUrl ?? "";
  const requirementItems = requirements?.data || [];
  const selectedRequirementId = selectedRequirement || requirementItems[0]?._id || "";
  const selectedRequirementItem = requirementItems.find((item) => item._id === selectedRequirementId);
  const uploadEvidence = useMutation({
    mutationFn: async (files) => Promise.all(files.map((file) => e2eApi.uploadRequirementImage(selectedRequirementId, file))),
    onSuccess: (_, files) => {
      toast.success(`Đã gắn ${files.length} ảnh tham chiếu vào ${selectedRequirementItem?.requirementId || "Requirement"}.`);
      requirements?.refetch?.();
    },
    onError: (error) => toast.error(error.message),
  });
  if (!profile) return <Blocked title="Đang chuẩn bị phạm vi kiểm thử" description="Hệ thống đang tạo không gian liên kết tài liệu cho Project này." />;
  return <Card className="p-5 sm:p-6">
    <SectionTitle title="Website kiểm thử và bằng chứng kỹ thuật" description="Tùy chọn. Đây là nơi cấu hình hệ thống đang chạy; không phải liên kết tài liệu và không thay thế Requirement đã Baseline." />
    <div className="mt-4 grid gap-3 text-sm md:grid-cols-2">
      <div className="rounded-lg border border-border p-3">
        <p className="font-semibold">Website kiểm thử – Base URL</p>
        <p className="mt-1 text-xs text-muted-foreground">Địa chỉ ứng dụng thực tế mà QA sẽ mở để kiểm thử, ví dụ localhost, test hoặc staging.</p>
        <p className="mt-1 break-all text-muted-foreground">{profile.environment?.targetUrl || profile.baseUrl || "Chưa cấu hình website kiểm thử."}</p>
        {updateProfile && <form className="mt-3 flex flex-wrap gap-2" onSubmit={(event) => {
          event.preventDefault();
          updateProfile.mutate({ baseUrl: website.trim() }, { onSuccess: () => setUrl(null) });
        }}>
          <Input aria-label="Base URL của website kiểm thử" type="url" pattern="https?://.+" required value={website} onChange={(event) => setUrl(event.target.value)} placeholder="Ví dụ: http://localhost:3000 hoặc https://staging.example.com" />
          <Button type="submit" disabled={updateProfile.isPending}>Lưu website kiểm thử</Button>
        </form>}
      </div>
      {!intakeOnly && <div className="rounded-lg border border-violet-200 bg-violet-50/30 p-3 dark:border-violet-900 dark:bg-violet-950/20">
        <p className="font-semibold">Ảnh giao diện / Figma / đặc tả API</p>
        <p className="mt-1 text-muted-foreground">Lưu link Figma trên Profile hoặc gắn PNG, JPG, WebP xuất từ Figma vào một Requirement đã lưu.</p>
        <form className="mt-3 flex flex-col gap-2 sm:flex-row" onSubmit={(event) => { event.preventDefault(); updateProfile.mutate({ referenceUrl: figmaUrl.trim() }, { onSuccess: () => setDesignReference(null) }); }}>
          <Input aria-label="Liên kết Figma hoặc đặc tả API" type="url" pattern="https?://.+" value={figmaUrl} onChange={(event) => setDesignReference(event.target.value)} placeholder="https://www.figma.com/design/…" />
          <Button type="submit" variant="outline" disabled={!figmaUrl.trim() || updateProfile.isPending}>Lưu link</Button>
        </form>
        <div className="mt-3 flex flex-col gap-2 sm:flex-row">
          <Select aria-label="Requirement nhận ảnh tham chiếu" value={selectedRequirementId} onChange={(event) => setSelectedRequirement(event.target.value)} disabled={!requirementItems.length}>
            {!requirementItems.length && <option value="">Chưa có Requirement đã lưu</option>}
            {requirementItems.map((item) => <option key={item._id} value={item._id}>{item.requirementId} · {item.title}</option>)}
          </Select>
          <input ref={imageInputRef} className="sr-only" type="file" accept="image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp" multiple onChange={(event) => {
            const selectedFiles = [...(event.target.files || [])];
            const validFiles = selectedFiles.filter((file) => file.size <= 5 * 1024 * 1024).slice(0, 5);
            if (validFiles.length !== selectedFiles.length) toast.error("Chỉ nhận tối đa 5 ảnh PNG, JPG hoặc WebP, mỗi ảnh không quá 5 MB.");
            if (validFiles.length && selectedRequirementId) uploadEvidence.mutate(validFiles);
            event.target.value = "";
          }} />
          <Button type="button" disabled={!selectedRequirementId || uploadEvidence.isPending} onClick={() => imageInputRef.current?.click()}><FileUp className="h-4 w-4" />{uploadEvidence.isPending ? "Đang tải…" : "Thêm ảnh / Figma export"}</Button>
        </div>
        {!requirementItems.length ? <p className="mt-2 text-xs font-medium text-amber-700 dark:text-amber-300">Hãy lưu ít nhất một Requirement trước khi gắn ảnh. Link Figma vẫn có thể lưu ngay.</p> : <p className="mt-2 text-xs text-slate-500">{selectedRequirementItem?.attachments?.length || 0} ảnh đã gắn vào Requirement đang chọn.</p>}
      </div>}
    </div>
    {profile.repository?.fullName && <div className="mt-5 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-100"><span className="font-semibold">Đã gắn bằng chứng:</span> {profile.repository.fullName}@{profile.repository.commitSha || profile.repository.ref}</div>}
    <details className="mt-5 rounded-xl border border-slate-200 p-4 dark:border-slate-700"><summary className="cursor-pointer text-sm font-semibold">{profile.repository?.fullName ? "Cập nhật phân tích GitHub" : "Kết nối và phân tích GitHub"}</summary><div className="mt-5"><GitHubForm {...{ github, integrations, git, setGit, analyzeGithub, activeProject, profile }} /></div></details>
    {!intakeOnly && <div className="mt-6 flex justify-end"><Button variant="outline" onClick={onNext}>Quay lại Nguồn & Test Basis <ArrowRight className="h-4 w-4" /></Button></div>}
  </Card>;
}

function UseCaseStep({
  intakeOnly = false,
  reference = "",
  useCase,
  profile,
  setUseCase,
  addUseCase,
  approveUseCase,
  useCases,
  requirements,
  onNext,
  onStored,
  canContinue,
}) {
  const [mode, setMode] = useState(intakeOnly ? "source" : "review");
  const [selectedItemId, setSelectedItemId] = useState("");
  const [supplementTargetId, setSupplementTargetId] = useState("");
  const [supplementResult, setSupplementResult] = useState(null);
  const [selectedSupplementChanges, setSelectedSupplementChanges] = useState({});
  const update = (key, value) => setUseCase({ ...useCase, [key]: value });
  const items = (useCases.data || []).filter((item) => item.origin !== "AIProfile");
  const approved = items.filter((item) => item.status === "Approved");
  const importDocument = useMutation({
    mutationFn: (file) => e2eApi.importUseCasesDocument(profile._id, file, reference),
    onSuccess: (result) => {
      toast.success(result.message || "Đã tạo Use Case nháp từ tài liệu");
      setMode("review");
      useCases.refetch();
      onStored?.(result.useCases || []);
    },
    onError: (error) => toast.error(error.message || "Không thể đọc tài liệu Use Case."),
  });
  const supplementDocument = useMutation({
    mutationFn: (file) => e2eApi.supplementUseCasesDocument(profile._id, file, supplementTargetId),
    onSuccess: (result) => {
      const defaults = {};
      (result.proposals || []).forEach((proposal, proposalIndex) => proposal.changes?.forEach((change) => { defaults[`${proposalIndex}-${change.field}`] = Boolean(change.safeDefault); }));
      setSelectedSupplementChanges(defaults);
      setSupplementResult(result);
      toast.success(result.message || "Đã tạo đề xuất bổ sung; chưa thay đổi Use Case.");
    },
    onError: (error) => toast.error(error.message || "Không thể đối chiếu tài liệu bổ sung."),
  });
  const applySupplement = useMutation({
    mutationFn: ({ proposal, proposalIndex }) => {
      const patch = Object.fromEntries((proposal.changes || []).filter((change) => selectedSupplementChanges[`${proposalIndex}-${change.field}`]).map((change) => [change.field, change.proposed]));
      return e2eApi.applyUseCaseSupplement(proposal.targetUseCaseId, { patch, source: supplementResult?.source });
    },
    onSuccess: () => {
      toast.success("Đã áp dụng các thay đổi đã chọn. Use Case đã duyệt cần được duyệt lại.");
      useCases.refetch();
    },
    onError: (error) => toast.error(error.message || "Không thể áp dụng thay đổi."),
  });
  const confirmOrigin = useMutation({
    mutationFn: ({ id, origin }) => e2eApi.updateUseCase(id, { origin }),
    onSuccess: () => {
      toast.success("Đã lưu nguồn tạo Use Case.");
      useCases.refetch();
    },
    onError: (error) => toast.error(error.message || "Không thể cập nhật nguồn tạo."),
  });
  const updateUseCase = useMutation({
    mutationFn: ({ id, body }) => e2eApi.updateUseCase(id, body),
    onSuccess: () => {
      toast.success("Đã lưu thay đổi Use Case. Tài liệu cần được duyệt lại nếu nội dung đã thay đổi.");
      useCases.refetch();
    },
    onError: (error) => toast.error(error.message || "Không thể lưu thay đổi Use Case."),
  });
  const canCreate = useCase.code && useCase.name && useCase.actor && useCase.scope && useCase.summary && useCase.trigger && useCase.preconditions && useCase.mainFlow && useCase.postconditions && !addUseCase.isPending;
  const draftCount = items.filter((item) => item.status === "Draft").length;
  const pendingCount = items.filter((item) => item.status === "PendingApproval").length;
  const recentItems = [...items].sort((left, right) => new Date(right.updatedAt || right.createdAt || 0) - new Date(left.updatedAt || left.createdAt || 0));
  const libraryUrl = `/documents?${new URLSearchParams({ project: String(profile?.project?._id || profile?.project || ""), profile: String(profile?._id || ""), type: "Use Case" }).toString()}`;
  const selectedItem = items.find((item) => item._id === selectedItemId);
  const sourceOption = (value, title, description, action) => (
    <button type="button" onClick={() => setMode(value)} className={`rounded-xl border p-4 text-left transition ${mode === value ? "border-violet-500 bg-violet-50 ring-2 ring-violet-100 dark:bg-violet-950/30 dark:ring-violet-950" : "border-slate-200 hover:border-violet-300 dark:border-slate-700"}`}>
      <p className="text-sm font-semibold">{title}</p><p className="mt-1 text-xs leading-5 text-slate-500">{description}</p><span className="mt-3 inline-block text-xs font-semibold text-violet-700 dark:text-violet-300">{action}</span>
    </button>
  );
  return <Card className="document-stage document-form p-5">
    <div className="document-stage-title document-tone-blue"><SectionTitle title="Use Case (tùy chọn)" description="Chỉ thêm Use Case khi dự án có tài liệu luồng nghiệp vụ chi tiết. Requirement hoặc User Story đã xác nhận cũng đủ để tiếp tục lập Test Plan." /></div>
    <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-sky-200 bg-sky-50 p-4 dark:border-slate-700 dark:bg-slate-900">
      <div>
        <p className="text-sm font-semibold">{items.length ? `Use Case trong Test Basis hiện tại (${items.length})` : "Chưa thêm Use Case vào Test Basis hiện tại"}</p>
        <p className="mt-1 text-xs leading-5 text-slate-600 dark:text-slate-300">
          {items.length
            ? `${approved.length} đã duyệt. Bản nháp cần được kiểm tra trước khi dùng làm Test Basis.`
            : "Bạn có thể tải tài liệu hoặc tự nhập Use Case. Nếu chỉ có Requirement/User Story, hãy bỏ qua bước này."}
        </p>
      </div>
      {items.length > 0 && <div className="flex flex-wrap gap-2">
        <Button variant={mode === "source" ? "outline" : "default"} onClick={() => setMode(mode === "source" ? "review" : "source")}>
          {mode === "source" ? "Ẩn phần bổ sung" : "Bổ sung Use Case (tùy chọn)"}
        </Button>
      </div>}
    </div>

    {(mode === "source" || !items.length) && <div className="mt-4"><p className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-500">Thêm Use Case nếu có</p><p className="mb-3 text-xs leading-5 text-slate-500">Dùng phần này khi khách hàng, Product Owner hoặc nhóm dự án đã cung cấp tài liệu luồng nghiệp vụ riêng.</p><div className="grid gap-3 md:grid-cols-2">
      {sourceOption("document", "Tải tài liệu Use Case", "Tải PDF, DOC hoặc DOCX; AI chỉ trích xuất và chuẩn hóa thành bản nháp.", "Nguồn có sẵn")}
      {sourceOption("manual", "Tự nhập Use Case", "Nhập trực tiếp hành trình, actor, điều kiện, luồng và kết quả mong đợi.", "Nguồn nhập tay")}
    </div></div>}

    {mode === "document" && <div className="mt-5 rounded-xl border border-dashed border-violet-300 bg-violet-50/40 p-5 dark:border-violet-900 dark:bg-violet-950/20">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between"><div><p className="text-sm font-semibold">Tài liệu Use Case đã có</p><p className="mt-1 max-w-2xl text-xs leading-5 text-slate-600 dark:text-slate-300">Tải lên một tài liệu. AI sẽ đọc nội dung, tách các hành trình thành Use Case ở trạng thái Nháp, rồi bạn rà soát trước khi duyệt. Tệp tối đa 10 MB.</p></div><label className="inline-flex h-10 shrink-0 cursor-pointer items-center justify-center rounded-lg bg-violet-600 px-4 text-sm font-semibold text-white hover:bg-violet-700"><FileUp className="mr-2 h-4 w-4" />{importDocument.isPending ? "Đang đọc tài liệu…" : "Chọn tài liệu"}<input className="hidden" type="file" accept=".pdf,.doc,.docx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document" disabled={importDocument.isPending} onChange={(event) => { const file = event.target.files?.[0]; if (file) importDocument.mutate(file); event.target.value = ""; }} /></label></div>
      <p className="mt-3 text-xs text-slate-500">Tài liệu gốc là nguồn tham khảo. Những chỗ thiếu sẽ được gắn “Cần QA xác nhận”; hệ thống không tự duyệt hoặc tự suy diễn chức năng.</p>
    </div>}
    <div className="mt-3 flex justify-end"><ImportUndoButton profileId={profile._id} artifactType="UseCase" onDone={() => useCases.refetch()} /></div>

    {false && mode === "supplement" && <div className="mt-5 space-y-4 rounded-xl border border-sky-200 bg-sky-50/50 p-5 dark:border-sky-900 dark:bg-sky-950/20">
      <div><p className="text-sm font-semibold">Bổ sung Use Case từ tài liệu</p><p className="mt-1 max-w-3xl text-xs leading-5 text-slate-600 dark:text-slate-300">AI chỉ tạo bảng so sánh. Nội dung đang có không bị ghi đè; bạn chọn từng trường trước khi áp dụng. Use Case đã duyệt sẽ chuyển sang chờ duyệt lại.</p></div>
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto]"><Select aria-label="Phạm vi đối chiếu Use Case" value={supplementTargetId} onChange={(event) => { setSupplementTargetId(event.target.value); setSupplementResult(null); }}><option value="">Đối chiếu tất cả Use Case của Test Basis</option>{items.map((item) => <option key={item._id} value={item._id}>{item.code || "Use Case"} · {item.name}</option>)}</Select><label className="inline-flex h-10 cursor-pointer items-center justify-center rounded-lg bg-violet-600 px-4 text-sm font-semibold text-white hover:bg-violet-700"><FileUp className="mr-2 h-4 w-4" />{supplementDocument.isPending ? "Đang đối chiếu…" : "Chọn tài liệu bổ sung"}<input className="hidden" type="file" accept=".pdf,.doc,.docx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document" disabled={supplementDocument.isPending} onChange={(event) => { const file = event.target.files?.[0]; if (file) supplementDocument.mutate(file); event.target.value = ""; }} /></label></div>
      {supplementResult && <div className="space-y-3 border-t border-sky-200 pt-4 dark:border-sky-900"><p className="text-xs font-semibold text-sky-900 dark:text-sky-100">{supplementResult.proposals?.length || 0} đề xuất từ {supplementResult.source?.fileName || "tài liệu"}. Các ô được chọn sẵn chỉ là trường đang trống.</p>{!(supplementResult.proposals || []).length && <p className="rounded-lg border border-dashed border-sky-300 p-4 text-sm text-slate-600 dark:border-sky-800 dark:text-slate-300">Không xác định được thay đổi đủ rõ để đề xuất. Bạn có thể chọn một Use Case cụ thể hoặc dùng tài liệu có mã/tên Use Case rõ hơn.</p>}{(supplementResult.proposals || []).map((proposal, proposalIndex) => <div key={`${proposal.targetUseCaseId}-${proposalIndex}`} className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-900"><div className="flex flex-wrap items-start justify-between gap-3"><div><p className="font-semibold">{proposal.targetCode || "Use Case chưa khớp"} · {proposal.targetName || "Cần QA xác nhận"}</p><p className={`mt-1 text-xs font-semibold ${proposal.kind === "update" ? "text-emerald-700 dark:text-emerald-300" : "text-amber-700 dark:text-amber-300"}`}>{proposal.kind === "update" ? "Đã ghép với Use Case hiện có" : proposal.kind === "new" ? "Đề xuất Use Case mới — chưa tự tạo" : "Cần QA xác nhận vì chưa khớp hoặc có mâu thuẫn"}</p></div>{proposal.kind === "update" && <Button size="sm" disabled={applySupplement.isPending || !(proposal.changes || []).some((change) => selectedSupplementChanges[`${proposalIndex}-${change.field}`])} onClick={() => applySupplement.mutate({ proposal, proposalIndex })}>{applySupplement.isPending ? "Đang áp dụng…" : "Áp dụng mục đã chọn"}</Button>}</div>{proposal.evidence?.length > 0 && <p className="mt-2 text-xs leading-5 text-slate-500">Căn cứ: {proposal.evidence.join(" · ")}</p>}<div className="mt-3 space-y-2">{(proposal.changes || []).map((change) => <label key={change.field} className="flex cursor-pointer items-start gap-3 rounded-lg border border-slate-200 p-3 text-sm dark:border-slate-700"><input type="checkbox" className="mt-1 h-4 w-4 accent-violet-600" checked={Boolean(selectedSupplementChanges[`${proposalIndex}-${change.field}`])} onChange={(event) => setSelectedSupplementChanges((current) => ({ ...current, [`${proposalIndex}-${change.field}`]: event.target.checked }))} /><span className="min-w-0"><strong className="capitalize">{change.field.replace(/([A-Z])/g, " $1")}</strong><span className="mt-1 grid gap-1 text-xs leading-5 text-slate-500"><span>Hiện tại: {Array.isArray(change.current) ? change.current.join(" · ") || "—" : change.current || "—"}</span><span className="font-medium text-violet-700 dark:text-violet-300">Đề xuất: {Array.isArray(change.proposed) ? change.proposed.join(" · ") : change.proposed}</span></span></span></label>)}</div></div>)}</div>}
    </div>}

    {mode === "manual" && <div className="mt-5 rounded-xl border border-slate-200 p-4 dark:border-slate-700"><p className="mb-4 text-xs text-slate-500">Các trường có dấu * là thành phần bắt buộc của Bản đặc tả Use Case chuẩn.</p><div className="grid gap-4 md:grid-cols-2"><Field label="Mã Use Case *"><Input value={useCase.code} onChange={(e) => update("code", e.target.value)} placeholder="UC-LOGIN-01" /></Field><ProjectFunctionalGroupInput project={profile.project?._id || profile.project} value={useCase.functionalGroup} onChange={(value) => update("functionalGroup", value)} /><Field label="Tên Use Case *" hint="Ngắn gọn và bắt đầu bằng động từ."><Input value={useCase.name} onChange={(e) => update("name", e.target.value)} placeholder="Đăng nhập" /></Field><Field label="Actor chính *"><Input value={useCase.actor} onChange={(e) => update("actor", e.target.value)} placeholder="Khách hàng" /></Field><Field label="Actor phụ" hint="Mỗi dòng một actor."><Textarea rows={2} value={useCase.secondaryActors || ""} onChange={(e) => update("secondaryActors", e.target.value)} placeholder={"Cổng thanh toán\nNhà hàng"} /></Field><Field label="Phạm vi Use Case *"><Input value={useCase.scope} onChange={(e) => update("scope", e.target.value)} placeholder="Checkout / Đặt món" /></Field><Field label="Mức độ ưu tiên *"><Select value={useCase.risk} onChange={(e) => update("risk", e.target.value)}>{["Critical", "High", "Medium", "Low"].map((item) => <option key={item}>{item}</option>)}</Select></Field><Field label="Mô tả tóm tắt *"><Textarea rows={3} value={useCase.summary} onChange={(e) => update("summary", e.target.value)} /></Field><Field label="Trigger / điều kiện kích hoạt *"><Textarea rows={3} value={useCase.trigger || ""} onChange={(e) => update("trigger", e.target.value)} /></Field><Field label="Pre-conditions *" hint="Mỗi dòng một điều kiện."><Textarea rows={3} value={useCase.preconditions || ""} onChange={(e) => update("preconditions", e.target.value)} /></Field><Field label="Post-conditions *" hint="Trạng thái hệ thống sau khi thành công."><Textarea rows={3} value={useCase.postconditions || ""} onChange={(e) => update("postconditions", e.target.value)} /></Field><Field label="Basic Flow *" hint="Mỗi dòng một bước; A: Actor, S: System."><Textarea rows={5} value={useCase.mainFlow} onChange={(e) => update("mainFlow", e.target.value)} placeholder={"A: Xác nhận đặt món\nS: Hiển thị tổng tiền\nS: Tạo đơn hàng"} /></Field><Field label="Luồng ngoại lệ" hint="Mỗi dòng một lỗi/ngoại lệ nếu có."><Textarea rows={5} value={useCase.exceptionFlows || ""} onChange={(e) => update("exceptionFlows", e.target.value)} /></Field></div><details className="mt-4"><summary className="cursor-pointer text-xs font-semibold text-violet-700 dark:text-violet-300">Luồng thay thế, Business Rule và thông tin bổ sung</summary><div className="mt-4 grid gap-4 md:grid-cols-2"><Field label="Luồng thay thế"><Textarea rows={3} value={useCase.alternateFlows || ""} onChange={(e) => update("alternateFlows", e.target.value)} /></Field><Field label="Business Rule"><Textarea rows={3} value={useCase.businessRules || ""} onChange={(e) => update("businessRules", e.target.value)} /></Field></div></details><div className="mt-4 flex justify-end"><Button disabled={!canCreate} onClick={() => addUseCase.mutate(reference, { onSuccess: () => onStored?.() })}>{addUseCase.isPending ? "Đang lưu…" : "Tạo Use Case nháp"}</Button></div></div>}

    {!!items.length && <div className="mt-7 border-t border-slate-200 pt-5 dark:border-slate-700"><div className="flex flex-wrap items-start justify-between gap-3"><div><p className="font-semibold">Use Case đã lưu</p><p className="mt-1 text-xs text-slate-500">Tóm tắt đợt hiện tại. Tìm kiếm, lọc ngày và quản lý toàn bộ Use Case trong Thư viện tài liệu.</p></div><Button asChild><Link to={libraryUrl}>Mở Thư viện Use Case <ArrowRight className="h-4 w-4" /></Link></Button></div><div className="mt-4 grid gap-3 sm:grid-cols-3"><div className="rounded-xl border border-slate-200 p-4 dark:border-slate-700"><p className="text-2xl font-bold">{items.length}</p><p className="mt-1 text-xs text-slate-500">Tổng Use Case</p></div><div className="rounded-xl border border-amber-300 bg-amber-50/60 p-4 dark:border-amber-900 dark:bg-amber-950/20"><p className="text-2xl font-bold text-amber-700 dark:text-amber-300">{draftCount + pendingCount}</p><p className="mt-1 text-xs text-amber-700 dark:text-amber-300">Cần rà soát</p></div><div className="rounded-xl border border-emerald-300 bg-emerald-50/60 p-4 dark:border-emerald-900 dark:bg-emerald-950/20"><p className="text-2xl font-bold text-emerald-700 dark:text-emerald-300">{approved.length}</p><p className="mt-1 text-xs text-emerald-700 dark:text-emerald-300">Đã duyệt</p></div></div><FunctionalDocumentList items={recentItems}>{(visible) => <div className="mt-3 overflow-hidden rounded-xl border border-slate-200 dark:border-slate-700">{visible.map((item) => <button key={item._id} type="button" onClick={() => setSelectedItemId(item._id)} className="flex w-full items-center justify-between gap-3 border-t border-slate-200 px-3 py-3 text-left transition hover:bg-violet-50/60 dark:border-slate-700 dark:hover:bg-violet-950/20"><div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><span className="text-xs font-bold text-violet-700 dark:text-violet-300">{item.code || "Use Case"}</span><Badge tone={statusTone[item.status] || "slate"}>{item.status}</Badge><DocumentQualityBadge quality={item.quality} /></div><p className="mt-1 truncate text-sm font-semibold">{item.name}</p></div><span className="shrink-0 text-xs font-semibold text-violet-700 dark:text-violet-300">Mở <ChevronRight className="inline h-4 w-4" /></span></button>)}</div>}</FunctionalDocumentList></div>}
    {/* Bộ lọc và phân trang đầy đủ đã được chuyển sang Thư viện tài liệu.
    <div className="mt-6 space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div><p className="text-sm font-semibold">Danh mục Use Case</p><span className="text-xs text-slate-500">{filteredItems.length}/{items.length} Use Case phù hợp bộ lọc</span></div>
        <div className="flex flex-wrap gap-2">
          <Input aria-label="Tìm Use Case" className="h-9 w-56 text-xs" value={search} placeholder="Tìm mã, tên hoặc actor…" onChange={(event) => { setSearch(event.target.value); setPage(1); }} />
          <Select aria-label="Lọc nguồn tạo Use Case" className="h-9 min-w-44 text-xs" value={originFilter} onChange={(event) => { setOriginFilter(event.target.value); setPage(1); }}><option value="All">Tất cả nguồn tạo</option><option value="Manual">Soạn thủ công</option><option value="AIProfile">AI từ Profile</option><option value="ImportedDocument">Trích xuất từ tài liệu</option><option value="Legacy">Chưa xác định</option></Select>
          <Select aria-label="Lọc trạng thái Use Case" className="h-9 min-w-36 text-xs" value={statusFilter} onChange={(event) => { setStatusFilter(event.target.value); setPage(1); }}><option value="All">Tất cả trạng thái</option><option value="Draft">Nháp</option><option value="PendingApproval">Chờ duyệt</option><option value="Approved">Đã duyệt</option><option value="Rejected">Từ chối</option></Select>
          <Select aria-label="Sắp xếp Use Case" className="h-9 min-w-36 text-xs" value={sortOrder} onChange={(event) => { setSortOrder(event.target.value); setPage(1); }}><option value="newest">Mới tạo trước</option><option value="oldest">Cũ tạo trước</option></Select>
        </div>
      </div>
      <div className="flex flex-wrap items-end gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-700 dark:bg-slate-900/70">
        <label className="min-w-40"><span className="mb-1 block text-[11px] font-semibold text-slate-500">Quản lý theo</span><Select aria-label="Chọn loại ngày của Use Case" className="h-9 text-xs" value={dateField} onChange={(event) => { setDateField(event.target.value); setPage(1); }}><option value="created">Ngày tạo</option><option value="updated">Ngày cập nhật</option></Select></label>
        <label><span className="mb-1 block text-[11px] font-semibold text-slate-500">Từ ngày</span><Input aria-label="Use Case từ ngày" className="h-9 w-40 text-xs" type="date" value={dateFrom} max={dateTo || undefined} onChange={(event) => { setDateFrom(event.target.value); setPage(1); }} /></label>
        <label><span className="mb-1 block text-[11px] font-semibold text-slate-500">Đến ngày</span><Input aria-label="Use Case đến ngày" className="h-9 w-40 text-xs" type="date" value={dateTo} min={dateFrom || undefined} onChange={(event) => { setDateTo(event.target.value); setPage(1); }} /></label>
        <Button size="sm" variant="outline" disabled={!dateFrom && !dateTo} onClick={clearDateFilters}>Xóa lọc ngày</Button>
      </div>
      {!filteredItems.length ? <p className="rounded-lg border border-dashed p-4 text-sm text-slate-500">Không có Use Case khớp bộ lọc.</p> : <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700"><table className="min-w-[1040px] w-full text-left text-sm"><thead className="bg-slate-50 text-xs font-bold uppercase tracking-wide text-slate-500 dark:bg-slate-800"><tr><th className="px-3 py-3">Use Case</th><th className="px-3 py-3">Nguồn</th><th className="px-3 py-3">Trạng thái</th><th className="px-3 py-3">Actor</th><th className="px-3 py-3">Người tạo</th><th className="px-3 py-3">Ngày tạo</th><th className="px-3 py-3">Cập nhật</th><th className="px-3 py-3 text-right">Chi tiết</th></tr></thead><tbody>{visibleItems.map((item, index) => { const origin = getUseCaseOrigin(item); const itemDate = selectedDateValue(item); const currentDateKey = localDateKey(itemDate); const previousDateKey = index > 0 ? localDateKey(selectedDateValue(visibleItems[index - 1])) : ""; return [currentDateKey !== previousDateKey && <tr key={`date-${item._id}`} className="border-t border-slate-200 bg-violet-50/70 dark:border-slate-700 dark:bg-violet-950/20"><td colSpan="8" className="px-3 py-2"><div className="flex items-center justify-between gap-3 text-xs"><span className="font-bold capitalize text-violet-800 dark:text-violet-200">{dateLabel(itemDate)}</span><span className="text-slate-500">{dateField === "created" ? "Ngày tạo" : "Ngày cập nhật"} · {currentDateKey || "Không rõ"}</span></div></td></tr>, <tr key={item._id} className="border-t border-slate-200 dark:border-slate-700"><td className="max-w-80 px-3 py-3"><p className="font-semibold text-slate-900 dark:text-white">{item.code || "Chưa có mã"} · {item.name}</p><p className="mt-1 truncate text-xs text-slate-500">{item.summary || "Chưa có mục tiêu"}</p></td><td className="px-3 py-3"><Badge tone={origin.tone}>{origin.label}</Badge></td><td className="px-3 py-3"><Badge tone={statusTone[item.status] || "slate"}>{item.status}</Badge></td><td className="px-3 py-3 text-xs">{item.actor || "—"}</td><td className="px-3 py-3 text-xs">{item.createdBy?.fullName || "Không rõ"}</td><td className="whitespace-nowrap px-3 py-3 text-xs text-slate-600 dark:text-slate-300">{formatDocumentDate(item.createdAt)}</td><td className="whitespace-nowrap px-3 py-3 text-xs text-slate-600 dark:text-slate-300">{formatDocumentDate(item.updatedAt)}</td><td className="px-3 py-3 text-right"><Button size="sm" variant="outline" onClick={() => setSelectedItemId(item._id)}>Xem</Button></td></tr>]; })}</tbody></table></div>}
      {filteredItems.length > 0 && <div className="flex flex-wrap items-center justify-between gap-3 text-xs"><span>Trang {currentPage}/{totalPages} · {visibleItems.length} mục</span><div className="flex items-center gap-2"><Select aria-label="Số Use Case mỗi trang" className="h-8 w-28 text-xs" value={pageSize} onChange={(event) => { setPageSize(Number(event.target.value)); setPage(1); }}><option value="10">10 / trang</option><option value="20">20 / trang</option><option value="50">50 / trang</option></Select><Button size="sm" variant="outline" disabled={currentPage === 1} onClick={() => setPage((value) => Math.max(1, value - 1))}>Trước</Button><Button size="sm" variant="outline" disabled={currentPage === totalPages} onClick={() => setPage((value) => Math.min(totalPages, value + 1))}>Sau</Button></div></div>}
    </div> */}
    {selectedItem && createPortal(<div className="pointer-events-none fixed inset-0 z-50 flex justify-end" role="dialog" aria-modal="false" aria-label={`Chi tiết ${selectedItem.code || selectedItem.name}`}><div className="pointer-events-auto flex h-full w-full max-w-5xl flex-col border-l border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-950"><header className="flex shrink-0 items-start justify-between gap-4 border-b border-slate-200 p-5 dark:border-slate-800"><div><p className="text-xs font-bold uppercase tracking-wide text-violet-600">Chi tiết Use Case</p><h3 className="mt-1 text-lg font-bold text-slate-950 dark:text-white">{selectedItem.code || "Chưa có mã"} · {selectedItem.name}</h3><p className="mt-1 text-xs text-slate-500">Có thể chỉnh sửa bản AI sinh trước khi duyệt.</p></div><button type="button" onClick={() => setSelectedItemId("")} className="rounded-lg p-2 text-slate-500 transition hover:bg-slate-100 hover:text-slate-900 dark:hover:bg-slate-800 dark:hover:text-white" aria-label="Đóng chi tiết Use Case"><X className="h-5 w-5" /></button></header><div className="flex-1 overflow-y-auto p-4 sm:p-5"><UseCaseSpecificationCard item={selectedItem} profile={profile} refresh={useCases.refetch} approveUseCase={approveUseCase} confirmOrigin={confirmOrigin} updateUseCase={updateUseCase} /></div></div></div>, document.body)}
    {!intakeOnly && <div className="mt-5 flex flex-wrap items-center justify-between gap-3"><p className="text-xs text-slate-500">Có thể tiếp tục khi ít nhất một Requirement, Use Case hoặc User Story đã được xác nhận.</p><Button variant="outline" disabled={!canContinue} onClick={onNext}>Tiếp tục Test Plan <ArrowRight className="h-4 w-4" /></Button></div>}
  </Card>;
}

function UseCaseList({ title, value, ordered = false }) {
  const rows = Array.isArray(value) ? value.filter(Boolean) : [];
  if (!rows.length) return null;
  const List = ordered ? "ol" : "ul";
  return (
    <section>
      <p className="text-xs font-bold uppercase tracking-wide text-slate-600 dark:text-slate-300">
        {title}
      </p>
      <List
        className={`${ordered ? "list-decimal" : "list-disc"} mt-1 space-y-1 pl-5 text-sm leading-6 text-slate-700 dark:text-slate-200`}
      >
        {rows.map((row, index) => (
          <li key={index}>{row}</li>
        ))}
      </List>
    </section>
  );
}

export function UseCaseDiagram({ item, showInferredRelationships = true }) {
  const svgRef = useRef(null);
  const invalidActor = (value) => /^(?:hệ\s*thống|system|app(?:lication)?|website|cần .+ xác nhận)$/i.test(String(value || "").trim());
  const actors = [item.actor, ...(Array.isArray(item.secondaryActors) ? item.secondaryActors : [])].map((value) => String(value || "").trim()).filter((value) => value && !invalidActor(value));
  const cleanStep = (value) => String(value || "").trim().replace(/^(?:A|Actor)\s*:\s*/i, "").replace(/^(?:\d+)?[a-z]\s*[:.)-]\s*/i, "");
  const meaningful = (value) => value && !/(?:chưa có|cần .+ xác nhận|thực hiện hành vi được nêu)/i.test(value);
  const included = !showInferredRelationships ? [] : [...new Set((Array.isArray(item.mainFlow) ? item.mainFlow : []).filter((step) => /^(?:A|Actor)\s*:/i.test(String(step || ""))).map(cleanStep).filter(meaningful))].slice(0, 8);
  const extended = !showInferredRelationships ? [] : [...new Set([...(Array.isArray(item.alternateFlows) ? item.alternateFlows : []), ...(Array.isArray(item.exceptionFlows) ? item.exceptionFlows : [])].map(cleanStep).filter(meaningful))].slice(0, 6);
  const rows = Math.max(included.length, extended.length, 1);
  const height = Math.max(500, 250 + rows * 82, 180 + Math.ceil(actors.length / 2) * 115);
  const rootY = 120;
  const systemName = item.systemProfile?.name || item.scope || "Hệ thống";
  const safeText = (value, limit = 42) => String(value || "").length > limit ? `${String(value).slice(0, limit - 1)}…` : String(value || "");
  const markerId = `uc-arrow-${String(item._id || item.code || "detail").replace(/[^a-z0-9]/gi, "")}`;
  const downloadSvg = () => {
    if (!svgRef.current) return;
    const source = new XMLSerializer().serializeToString(svgRef.current);
    const blob = new Blob([source], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${String(item.code || "use-case").replace(/[^a-z0-9-_]/gi, "-")}-diagram.svg`;
    anchor.click();
    URL.revokeObjectURL(url);
  };
  const Actor = ({ x, y, label }) => <g aria-label={label}><circle cx={x} cy={y} r="10" fill="white" stroke="#475569" strokeWidth="2" /><path d={`M ${x} ${y + 10} V ${y + 43} M ${x - 17} ${y + 22} H ${x + 17} M ${x} ${y + 43} L ${x - 15} ${y + 63} M ${x} ${y + 43} L ${x + 15} ${y + 63}`} fill="none" stroke="#475569" strokeWidth="2" strokeLinecap="round" /><text x={x} y={y + 82} textAnchor="middle" fill="#334155" fontSize="12" fontWeight="600">{safeText(label, 22)}</text></g>;
  return (
    <section className="mt-4 overflow-hidden rounded-xl border border-slate-200 dark:border-slate-700">
      <div className="flex items-center justify-between gap-3 border-b border-slate-200 bg-slate-50 px-4 py-3 dark:border-slate-700 dark:bg-slate-800/60"><div><p className="text-sm font-bold">Sơ đồ chi tiết {item.code || "Use Case"}</p><p className="mt-0.5 text-xs text-slate-500">Chỉ dùng actor, Basic Flow, Alternate Flow và Exception Flow của Use Case đang xem; không lẫn Use Case khác trong cùng đợt.</p></div><Button type="button" size="sm" variant="outline" onClick={downloadSvg}><Download className="h-4 w-4" /> Tải SVG</Button></div>
      {!actors.length && <div className="border-b border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-100"><strong>Chưa thể vẽ association đúng:</strong> Use Case này chưa có actor bên ngoài hợp lệ. Actor “Hệ thống” không phải actor UML.</div>}
      {showInferredRelationships && !included.length && !extended.length && <div className="border-b border-sky-200 bg-sky-50 px-4 py-3 text-xs text-sky-900 dark:border-sky-900 dark:bg-sky-950/30 dark:text-sky-100">Dữ liệu hiện tại không khai báo hành vi Actor hoặc luồng mở rộng đủ cụ thể. Khi đó một ellipse gốc là biểu diễn UML trung thực; hệ thống không tự bịa Use Case con.</div>}
      <div className="overflow-x-auto bg-white p-3 dark:bg-slate-900">
        <svg ref={svgRef} xmlns="http://www.w3.org/2000/svg" viewBox={`0 0 1040 ${height}`} className="min-w-[900px] w-full" role="img" aria-label={`Sơ đồ chi tiết ${item.code || item.name}`}>
          <defs><marker id={markerId} markerWidth="9" markerHeight="9" refX="8" refY="4.5" orient="auto"><path d="M0,0 L9,4.5 L0,9 z" fill="#7c3aed" /></marker></defs>
          <rect x="220" y="28" width="600" height={height - 56} rx="8" fill="#fafafa" stroke="#64748b" strokeWidth="2" />
          <text x="520" y="54" textAnchor="middle" fill="#1e293b" fontSize="15" fontWeight="700">{safeText(systemName, 65)}</text>
          {actors.map((actor, index) => { const left = index % 2 === 0; const x = left ? 82 : 958; const y = 105 + Math.floor(index / 2) * 115; return <g key={actor}><Actor x={x} y={y} label={actor} /><line x1={left ? x + 22 : x - 22} y1={y + 24} x2={left ? 360 : 680} y2={rootY} stroke="#64748b" strokeWidth="1.8" /></g>; })}
          <ellipse cx="520" cy={rootY} rx="160" ry="42" fill="#ede9fe" stroke="#7c3aed" strokeWidth="2.8" />
          <text x="520" y={rootY - 5} textAnchor="middle" fill="#5b21b6" fontSize="13" fontWeight="700">{safeText(item.code || "Use Case", 26)}</text>
          <text x="520" y={rootY + 15} textAnchor="middle" fill="#1e293b" fontSize="12">{safeText(item.name || "Chưa đặt tên", 48)}</text>
          {included.map((label, index) => { const y = 225 + index * 82; return <g key={`include-${label}`}><ellipse cx="405" cy={y} rx="135" ry="30" fill="#fff" stroke="#64748b" strokeWidth="1.8" /><text x="405" y={y + 4} textAnchor="middle" fill="#1e293b" fontSize="11">{safeText(label, 40)}</text><line x1="485" y1={rootY + 38} x2="430" y2={y - 29} stroke="#7c3aed" strokeWidth="1.5" strokeDasharray="6 5" markerEnd={`url(#${markerId})`} /><text x="430" y={y - 40} fill="#6d28d9" fontSize="11">&lt;&lt;include&gt;&gt;</text></g>; })}
          {extended.map((label, index) => { const y = 225 + index * 82; return <g key={`extend-${label}`}><ellipse cx="650" cy={y} rx="135" ry="30" fill="#fff7ed" stroke="#c2410c" strokeWidth="1.8" /><text x="650" y={y + 4} textAnchor="middle" fill="#7c2d12" fontSize="11">{safeText(label, 40)}</text><line x1="620" y1={y - 29} x2="555" y2={rootY + 38} stroke="#c2410c" strokeWidth="1.5" strokeDasharray="6 5" markerEnd={`url(#${markerId})`} /><text x="590" y={y - 40} fill="#9a3412" fontSize="11">&lt;&lt;extend&gt;&gt;</text></g>; })}
        </svg>
      </div>
    </section>
  );
}

function scenarioStep(rawStep, actor, index, type) {
  const raw = String(rawStep || "").trim();
  const role = raw.match(/^(A|Actor|S|System)\s*:\s*(.+)$/i);
  const reference = raw.match(/^((?:\d+)?[a-z])\s*[:.)-]\s*(.+)$/i);
  if (role) {
    const isSystem = /^(s|system)$/i.test(role[1]);
    return {
      scenario: isSystem ? "S: System" : `A: ${actor || "Actor"}`,
      step:
        type === "main"
          ? index + 1
          : `${type === "alternate" ? "ALT" : "EX"}-${index + 1}`,
      description: role[2],
    };
  }
  return {
    scenario: `A: ${actor || "Actor"}`,
    step:
      reference?.[1] ||
      (type === "main"
        ? index + 1
        : `${type === "alternate" ? "ALT" : "EX"}-${index + 1}`),
    description: reference?.[2] || raw,
  };
}

function ScenarioTable({ title, value, actor, type = "main" }) {
  const rows = (Array.isArray(value) ? value : [])
    .filter(Boolean)
    .map((step, index) => scenarioStep(step, actor, index, type));
  if (!rows.length) return null;
  return (
    <section className="overflow-hidden rounded-lg border border-slate-200 dark:border-slate-700">
      <div className="border-b border-slate-200 bg-slate-50 px-3 py-2 dark:border-slate-700 dark:bg-slate-800/60">
        <p className="text-sm font-bold text-slate-800 dark:text-slate-100">
          {title}
        </p>
      </div>
      <div className="overflow-x-auto">
        <table className="min-w-[620px] w-full border-collapse text-left text-sm">
          <thead className="bg-slate-50 text-xs font-bold uppercase tracking-wide text-slate-600 dark:bg-slate-800 dark:text-slate-200">
            <tr>
              <th className="w-40 border-r border-slate-200 px-3 py-2.5 dark:border-slate-700">
                Kịch bản
              </th>
              <th className="w-28 border-r border-slate-200 px-3 py-2.5 dark:border-slate-700">
                Bước
              </th>
              <th className="px-3 py-2.5">Mô tả</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => (
              <tr
                key={`${row.step}-${index}`}
                className="border-t border-slate-200 align-top dark:border-slate-700"
              >
                <td className="border-r border-slate-200 px-3 py-3 font-semibold text-slate-700 dark:border-slate-700 dark:text-slate-200">
                  {row.scenario}
                </td>
                <td className="border-r border-slate-200 px-3 py-3 font-medium text-slate-600 dark:border-slate-700 dark:text-slate-300">
                  {row.step}
                </td>
                <td className="px-3 py-3 leading-6 text-slate-800 dark:text-slate-100">
                  {row.description}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function registryOrigin(type, item) {
  if (type === "System Profile") return item.mode === "GitHubE2E" ? { label: "Phân tích GitHub", tone: "blue" } : { label: "Thiết lập thủ công", tone: "slate" };
  if (type === "Requirement") return item.source?.type === "ImportedCustomerDocument" ? { label: "Tài liệu khách hàng", tone: "blue" } : { label: "Nguồn yêu cầu", tone: "slate" };
  if (type === "Use Case") { const origin = getUseCaseOrigin(item); return { label: origin.label, tone: origin.tone }; }
  if (type === "User Story") return item.source === "AI" ? { label: "AI", tone: "purple" } : item.source === "GitHub" ? { label: "GitHub", tone: "blue" } : item.source === "ImportedDocument" ? { label: "Tài liệu User Story", tone: "blue" } : { label: "Thủ công", tone: "slate" };
  if (type === "Test Plan") return item.origin === "AI" ? { label: "AI", tone: "purple" } : item.origin === "Rule" ? { label: "Quy tắc hệ thống", tone: "blue" } : item.origin === "Board" ? { label: "Test Board", tone: "blue" } : item.origin === "ImportedDocument" ? { label: "Tài liệu nhập", tone: "blue" } : item.origin === "Manual" ? { label: "Thủ công", tone: "slate" } : { label: "Chưa ghi nhận", tone: "amber" };
  if (type === "Test Suite") return item.origin === "SystemE2E" ? { label: "Tự tạo E2E", tone: "blue" } : item.origin === "Imported" ? { label: "Nhập dữ liệu", tone: "blue" } : { label: "Thủ công", tone: "slate" };
  const [label, tone] = testCaseOrigin(item);
  return { label, tone };
}

function RegisterSourceDocument({ record, documents, project, profileId }) {
  if (record.type !== "Test Case") return <span aria-label="Không áp dụng" className="text-slate-400">—</span>;
  const source = getTestCaseSource(record.item, documents);
  if (!source) return <span className="text-xs text-slate-500 dark:text-slate-400">{record.item.generatedFrom === "Manual" ? "Chưa gắn nguồn chính" : "Chưa xác định tài liệu nguồn"}</span>;

  const label = [source.code, source.title].filter(Boolean).join(" · ");
  const url = source.documentId && `/documents?${new URLSearchParams({ project, profile: profileId, type: source.type, document: source.documentId })}`;
  return <div className="space-y-1 text-xs">
    <p className="font-semibold text-slate-600 dark:text-slate-300">{source.type}</p>
    {url
      ? <Link className="block break-words font-medium text-violet-700 underline-offset-2 hover:underline dark:text-violet-300" to={url}>{label}</Link>
      : <p className="break-words font-medium">{label}</p>}
  </div>;
}

function DocumentRegister({ project, profile, profiles, requirements, useCases, stories, plans, suites, cases, setActiveStep, onResolveGap }) {
  const [typeFilter, setTypeFilter] = useState("All");
  const [sourceFilter, setSourceFilter] = useState("All");
  const [functionalGroup, setFunctionalGroup] = useState("");
  const { data: functionalGroups } = useFunctionalGroups(project);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const profileId = String(profile?._id || "");
  const [finalizations, setFinalizations] = useState(profile?.workflow?.finalizations || []);
  const [finalizationGap, setFinalizationGap] = useState([]);
  useEffect(() => setFinalizations(profile?.workflow?.finalizations || []), [profile?._id, profile?.workflow?.finalizations?.length]);
  const approvedPlan = [...plans].filter((item) => item.approvalStatus === "Approved").sort((left, right) => new Date(right.approvedAt || right.updatedAt || 0) - new Date(left.approvedAt || left.updatedAt || 0))[0];
  const approvedCases = approvedPlan ? cases.filter((item) => item.status === "Approved" && String(item.e2e?.testPlan?._id || item.e2e?.testPlan || "") === String(approvedPlan._id)) : [];
  const latestFinalization = finalizations[finalizations.length - 1];
  const basisUpdatedAt = new Map([...requirements, ...useCases, ...stories].map((item) => [String(item._id), new Date(item.updatedAt || item.createdAt || 0).getTime()]));
  const changedSinceFinalization = (latestFinalization?.basis?.versions || []).filter((item) => (basisUpdatedAt.get(String(item.id)) || 0) > new Date(item.updatedAt || 0).getTime()).length;
  const finalize = useMutation({ mutationFn: () => e2eApi.finalizeDocumentation(profileId), onSuccess: (result) => { setFinalizationGap([]); setFinalizations(result.profile?.workflow?.finalizations || [...finalizations, result.finalization]); toast.success(`Đã đóng băng bộ tài liệu revision ${result.finalization.revision}.`); }, onError: (error) => { const gaps = Array.isArray(error.details?.uncoveredBasis) ? error.details.uncoveredBasis : []; setFinalizationGap(gaps); toast.error(error.message || "Không thể hoàn tất bộ tài liệu.", gaps.length ? { description: gaps.slice(0, 3).map((item) => `${item.code ? `${item.code} · ` : ""}${item.title}`).join("; ") } : undefined); } });
  const groupLookup = new Map([...requirements, ...useCases, ...stories, ...cases].map((item) => [String(item._id), item]));
  const suiteGroups = new Map(suites.map((suite) => [String(suite._id), inheritedGroupLabels(cases.filter((item) => String(item.testSuite?._id || item.testSuite) === String(suite._id)).map((item) => item._id), groupLookup)]));
  const records = [
    ...profiles.filter((item) => String(item._id) === profileId).map((item) => ({ id: item._id, type: "System Profile", name: item.name, status: item.status, item, step: "requirement" })),
    ...requirements.map((item) => ({ id: item._id, type: "Requirement", name: `${item.requirementId || "Requirement"} · ${item.title}`, status: item.status, item, step: "requirement" })),
    ...useCases.map((item) => ({ id: item._id, type: "Use Case", name: item.name, status: item.status, item, step: "usecase" })),
    ...stories.map((item) => ({ id: item._id, type: "User Story", name: item.title, status: item.approvalStatus, item, step: "story" })),
    ...plans.map((item) => ({ id: item._id, type: "Test Plan", name: item.name, status: item.approvalStatus, item: { ...item, relatedFunctionalGroups: inheritedGroupLabels([...(item.requirements || []), ...(item.useCases || []), ...(item.userStories || []), ...(item.testCases || [])], groupLookup) }, step: "plan" })),
    ...suites.map((item) => ({ id: item._id, type: "Test Suite", name: item.name, status: "Ready", item: { ...item, relatedFunctionalGroups: suiteGroups.get(String(item._id)) }, step: "suite" })),
    ...cases.map((item) => ({ id: item._id, type: "Test Case", name: item.title, status: item.status, item, step: "testcase" })),
  ].map((record) => ({ ...record, source: registryOrigin(record.type, record.item) }));
  const filtered = records.filter((record) => {
    const term = search.trim().toLocaleLowerCase();
    return matchesFunctionalGroup(record.item, functionalGroup) && (typeFilter === "All" || record.type === typeFilter) && (sourceFilter === "All" || record.source.label === sourceFilter) && (!term || [record.name, record.item.code, record.item.testCaseId].some((value) => String(value || "").toLocaleLowerCase().includes(term)));
  }).sort((a, b) => new Date(b.item.updatedAt || b.item.createdAt || 0) - new Date(a.item.updatedAt || a.item.createdAt || 0));
  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const pageRows = filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  const typeCount = Object.fromEntries(["System Profile", "Requirement", "Use Case", "User Story", "Test Plan", "Test Suite", "Test Case"].map((type) => [type, records.filter((record) => record.type === type).length]));
  const sourceOptions = [...new Set(records.map((record) => record.source.label))];
  return <Card className="document-stage p-5">
    <div className="document-stage-title document-tone-green"><SectionTitle title="Hoàn tất và xuất tài liệu" description="Đóng băng phiên bản Test Basis, Test Plan, Test Case đã duyệt, cấu hình sinh, giả định, evidence và traceability. Bước này không chạy test, không tạo automation hay bug." /></div>
    {!profileId ? <p className="mt-5 rounded-lg border border-dashed p-4 text-sm text-slate-500">Chọn System Profile trước để xem danh mục tài liệu theo phạm vi.</p> : <>
      <section className="mt-5 rounded-xl border border-indigo-200 bg-indigo-50 p-4 dark:border-violet-900 dark:bg-violet-950/20"><div className="flex flex-wrap items-start justify-between gap-3"><div><p className="font-semibold">Documentation baseline</p><p className="mt-1 text-xs leading-5 text-slate-600 dark:text-slate-300">{approvedPlan ? `Test Plan “${approvedPlan.name}” đã duyệt` : "Chưa có Test Plan đã duyệt"} · {approvedCases.length} Test Case đã duyệt thuộc Test Plan này · {finalizations.length} revision đã đóng băng.</p></div><Button disabled={!approvedPlan || !approvedCases.length || finalize.isPending} onClick={() => { if (window.confirm("Đóng băng phiên bản tài liệu hiện tại? Thay đổi nguồn sau này sẽ tạo revision mới, không sửa ngược bản này.")) finalize.mutate(); }}>{finalize.isPending ? "Đang hoàn tất…" : "Hoàn tất revision mới"}</Button></div>{finalizations.length > 0 && <div className="mt-3 flex flex-wrap gap-2">{finalizations.map((item) => <Badge key={item.revision} tone="green">Revision {item.revision} · {formatDocumentDate(item.finalizedAt)}</Badge>)}</div>}</section>
      {finalizationGap.length > 0 && <section className="mt-4 rounded-xl border border-rose-300 bg-rose-50 p-4 text-rose-950 dark:border-rose-900 dark:bg-rose-950/20 dark:text-rose-100"><div><p className="font-semibold">Chưa thể hoàn tất revision</p><p className="mt-1 text-xs">Hệ thống đã kiểm tra các Test Case <b>Approved</b> thuộc đúng Test Plan và không tìm thấy traceability tới các nguồn sau:</p></div><ul className="mt-3 space-y-3">{finalizationGap.map((item) => <li key={`${item.type}-${item.id}`} className="rounded-xl border border-rose-200 bg-white/80 p-3 text-xs dark:border-rose-900 dark:bg-slate-950/30"><div className="flex flex-wrap items-start justify-between gap-3"><div><div className="flex flex-wrap items-center gap-2"><Badge tone="red">{item.level}</Badge><b>{item.type}</b>{item.code && <span className="font-mono text-[11px] text-slate-500">{item.code}</span>}</div><p className="mt-2 text-sm font-semibold">{item.title}</p><div className="mt-2 grid gap-1 text-[11px] leading-5 text-rose-800 dark:text-rose-200"><p><b>Lỗi ở đâu:</b> không có Test Case Approved nào liên kết ID của Test Basis này.</p><p><b>Cần làm:</b> tạo Test Case từ đúng nguồn này, sau đó gửi QA duyệt.</p><p><b>Đạt khi:</b> Test Case có trạng thái Approved và traceability chứa Test Basis này.</p></div></div><Button size="sm" onClick={() => onResolveGap?.(item)}>Tạo Test Case cho nguồn này</Button></div></li>)}</ul><p className="mt-3 text-[11px]">Sau khi Test Case được duyệt, quay lại “Hoàn tất &amp; xuất file” và bấm hoàn tất revision lần nữa.</p></section>}
      <SuiteHandoffPanel key={profileId} project={project} profile={profileId} onOrganize={() => setActiveStep("suite")} />
      <div className="document-stage-title document-tone-blue mt-5"><SectionTitle title="Danh mục và xuất file" description="Xuất DOCX/PDF cho Test Plan; XLSX/CSV cho Test Case, traceability và coverage bằng các nút xuất trong từng tài liệu." /></div>
      <div className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-7">{Object.entries(typeCount).map(([type, count]) => <button type="button" key={type} onClick={() => { setTypeFilter(type); setPage(1); }} className={`rounded-xl border p-3 text-left ${typeFilter === type ? "border-violet-500 bg-violet-100 dark:border-violet-800 dark:bg-violet-950/30" : "border-slate-200 dark:border-slate-700"}`}><p className="text-xl font-bold">{count}</p><p className="mt-1 text-xs text-slate-600 dark:text-slate-300">{type}</p></button>)}</div>
      <div className="document-toolbar document-form mt-5 flex flex-wrap gap-2"><FunctionalGroupFilter groups={functionalGroups?.groups} value={functionalGroup} onChange={(value) => { setFunctionalGroup(value); setPage(1); }} /><FunctionalGroupReview project={project} /><Input className="h-9 w-64 text-xs" value={search} placeholder="Tìm tên, mã hoặc Test Case ID…" onChange={(event) => { setSearch(event.target.value); setPage(1); }} /><Select className="h-9 min-w-40 text-xs" value={typeFilter} onChange={(event) => { setTypeFilter(event.target.value); setPage(1); }}><option value="All">Tất cả loại tài liệu</option>{Object.keys(typeCount).map((type) => <option key={type} value={type}>{type}</option>)}</Select><Select className="h-9 min-w-44 text-xs" value={sourceFilter} onChange={(event) => { setSourceFilter(event.target.value); setPage(1); }}><option value="All">Tất cả nguồn tạo</option>{sourceOptions.map((source) => <option key={source} value={source}>{source}</option>)}</Select></div>
      <div className="mt-4 overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700"><table className="min-w-[1210px] w-full text-left text-sm"><thead className="bg-indigo-100 text-xs font-bold uppercase tracking-wide text-indigo-950 dark:bg-slate-800 dark:text-indigo-100"><tr><th className="px-3 py-3">Tài liệu</th><th className="px-3 py-3">Loại</th><th className="px-3 py-3">Nguồn</th><th scope="col" className="min-w-52 px-3 py-3">Tài liệu nguồn</th><th className="px-3 py-3">Trạng thái</th><th className="px-3 py-3">Chất lượng</th><th className="px-3 py-3">Người tạo</th><th className="px-3 py-3">Ngày tạo</th><th className="px-3 py-3">Cập nhật</th><th className="px-3 py-3 text-right">Thao tác</th></tr></thead><tbody>{pageRows.map((record) => <tr key={`${record.type}-${record.id}`} className="document-list-row border-t border-slate-200 dark:border-slate-700"><td className="max-w-96 px-3 py-3 font-semibold">{record.name || "Chưa đặt tên"}{["Requirement", "Use Case", "User Story", "Test Case"].includes(record.type) && <span className="mt-1 block text-xs font-normal text-violet-700 dark:text-violet-300">{documentGroup(record.item)}</span>}</td><td className="px-3 py-3 text-xs">{record.type}</td><td className="px-3 py-3"><Badge tone={record.source.tone}>{record.source.label}</Badge></td><td className="max-w-72 px-3 py-3"><RegisterSourceDocument record={record} documents={groupLookup} project={project} profileId={profileId} /></td><td className="px-3 py-3"><Badge tone={statusTone[record.status] || "slate"}>{record.status || "—"}</Badge></td><td className="px-3 py-3"><DocumentQualityBadge quality={record.item.quality} /></td><td className="px-3 py-3 text-xs">{record.item.createdBy?.fullName || "Không rõ"}</td><td className="whitespace-nowrap px-3 py-3 text-xs">{formatDocumentDate(record.item.createdAt)}</td><td className="whitespace-nowrap px-3 py-3 text-xs">{formatDocumentDate(record.item.updatedAt)}</td><td className="px-3 py-3 text-right"><Button size="sm" variant="outline" onClick={() => setActiveStep(record.step)}>Mở</Button></td></tr>)}</tbody></table></div>
      {!pageRows.length && <p className="mt-4 rounded-lg border border-dashed p-4 text-sm text-slate-500">Không có tài liệu khớp điều kiện lọc.</p>}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-xs"><span>{filtered.length} tài liệu · Trang {currentPage}/{totalPages}</span><div className="flex items-center gap-2"><Select className="h-8 w-28 text-xs" value={pageSize} onChange={(event) => { setPageSize(Number(event.target.value)); setPage(1); }}><option value="10">10 / trang</option><option value="20">20 / trang</option><option value="50">50 / trang</option></Select><Button size="sm" variant="outline" disabled={currentPage === 1} onClick={() => setPage((value) => Math.max(1, value - 1))}>Trước</Button><Button size="sm" variant="outline" disabled={currentPage === totalPages} onClick={() => setPage((value) => Math.min(totalPages, value + 1))}>Sau</Button></div></div>
    </>}
  </Card>;
}

function getUseCaseOrigin(item) {
  if (item.origin === "Manual") return { key: "Manual", label: "Use Case nhập tay", tone: "slate", detail: "Use Case nguồn do người dùng nhập trực tiếp" };
  if (item.origin === "AIProfile") return { key: "AIProfile", label: "Dẫn xuất AI từ Requirement", tone: "purple", detail: "Tài liệu dẫn xuất từ Requirement đã Baseline" };
  if (item.origin === "ImportedDocument" || item.evidence?.source === "UploadedUseCaseDocument") return { key: "ImportedDocument", label: "Tài liệu Use Case nguồn", tone: "blue", detail: item.originDetail?.fileName || item.evidence?.fileName || "Tài liệu đã tải lên" };
  return { key: "Legacy", label: "Chưa xác định nguồn", tone: "amber", detail: "Tạo trước khi hệ thống theo dõi nguồn" };
}

function formatDocumentDate(value) {
  if (!value) return "Chưa có dữ liệu";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Chưa có dữ liệu" : date.toLocaleString("vi-VN", { dateStyle: "short", timeStyle: "short" });
}

const useCaseEditForm = (item) => ({
  code: item.code || "",
  name: item.name || "",
  actor: item.actor || "",
  secondaryActors: (item.secondaryActors || []).join("\n"),
  scope: item.scope || "",
  level: item.level || "User-goal",
  risk: item.risk || "Medium",
  summary: item.summary || "",
  trigger: item.trigger || "",
  preconditions: (item.preconditions || []).join("\n"),
  mainFlow: (item.mainFlow || []).join("\n"),
  alternateFlows: (item.alternateFlows || []).join("\n"),
  exceptionFlows: (item.exceptionFlows || []).join("\n"),
  postconditions: (item.postconditions || []).join("\n"),
  minimumGuarantees: (item.minimumGuarantees || []).join("\n"),
  businessRules: (item.businessRules || []).join("\n"),
  assumptions: (item.assumptions || []).join("\n"),
  dependencies: (item.dependencies || []).join("\n"),
  stakeholders: (item.stakeholders || []).join("\n"),
  specialRequirements: (item.specialRequirements || []).join("\n"),
});

function UseCaseEditForm({ item, mutation, onCancel, onSaved }) {
  const [form, setForm] = useState(() => useCaseEditForm(item));
  useEffect(() => setForm(useCaseEditForm(item)), [item._id, item.updatedAt]);
  const update = (key, value) => setForm((current) => ({ ...current, [key]: value }));
  const required = form.code.trim() && form.name.trim() && form.actor.trim() && form.scope.trim() && form.summary.trim() && form.trigger.trim() && lines(form.preconditions).length && lines(form.mainFlow).length && lines(form.postconditions).length;
  const save = () => mutation.mutate({
    id: item._id,
    body: {
      ...form,
      secondaryActors: lines(form.secondaryActors),
      stakeholders: lines(form.stakeholders),
      specialRequirements: lines(form.specialRequirements),
      preconditions: lines(form.preconditions),
      mainFlow: lines(form.mainFlow),
      alternateFlows: lines(form.alternateFlows),
      exceptionFlows: lines(form.exceptionFlows),
      postconditions: lines(form.postconditions),
      minimumGuarantees: lines(form.minimumGuarantees),
      businessRules: lines(form.businessRules),
      assumptions: lines(form.assumptions),
      dependencies: lines(form.dependencies),
    },
  }, { onSuccess: onSaved });
  return <div className="space-y-5">
    <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs leading-5 text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-100">Nội dung do AI sinh chỉ là bản nháp. Khi lưu thay đổi, trạng thái đã duyệt hoặc chờ duyệt sẽ trở về Draft để kiểm tra lại.</div>
    <div className="grid gap-4 md:grid-cols-2">
      <Field label="Mã Use Case *"><Input value={form.code} onChange={(e) => update("code", e.target.value)} /></Field>
      <Field label="Tên Use Case *"><Input value={form.name} onChange={(e) => update("name", e.target.value)} /></Field>
      <Field label="Actor chính *"><Input value={form.actor} onChange={(e) => update("actor", e.target.value)} /></Field>
      <Field label="Actor phụ" hint="Mỗi dòng một actor."><Textarea rows={3} value={form.secondaryActors} onChange={(e) => update("secondaryActors", e.target.value)} /></Field>
      <Field label="Phạm vi *"><Input value={form.scope} onChange={(e) => update("scope", e.target.value)} /></Field>
      <Field label="Mức độ ưu tiên *"><Select value={form.risk} onChange={(e) => update("risk", e.target.value)}>{["Critical", "High", "Medium", "Low"].map((value) => <option key={value}>{value}</option>)}</Select></Field>
      <Field label="Mô tả tóm tắt *"><Textarea rows={3} value={form.summary} onChange={(e) => update("summary", e.target.value)} /></Field>
      <Field label="Trigger / điều kiện kích hoạt *"><Textarea rows={3} value={form.trigger} onChange={(e) => update("trigger", e.target.value)} /></Field>
      <Field label="Pre-conditions *" hint="Mỗi dòng một điều kiện."><Textarea rows={4} value={form.preconditions} onChange={(e) => update("preconditions", e.target.value)} /></Field>
      <Field label="Post-conditions *" hint="Mỗi dòng một kết quả."><Textarea rows={4} value={form.postconditions} onChange={(e) => update("postconditions", e.target.value)} /></Field>
      <Field label="Bảo đảm tối thiểu khi thất bại"><Textarea rows={3} value={form.minimumGuarantees} onChange={(e) => update("minimumGuarantees", e.target.value)} /></Field>
      <Field label="Basic Flow *" hint="Mỗi dòng một bước; A: Actor, S: System."><Textarea rows={7} value={form.mainFlow} onChange={(e) => update("mainFlow", e.target.value)} /></Field>
      <Field label="Luồng lỗi / ngoại lệ"><Textarea rows={7} value={form.exceptionFlows} onChange={(e) => update("exceptionFlows", e.target.value)} /></Field>
      <Field label="Luồng thay thế"><Textarea rows={4} value={form.alternateFlows} onChange={(e) => update("alternateFlows", e.target.value)} /></Field>
      <Field label="Business Rules"><Textarea rows={4} value={form.businessRules} onChange={(e) => update("businessRules", e.target.value)} /></Field>
      <Field label="Giả định"><Textarea rows={3} value={form.assumptions} onChange={(e) => update("assumptions", e.target.value)} /></Field>
      <Field label="Phụ thuộc"><Textarea rows={3} value={form.dependencies} onChange={(e) => update("dependencies", e.target.value)} /></Field>
    </div>
    <div className="flex justify-end gap-2 border-t border-slate-200 pt-4 dark:border-slate-700"><Button variant="outline" onClick={onCancel} disabled={mutation.isPending}>Hủy</Button><Button onClick={save} disabled={!required || mutation.isPending}>{mutation.isPending ? "Đang lưu…" : "Lưu thay đổi"}</Button></div>
  </div>;
}

function UseCaseSpecificationCard({ item, profile, refresh, approveUseCase, confirmOrigin, updateUseCase }) {
  const approved = item.status === "Approved";
  const origin = getUseCaseOrigin(item);
  const [activeTab, setActiveTab] = useState("specification");
  const [editing, setEditing] = useState(false);
  const [supplementOpen, setSupplementOpen] = useState(false);
  const [supplementResult, setSupplementResult] = useState(null);
  const [selectedChanges, setSelectedChanges] = useState({});
  const supplementDocument = useMutation({
    mutationFn: (file) => e2eApi.supplementUseCasesDocument(profile._id, file, item._id),
    onSuccess: (result) => {
      const defaults = {};
      (result.proposals || []).forEach((proposal, proposalIndex) => proposal.changes?.forEach((change) => { defaults[`${proposalIndex}-${change.field}`] = Boolean(change.safeDefault); }));
      setSelectedChanges(defaults);
      setSupplementResult(result);
      toast.success(result.message || "Đã phân tích tài liệu; chưa thay đổi Use Case.");
    },
    onError: (error) => toast.error(error.message || "Không thể phân tích tài liệu bổ sung."),
  });
  const applySupplement = useMutation({
    mutationFn: ({ proposal, proposalIndex }) => {
      const patch = Object.fromEntries((proposal.changes || []).filter((change) => selectedChanges[`${proposalIndex}-${change.field}`]).map((change) => [change.field, change.proposed]));
      return e2eApi.applyUseCaseSupplement(item._id, { patch, source: supplementResult?.source });
    },
    onSuccess: () => { toast.success("Đã cập nhật Use Case; cần rà soát lại trước khi duyệt."); setSupplementResult(null); refresh?.(); },
    onError: (error) => toast.error(error.message || "Không thể áp dụng thay đổi."),
  });
  const createSupplementUseCase = useMutation({
    mutationFn: ({ proposal }) => e2eApi.createUseCaseFromSupplement(profile._id, { patch: proposal.patch, source: supplementResult?.source }),
    onSuccess: () => { toast.success("Đã tạo Use Case nháp mới từ tài liệu."); refresh?.(); },
    onError: (error) => toast.error(error.message || "Không thể tạo Use Case mới."),
  });
  useEffect(() => setEditing(false), [item._id]);
  const tabs = [
    ["specification", "Đặc tả & luồng"],
    ["diagram", "Sơ đồ Use Case"],
    ["overview", "Tổng quan"],
  ];
  return (
    <article className="min-h-full rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-700 dark:bg-slate-900">
      <div className="flex flex-col gap-3 border-b border-slate-200 p-4 dark:border-slate-700 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={statusTone[item.status] || "slate"}>
              {item.status}
            </Badge>
            <Badge tone={origin.tone}>{origin.label}</Badge>
            <DocumentQualityBadge quality={item.quality} />
            <Badge
              tone={
                item.risk === "Critical"
                  ? "red"
                  : item.risk === "High"
                    ? "amber"
                    : "blue"
              }
            >
              {item.risk || "Medium"}
            </Badge>
            <span className="text-xs font-semibold text-slate-500">
              {item.code || "Chưa có mã"}
            </span>
          </div>
          <h3 className="mt-2 text-base font-bold text-slate-900 dark:text-white">
            {item.name || "Use Case chưa đặt tên"}
          </h3>
          <p className="mt-1 text-xs text-slate-500">Nguồn: {origin.detail}</p>
        </div>
        <p className="shrink-0 text-sm font-medium text-slate-600 dark:text-slate-300">
          Actor chính:{" "}
          <span className="font-semibold text-slate-900 dark:text-white">
            {item.actor || "Chưa khai báo"}
          </span>
          {!!item.secondaryActors?.length && <span className="mt-1 block text-xs font-normal text-slate-500">Actor phụ: {item.secondaryActors.join(", ")}</span>}
        </p>
      </div>
      <nav className="sticky top-0 z-10 flex items-center gap-1 overflow-x-auto border-b border-slate-200 bg-white/95 px-4 py-2 backdrop-blur dark:border-slate-700 dark:bg-slate-900/95" aria-label="Nội dung chi tiết Use Case">
        {!editing && tabs.map(([key, label]) => <button key={key} type="button" onClick={() => setActiveTab(key)} className={`whitespace-nowrap rounded-lg px-3 py-2 text-sm font-semibold transition ${activeTab === key ? "bg-violet-600 text-white shadow-sm" : "text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"}`}>{label}</button>)}
        <div className="ml-auto flex flex-wrap gap-2"><Button size="sm" variant={supplementOpen ? "default" : "outline"} onClick={() => setSupplementOpen((value) => !value)}><FileUp className="mr-1 h-4 w-4" />Bổ sung từ tài liệu</Button><Button size="sm" variant={editing ? "default" : "outline"} onClick={() => setEditing((value) => !value)}>{editing ? "Đóng chỉnh sửa" : "Chỉnh sửa"}</Button></div>
      </nav>
      <div className="p-4 pb-20">
        {supplementOpen && <div className="mb-5 space-y-3 rounded-xl border border-sky-200 bg-sky-50/60 p-4 dark:border-sky-900 dark:bg-sky-950/20"><div><p className="font-semibold">Bổ sung thông tin và tách Use Case từ tài liệu</p><p className="mt-1 text-xs leading-5 text-slate-600 dark:text-slate-300">Tài liệu sẽ được đối chiếu với Use Case này. AI có thể đề xuất điền các trường còn thiếu và phát hiện hành trình mới; không thay đổi dữ liệu cho đến khi bạn chọn.</p></div><label className="inline-flex h-10 cursor-pointer items-center justify-center rounded-lg bg-violet-600 px-4 text-sm font-semibold text-white hover:bg-violet-700"><FileUp className="mr-2 h-4 w-4" />{supplementDocument.isPending ? "Đang phân tích…" : "Chọn tài liệu bổ sung"}<input className="hidden" type="file" accept=".pdf,.doc,.docx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document" disabled={supplementDocument.isPending} onChange={(event) => { const file = event.target.files?.[0]; if (file) supplementDocument.mutate(file); event.target.value = ""; }} /></label>{supplementResult && <div className="space-y-3 border-t border-sky-200 pt-3 dark:border-sky-800"><p className="text-xs font-semibold">{supplementResult.proposals?.length || 0} đề xuất từ {supplementResult.source?.fileName || "tài liệu"}</p>{(supplementResult.proposals || []).map((proposal, proposalIndex) => <div key={`${proposal.targetUseCaseId || "new"}-${proposalIndex}`} className="rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-900"><div className="flex flex-wrap items-center justify-between gap-2"><div><p className="text-sm font-semibold">{proposal.targetName || "Use Case mới"}</p><p className="text-xs font-semibold text-amber-700 dark:text-amber-300">{proposal.kind === "update" ? "Bổ sung cho Use Case hiện tại" : proposal.kind === "new" ? "Phát hiện Use Case mới" : "Cần QA xác nhận"}</p></div>{proposal.kind === "new" ? <Button size="sm" disabled={createSupplementUseCase.isPending || !proposal.patch?.name || !proposal.patch?.actor} onClick={() => createSupplementUseCase.mutate({ proposal })}>{createSupplementUseCase.isPending ? "Đang tạo…" : "Tạo Use Case nháp"}</Button> : <Button size="sm" disabled={applySupplement.isPending || !(proposal.changes || []).some((change) => selectedChanges[`${proposalIndex}-${change.field}`])} onClick={() => applySupplement.mutate({ proposal, proposalIndex })}>{applySupplement.isPending ? "Đang áp dụng…" : "Áp dụng mục đã chọn"}</Button>}</div>{proposal.kind !== "new" && <div className="mt-2 space-y-2">{(proposal.changes || []).map((change) => <label key={change.field} className="flex cursor-pointer items-start gap-2 rounded border border-slate-200 p-2 text-xs dark:border-slate-700"><input type="checkbox" className="mt-0.5 accent-violet-600" checked={Boolean(selectedChanges[`${proposalIndex}-${change.field}`])} onChange={(event) => setSelectedChanges((current) => ({ ...current, [`${proposalIndex}-${change.field}`]: event.target.checked }))} /><span><strong className="capitalize">{change.field.replace(/([A-Z])/g, " $1")}</strong><span className="mt-1 block text-slate-500">Hiện tại: {Array.isArray(change.current) ? change.current.join(" · ") || "—" : change.current || "—"}</span><span className="block font-medium text-violet-700 dark:text-violet-300">Đề xuất: {Array.isArray(change.proposed) ? change.proposed.join(" · ") : change.proposed}</span></span></label>)}</div>}{proposal.evidence?.length > 0 && <p className="mt-2 text-xs text-slate-500">Căn cứ: {proposal.evidence.join(" · ")}</p>}</div>)}</div>}</div>}
        {editing && <UseCaseEditForm item={item} mutation={updateUseCase} onCancel={() => setEditing(false)} onSaved={() => setEditing(false)} />}
        {!editing && <>
        {activeTab === "specification" && <div className="space-y-5">
          <div className="grid gap-3 rounded-lg bg-slate-50 p-3 text-sm dark:bg-slate-800/60 sm:grid-cols-2"><div><p className="text-xs font-bold uppercase tracking-wide text-slate-500">Mô tả tóm tắt</p><p className="mt-1 leading-6 text-slate-700 dark:text-slate-200">{item.summary || "Chưa khai báo"}</p></div><div><p className="text-xs font-bold uppercase tracking-wide text-slate-500">Trigger / kích hoạt</p><p className="mt-1 leading-6 text-slate-700 dark:text-slate-200">{item.trigger || "Chưa khai báo"}</p></div></div>
          <DocumentQualityNotice quality={item.quality} action="duyệt Use Case" />
          {!!item.minimumGuarantees?.length && <UseCaseList title="Bảo đảm tối thiểu khi thất bại" value={item.minimumGuarantees} />}
          <div className="grid gap-x-8 gap-y-5 rounded-xl border border-slate-200 p-4 dark:border-slate-700 md:grid-cols-2"><UseCaseList title="Pre-conditions / Tiền điều kiện" value={item.preconditions} /><UseCaseList title="Post-conditions / Hậu điều kiện" value={item.postconditions} /><UseCaseList title="Actor phụ" value={item.secondaryActors} /><UseCaseList title="Quy tắc nghiệp vụ" value={item.businessRules} /><UseCaseList title="Giả định" value={item.assumptions} /><UseCaseList title="Phụ thuộc" value={item.dependencies} /></div>
          <ScenarioTable title="Basic Flow / Luồng chính" value={item.mainFlow} actor={item.actor} />
          <ScenarioTable title="Luồng thay thế" value={item.alternateFlows} actor={item.actor} type="alternate" />
          <ScenarioTable title="Luồng lỗi / ngoại lệ" value={item.exceptionFlows} actor={item.actor} type="exception" />
        </div>}
        {activeTab === "diagram" && <UseCaseDiagram item={item} />}
        {activeTab === "overview" && <div className="space-y-4">
          <SourceEvidence item={item} kind="UseCase" />
          <UseCaseList title="Bên liên quan" value={item.stakeholders} />
          <UseCaseList title="Yêu cầu đặc biệt" value={item.specialRequirements} />
          <div className="grid gap-3 rounded-lg bg-slate-50 p-4 text-sm dark:bg-slate-800/60 sm:grid-cols-2"><div><p className="text-xs font-bold uppercase tracking-wide text-slate-500">Mục tiêu nghiệp vụ</p><p className="mt-1 leading-6">{item.summary || "Chưa khai báo"}</p></div><div><p className="text-xs font-bold uppercase tracking-wide text-slate-500">Nguồn tạo</p><p className="mt-1 leading-6">{origin.detail}</p></div></div>
          <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-slate-500"><span>Tạo: {formatDocumentDate(item.createdAt)}</span><span>Cập nhật: {formatDocumentDate(item.updatedAt)}</span>{item.approvedAt && <span>Duyệt: {formatDocumentDate(item.approvedAt)}</span>}</div>
          {origin.key === "Legacy" && <div className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-100"><span className="font-medium">Xác nhận nguồn lịch sử:</span><Select aria-label="Xác nhận nguồn tạo Use Case" className="h-8 min-w-48 bg-white text-xs dark:bg-slate-900" defaultValue="" disabled={confirmOrigin?.isPending} onChange={(event) => { if (event.target.value) confirmOrigin?.mutate({ id: item._id, origin: event.target.value }); }}><option value="">Chọn nguồn thực tế</option><option value="Manual">QA soạn thủ công</option><option value="AIProfile">AI gợi ý từ Profile</option><option value="ImportedDocument">Trích xuất từ tài liệu</option></Select></div>}
        </div>}
        </>}
      </div>
      {!approved && !editing && (
        <div className="sticky bottom-0 flex justify-end border-t border-slate-200 bg-white/95 p-3 backdrop-blur dark:border-slate-700 dark:bg-slate-900/95">
          <Button
            size="sm"
            onClick={() => { const reviewNote = window.prompt("Ghi chú duyệt; nếu tự duyệt hãy nêu lý do Project không có Business Owner khác (tối thiểu 10 ký tự):"); if (reviewNote?.trim()) approveUseCase.mutate({ id: item._id, reviewNote: reviewNote.trim() }); }}
            disabled={approveUseCase.isPending || item.quality?.canApprove === false}
          >
            Duyệt Use Case
          </Button>
        </div>
      )}
    </article>
  );
}
const derivedUseCaseDetails = [
  ["secondaryActors", "Actor phụ"],
  ["stakeholders", "Bên liên quan"],
  ["preconditions", "Tiền điều kiện"],
  ["postconditions", "Bảo đảm khi thành công"],
  ["minimumGuarantees", "Bảo đảm tối thiểu khi thất bại"],
  ["businessRules", "Quy tắc nghiệp vụ"],
  ["specialRequirements", "Yêu cầu đặc biệt"],
  ["assumptions", "Giả định"],
  ["dependencies", "Phụ thuộc"],
];

const derivedUseCaseFlows = [
  ["mainFlow", "Luồng chính", "main"],
  ["alternateFlows", "Luồng thay thế", "alternate"],
  ["exceptionFlows", "Luồng ngoại lệ", "exception"],
];

function DerivedUseCaseEditor({ item, update, onCancel }) {
  const listFields = [...derivedUseCaseDetails, ...derivedUseCaseFlows];
  const [form, setForm] = useState(() => ({
    ...item.content,
    ...Object.fromEntries(listFields.map(([key]) => [key, (item.content[key] || []).join("\n")])),
  }));
  const change = (key) => (event) => setForm((current) => ({ ...current, [key]: event.target.value }));
  const canSave = [form.name, form.actor, form.summary, form.trigger, form.mainFlow].every((value) => value?.trim());
  const save = () => {
    const content = { ...form, ...Object.fromEntries(listFields.map(([key]) => [key, lines(form[key])])) };
    update.mutate({ id: item._id, body: { title: form.name.trim(), content } });
  };
  return <div className="mt-4 space-y-4">
    <div className="grid gap-4 sm:grid-cols-2">
      {[["code", "Mã Use Case"], ["name", "Tên Use Case"], ["actor", "Actor chính"], ["scope", "Phạm vi hệ thống"], ["level", "Cấp mục tiêu"]].map(([key, label]) => (
        <Field key={key} label={label}><Input value={form[key] || ""} onChange={change(key)} /></Field>
      ))}
      <Field label="Mức rủi ro"><Select value={form.risk || "Medium"} onChange={change("risk")}>
        {["Critical", "High", "Medium", "Low"].map((risk) => <option key={risk}>{risk}</option>)}
      </Select></Field>
      {[["summary", "Mô tả tóm tắt"], ["trigger", "Điều kiện kích hoạt"]].map(([key, label]) => (
        <Field key={key} label={label}><Textarea rows={3} value={form[key] || ""} onChange={change(key)} /></Field>
      ))}
      {listFields.map(([key, label]) => <Field key={key} label={label} hint="Mỗi dòng một mục.">
        <Textarea rows={3} value={form[key]} onChange={change(key)} />
      </Field>)}
    </div>
    <div className="flex justify-end gap-2">
      <Button variant="outline" onClick={onCancel} disabled={update.isPending}>Hủy</Button>
      <Button onClick={save} disabled={!canSave || update.isPending}>{update.isPending ? "Đang lưu…" : "Lưu chỉnh sửa"}</Button>
    </div>
  </div>;
}

function DerivedA4Preview({ item, onClose, download }) {
  const [url, setUrl] = useState("");
  const preview = useQuery({
    queryKey: ["derived-a4-preview", item._id, item.updatedAt],
    queryFn: () => e2eApi.downloadDerivedTestBasis(item._id, "pdf"),
    retry: false,
  });
  useEffect(() => {
    if (!preview.data) return;
    const nextUrl = URL.createObjectURL(preview.data);
    setUrl(nextUrl);
    return () => URL.revokeObjectURL(nextUrl);
  }, [preview.data]);

  return <Dialog open onOpenChange={(open) => { if (!open) onClose(); }} title="Xem trước A4" className="max-w-5xl"
    description="Đây là bản PDF sẽ tải xuống. Bản Word dùng cùng nội dung A4 và có thể ngắt trang khác.">
    <div className="mb-3 flex justify-end gap-2">
      <Button variant="outline" onClick={() => download(item, "docx")}><Download className="h-4 w-4" />Tải Word</Button>
      <Button variant="outline" disabled={!url} asChild={Boolean(url)}>
        {url ? <a href={url} download={`AI-Derived-${item.targetType}-${item._id}.pdf`}><Download className="h-4 w-4" />Tải PDF</a> : "Tải PDF"}
      </Button>
    </div>
    {preview.isError ? <p role="alert" className="text-sm text-red-700 dark:text-red-300">{preview.error.message}</p>
      : url ? <iframe title="Xem trước tài liệu A4" src={url} className="h-[65vh] w-full rounded-lg border bg-slate-100" />
        : <p role="status" className="p-6 text-sm">Đang tạo bản xem trước…</p>}
  </Dialog>;
}

export const derivedTargetLabels = { Requirement: "Requirement ứng viên", UseCase: "Use Case gợi ý", UserStory: "User Story gợi ý" };
export const derivedStatusLabels = { AIDraft: "Bản nháp AI", Edited: "Đã chỉnh sửa", AcceptedForTesting: "Đã rà soát", Superseded: "Đã được thay thế", Archived: "Đã lưu trữ" };

const derivedStoryFields = [
  ["title", "Tiêu đề"], ["description", "Nội dung User Story", "long"], ["businessValue", "Giá trị nghiệp vụ", "long"],
  ["priority", "Độ ưu tiên", "priority"], ["storyPoints", "Story Points", "number"], ["acceptanceCriteria", "Tiêu chí chấp nhận", "list"],
  ["inScope", "Trong phạm vi", "list"], ["outOfScope", "Ngoài phạm vi", "list"],
  ["definitionOfReady", "Điều kiện sẵn sàng", "list"], ["definitionOfDone", "Điều kiện hoàn thành", "list"],
  ["assumptions", "Giả định", "list"], ["dependencies", "Phụ thuộc", "list"],
];

const derivedRequirementFields = [
  ["requirementId", "Mã Requirement"], ["title", "Tiêu đề"], ["description", "Mô tả yêu cầu", "long"], ["objective", "Mục tiêu", "long"],
  ["type", "Loại yêu cầu", "requirementType"], ["priority", "Độ ưu tiên", "priority"], ["actors", "Actor", "list"],
  ["inScope", "Trong phạm vi", "list"], ["outOfScope", "Ngoài phạm vi", "list"], ["businessRules", "Quy tắc nghiệp vụ", "list"],
  ["acceptanceCriteria", "Tiêu chí chấp nhận", "list"], ["nonFunctionalRequirements", "Yêu cầu phi chức năng", "list"],
  ["assumptions", "Giả định", "list"], ["dependencies", "Phụ thuộc", "list"],
];

function DerivedTextForm({ item, update, onCancel }) {
  const isStory = item.targetType === "UserStory";
  const fields = isStory ? derivedStoryFields : derivedRequirementFields;
  const [form, setForm] = useState(() => Object.fromEntries(fields.map(([key, , kind]) => {
    const value = item.content?.[key];
    return [key, kind === "list" ? (value || []).join("\n") : value ?? (key === "title" ? item.title : "")];
  })));
  const canSave = form.title.trim() && form.description.trim() && (!isStory || lines(form.acceptanceCriteria).length > 0);
  const save = () => {
    const content = Object.fromEntries(fields.map(([key, , kind]) => [key, kind === "list" ? lines(form[key]) : form[key]]));
    update.mutate({ id: item._id, body: { title: form.title.trim(), content } });
  };
  return <div className="mt-4 space-y-4">
    <div className="grid gap-4 sm:grid-cols-2">
      {fields.map(([key, label, kind]) => {
        const onChange = (event) => setForm((current) => ({ ...current, [key]: event.target.value }));
        const options = kind === "priority" ? ["Medium", "Critical", "High", "Low"]
          : kind === "requirementType" ? ["Functional", "NonFunctional", "BusinessRule", "Integration", "ChangeRequest"] : null;
        return <Field key={key} label={label} hint={kind === "list" ? "Mỗi dòng một mục." : undefined}>
          {options ? <Select value={form[key] || options[0]} onChange={onChange}>{options.map((value) => <option key={value}>{value}</option>)}</Select>
            : kind === "list" || kind === "long" ? <Textarea rows={4} value={form[key]} onChange={onChange} />
              : <Input type={kind === "number" ? "number" : "text"} min={kind === "number" ? 0 : undefined} max={kind === "number" ? 21 : undefined} value={form[key]} onChange={onChange} />}
        </Field>;
      })}
    </div>
    <div className="flex justify-end gap-2">
      <Button variant="outline" disabled={update.isPending} onClick={onCancel}>Hủy</Button>
      <Button disabled={!canSave || update.isPending} onClick={save}>{update.isPending ? "Đang lưu…" : "Lưu chỉnh sửa"}</Button>
    </div>
  </div>;
}

function DerivedEntryPreview({ content, type, number, title }) {
  const sections = derivedDocumentSections[type] || derivedDocumentSections.Requirement;
  return <div className="mx-auto mt-4 max-w-[794px] space-y-5 border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-700 dark:bg-slate-900 sm:p-8">
    <h4 className="text-base font-bold">{number}. {title}</h4>
    {sections.map(({ title: sectionTitle, fields, diagram }, index) => (
      <section key={sectionTitle} className="space-y-3 border-t border-slate-200 pt-3 dark:border-slate-700">
        <h5 className="text-sm font-bold">{number}.{index + 1}. {sectionTitle}</h5>
        {diagram && (content.actor ? <UseCaseDiagram item={content} showInferredRelationships={false} /> : <p className="text-sm">Cần xác định actor để vẽ sơ đồ.</p>)}
        {fields?.map(([key, label, format]) => {
          const field = content[key];
          const values = (Array.isArray(field) ? field : [field]).filter((value) => value === 0 || Boolean(value));
          if (format && format !== "ordered" && values.length) {
            return <ScenarioTable key={key} title={label} value={values} actor={content.actor} type={format} />;
          }
          const List = format === "ordered" ? "ol" : "ul";
          return <div key={key} className="space-y-1 text-sm">
            {label && <div className="font-semibold">{label}</div>}
            {values.length && (format === "ordered" || Array.isArray(field))
              ? <List className={`space-y-1 pl-5 text-slate-700 dark:text-slate-300 ${format === "ordered" ? "list-decimal" : "list-disc"}`}>
                  {values.map((value, itemIndex) => <li key={itemIndex} className="whitespace-pre-wrap break-words">{value}</li>)}
                </List>
              : <p className="whitespace-pre-wrap break-words text-slate-700 dark:text-slate-300">{values[0] ?? "Chưa có thông tin từ nguồn."}</p>}
          </div>;
        })}
      </section>
    ))}
  </div>;
}

export function DerivedDraftCard({ item, project }) {
  const qc = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [entryCode, setEntryCode] = useState("");
  const [preview, setPreview] = useState(false);
  const entries = item.content?.kind === "Compilation" ? item.content.entries : null;
  const entryIndex = entries?.findIndex((record) => record.code === entryCode);
  const entry = entries?.[entryIndex];
  const draft = entry ? { ...item, title: entry.content.name || entry.content.title, content: entry.content } : item;
  const detailNumber = entry ? `3.${entryIndex + 1}` : "2";
  const detailTitle = [entry?.code || draft.content?.code, draft.title].filter(Boolean).join(" · ");
  const update = useMutation({
    mutationFn: ({ id, body }) => e2eApi.updateDerivedTestBasis(id, entry ? { entryCode: entry.code, content: body.content } : body),
    onSuccess: (saved) => {
      qc.setQueriesData({ queryKey: ["derived-test-basis", project] }, (items) => items?.map((draft) => draft._id === saved._id ? saved : draft));
      qc.invalidateQueries({ queryKey: ["derived-test-basis", project] });
      setEditing(false);
      toast.success("Đã lưu bản chỉnh sửa.");
    },
    onError: (error) => toast.error(error.message),
  });
  const download = async (draft, format) => {
    try {
      const blob = await e2eApi.downloadDerivedTestBasis(draft._id, format);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `AI-Derived-${draft.targetType}-${draft._id}.${format}`;
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) { toast.error(error.message); }
  };
  const closeEditor = () => setEditing(false);
  const Editor = item.targetType === "UseCase" ? DerivedUseCaseEditor : DerivedTextForm;
  return <article className="rounded-xl border border-slate-200 p-4 dark:border-slate-700">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <div className="flex flex-wrap items-center gap-2"><Badge tone="blue">AI dẫn xuất · không phải nguồn</Badge><Badge tone="amber">{derivedStatusLabels[item.status] || item.status}</Badge><span className="text-xs font-semibold">{derivedTargetLabels[item.targetType]}</span></div>
        <h3 className="mt-2 font-bold">{item.title}</h3>
        <details className="mt-1 text-xs text-slate-500">
          <summary className="cursor-pointer">{entries ? "1. Phạm vi và căn cứ" : "1. Truy vết tài liệu đầu vào"}</summary>
          {item.sourceArtifacts?.length
            ? <ul className="mt-1 list-disc pl-4">{item.sourceArtifacts.map((source) => <li key={source.artifactId}>{source.artifactType} · {source.title}</li>)}</ul>
            : <p className="mt-1">Chưa có tài liệu được ghi nhận.</p>}
        </details>
      </div>
      <Button size="sm" variant="outline" onClick={() => setPreview(true)}>Xem trước A4 / Tải xuống</Button>
    </div>
    {entries && <div className="mt-4 space-y-2">
      <Field label="2. Danh mục và truy vết">
        <Select aria-label="Danh mục đặc tả" value={entryCode} disabled={update.isPending || editing} onChange={(event) => setEntryCode(event.target.value)}>
          <option value="">Chọn một mục để xem hoặc chỉnh sửa</option>
          {entries.map(({ code, content }, index) => <option key={code} value={code}>3.{index + 1}. {code} · {content.name || content.title}</option>)}
        </Select>
      </Field>
      {entry && <p className="text-xs text-slate-500">Nguồn: {item.sourceArtifacts.filter((source) => entry.sourceIds.includes(source.artifactId)).map((source) => source.title).join(" · ")}</p>}
    </div>}
    {(!entries || entry) && (editing ? <Editor key={entryCode || item._id} item={draft} update={update} onCancel={closeEditor} />
      : <DerivedEntryPreview content={draft.content || {}} type={item.targetType} number={detailNumber} title={detailTitle} />)}
    {(!entries || entry) && !editing && !["Superseded", "Archived"].includes(item.status) && <Button className="mt-4" size="sm" variant="outline" onClick={() => setEditing(true)}>Chỉnh sửa</Button>}
    {preview && <DerivedA4Preview item={item} onClose={() => setPreview(false)} download={download} />}
  </article>;
}

function DerivedDraftList({ drafts, project }) {
  const [search, setSearch] = useState("");
  const [type, setType] = useState("");
  const [page, setPage] = useState(1);
  const [openId, setOpenId] = useState("");
  const pageSize = 5;
  const normalize = (value) => String(value || "").toLocaleLowerCase("vi").normalize("NFD").replace(/\p{M}/gu, "").replaceAll("đ", "d");
  const term = normalize(search.trim());
  const matches = drafts.filter((item) => {
    if (type && item.targetType !== type) return false;
    if (!term) return true;
    const entries = item.content?.kind === "Compilation" ? item.content.entries : [];
    return [item.title, item.content?.code, item.content?.requirementId,
      ...(item.sourceArtifacts || []).map((source) => source.title),
      ...entries.flatMap(({ code, content }) => [code, content.name || content.title]),
    ].some((text) => normalize(text).includes(term));
  });
  const totalPages = Math.max(1, Math.ceil(matches.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const visible = matches.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  const openDraft = drafts.find((item) => item._id === openId);

  return <div className="space-y-3">
    <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_14rem]">
      <Input type="search" aria-label="Tìm tài liệu AI" placeholder="Tìm tên tài liệu, mã mục hoặc nguồn" value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} />
      <Select aria-label="Lọc loại tài liệu AI" value={type} onChange={(event) => { setType(event.target.value); setPage(1); }}>
        <option value="">Tất cả loại</option>
        {Object.entries(derivedTargetLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </Select>
    </div>
    {visible.length ? <ul className="divide-y rounded-xl border border-slate-200 dark:divide-slate-700 dark:border-slate-700">
      {visible.map((item) => <li key={item._id} className="flex flex-wrap items-center justify-between gap-3 p-3">
        <div className="min-w-0 flex-1">
          <p className="break-words text-sm font-semibold">{item.title}</p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {[derivedTargetLabels[item.targetType], derivedStatusLabels[item.status] || item.status,
              item.content?.kind === "Compilation" ? `${item.content.entries.length} mục` : "",
              item.updatedAt ? `Cập nhật ${formatDocumentDate(item.updatedAt)}` : "",
            ].filter(Boolean).join(" · ")}
          </p>
        </div>
        <Button size="sm" variant="outline" aria-label={`Mở ${item.title}`} onClick={() => setOpenId(item._id)}>Mở tài liệu</Button>
      </li>)}
    </ul> : <p className="rounded-xl border border-dashed p-4 text-sm text-slate-500">Không tìm thấy tài liệu phù hợp.</p>}
    {matches.length > 0 && <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
      <p aria-live="polite" className="text-slate-500">{(currentPage - 1) * pageSize + 1}–{Math.min(currentPage * pageSize, matches.length)} / {matches.length} tài liệu</p>
      {totalPages > 1 && <div className="flex items-center gap-2">
        <Button size="sm" variant="outline" disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)}>Trước</Button>
        <span>Trang {currentPage}/{totalPages}</span>
        <Button size="sm" variant="outline" disabled={currentPage >= totalPages} onClick={() => setPage(currentPage + 1)}>Sau</Button>
      </div>}
    </div>}
    {openDraft && <Dialog open onOpenChange={(open) => { if (!open) setOpenId(""); }} title="Chi tiết tài liệu AI" className="max-w-5xl">
      <DerivedDraftCard key={openDraft._id} item={openDraft} project={project} />
    </Dialog>}
  </div>;
}

function DerivedDocumentsStep({ project, profile, requirements, useCases, stories }) {
  const qc = useQueryClient();
  const sourceRequirements = (requirements?.data || []).filter((item) => ["ManualCustomerBrief", "CustomerDocument"].includes(item.source?.type) && !["Rejected", "Retired"].includes(item.status));
  const sourceUseCases = (useCases?.data || []).filter((item) => ["Manual", "ImportedDocument"].includes(item.origin) && !["Rejected", "Retired"].includes(item.status));
  const sourceStories = (stories || []).filter((item) => ["Manual", "ImportedDocument"].includes(item.source) && item.approvalStatus !== "Rejected");
  const baselineRequirements = sourceRequirements.filter((item) => item.status === "Baselined");
  const approvedUseCases = sourceUseCases.filter((item) => item.status === "Approved");
  const approvedStories = sourceStories.filter((item) => item.approvalStatus === "Approved");
  const candidates = [
    ...baselineRequirements.map((item) => ({ artifactType: "Requirement", artifactId: item._id, title: `${item.requirementId ? `${item.requirementId} · ` : ""}${item.title}` })),
    ...approvedUseCases.map((item) => ({ artifactType: "UseCase", artifactId: item._id, title: `${item.code ? `${item.code} · ` : ""}${item.name}` })),
    ...approvedStories.map((item) => ({ artifactType: "UserStory", artifactId: item._id, title: item.title })),
  ];
  const officialByType = { Requirement: sourceRequirements, UseCase: sourceUseCases, UserStory: sourceStories };
  const [selectedSources, setSelectedSources] = useState([]);
  const [sourceType, setSourceType] = useState("");
  const [selectedTargets, setSelectedTargets] = useState([]);
  const [generationResults, setGenerationResults] = useState(null);
  const [sourceAnalysis, setSourceAnalysis] = useState(null);
  const derived = useQuery({ queryKey: ["derived-test-basis", project, profile?._id], queryFn: () => e2eApi.derivedTestBasis(project, profile?._id), enabled: Boolean(project) });
  const availableSources = candidates.filter((item) => item.artifactType === sourceType);
  const selectedSourcePayload = availableSources
    .filter((source) => selectedSources.includes(source.artifactId))
    .map(({ artifactType, artifactId }) => ({ artifactType, artifactId }));
  const pendingTargets = selectedTargets.filter((type) => !generationResults?.some((result) => result.type === type && result.ok));
  const refresh = () => qc.invalidateQueries({ queryKey: ["derived-test-basis", project] });
  const generate = useMutation({
    mutationFn: async () => {
      const requests = pendingTargets.map((targetType) => e2eApi.generateDerivedTestBasis({
        targetType, documentMode: "Compilation", systemProfile: profile?._id, sourceArtifacts: selectedSourcePayload,
      }));
      const results = await Promise.allSettled(requests);
      return results.map((result, index) => ({
        type: pendingTargets[index], ok: result.status === "fulfilled",
        error: result.status === "rejected" ? result.reason?.message || "Không thể tạo tài liệu." : "",
      }));
    },
    onSuccess: (results) => {
      setGenerationResults((current) => [...(current || []).filter((previous) => !results.some((result) => result.type === previous.type)), ...results]);
      const saved = results.filter((result) => result.ok).length;
      if (saved) toast.success(`Đã tạo ${saved} tài liệu.`);
      if (saved < results.length) toast.warning("Một số tài liệu chưa tạo được. Xem lý do bên dưới.");
      refresh();
    },
  });
  const analyze = useMutation({ mutationFn: () => e2eApi.analyzeTestBasisSources({ sourceArtifacts: selectedSourcePayload }), onSuccess: (result) => { setSourceAnalysis(result); toast.success("Đã phân tích tính nhất quán của các nguồn được chọn."); }, onError: (error) => toast.error(error.message) });
  const selectSourceType = (type) => {
    setSourceType(type);
    setSelectedTargets([]);
    setSelectedSources(candidates.filter((item) => item.artifactType === type).map((item) => item.artifactId));
    setGenerationResults(null);
    setSourceAnalysis(null);
  };
  const toggleSource = (id) => {
    setSelectedSources((current) => current.includes(id) ? current.filter((value) => value !== id) : [...current, id]);
    setGenerationResults(null);
    setSourceAnalysis(null);
  };
  return <Card className="p-5">
    <SectionTitle title="Tài liệu AI dẫn xuất" description="Tạo bản nháp để chỉnh sửa, xem trước A4 và tải xuống." />
    <div className="mt-4 rounded-xl border border-violet-200 bg-violet-50/50 p-4 dark:border-violet-900 dark:bg-violet-950/20"><p className="text-sm font-bold text-violet-900 dark:text-violet-100">Tài liệu nguồn</p><p className="mt-1 text-xs leading-5 text-slate-600 dark:text-slate-300">Chọn tài liệu do người dùng soạn hoặc tải lên đã được xác nhận. Bản AI dẫn xuất chỉ dùng để chỉnh sửa và tải xuống.</p></div>
    {!candidates.length ? <p className="mt-4 text-sm text-slate-500">Cần có Requirement đã Baseline, Use Case đã duyệt hoặc User Story đã xác nhận.</p> : (
      <div className="mt-5 grid gap-4 lg:grid-cols-2">
        <section className="space-y-3 rounded-xl border p-4">
          <Field label="Loại tài liệu nguồn">
            <Select aria-label="Loại tài liệu nguồn" value={sourceType} disabled={generate.isPending} onChange={(event) => selectSourceType(event.target.value)}>
              <option value="">Chọn loại tài liệu nguồn</option>
              {Object.keys(derivedTargetLabels).filter((type) => candidates.some((item) => item.artifactType === type)).map((type) => <option value={type} key={type}>{({ Requirement: "Requirement", UseCase: "Use Case", UserStory: "User Story" })[type]}</option>)}
            </Select>
          </Field>
          {sourceType && <>
            <p className="text-sm font-medium">{selectedSourcePayload.length}/{availableSources.length} mục đã chọn</p>
            <div className="max-h-64 space-y-1 overflow-y-auto rounded-lg border p-2">
              {availableSources.map(({ artifactId, title }) => <label key={artifactId} className="flex items-start gap-2 p-2 text-sm">
                <input type="checkbox" checked={selectedSources.includes(artifactId)} disabled={generate.isPending} onChange={() => toggleSource(artifactId)} />
                <span>{title}</span>
              </label>)}
            </div>
            {selectedSourcePayload.length >= 2 && selectedSourcePayload.length <= 20 && <Button size="sm" variant="outline" disabled={analyze.isPending || generate.isPending} onClick={() => analyze.mutate()}>{analyze.isPending ? "Đang phân tích…" : "Phân tích tính nhất quán"}</Button>}
          </>}
        </section>
        <section className="space-y-3 rounded-xl border p-4">
          <h3 className="font-semibold">Chọn tài liệu đầu ra</h3>
          <p className="text-sm text-slate-500">Mỗi loại xuất thành một tệp A4 gồm phạm vi, danh mục, truy vết nguồn và đặc tả chi tiết.</p>
          {!sourceType && <p className="text-sm text-slate-500">Chọn loại nguồn để xem các tài liệu có thể tạo.</p>}
          {sourceType && Object.entries(derivedTargetLabels).filter(([type]) => type !== sourceType).map(([type, label]) => {
            const result = generationResults?.find((entry) => entry.type === type);
            return <div key={type} className="rounded-lg border p-3 text-sm">
              <label className="flex items-start gap-2">
                <input type="checkbox" className="mt-0.5 h-4 w-4 accent-violet-600" checked={selectedTargets.includes(type)} disabled={generate.isPending || result?.ok}
                  onChange={(event) => { const checked = event.target.checked; setSelectedTargets((current) => checked ? [...current, type] : current.filter((value) => value !== type)); }} />
                <strong>{label}</strong>
              </label>
              {result?.ok ? <p className="ml-6 mt-1 text-emerald-700 dark:text-emerald-300">Đã lưu trong Thư viện tài liệu.</p>
                : result ? <p role="alert" className="ml-6 mt-1 text-red-700 dark:text-red-300">{result.error}</p>
                  : officialByType[type].length > 0 ? <p className="ml-6 mt-1 text-slate-500">Đã có nguồn cùng loại. Bản AI sẽ được lưu riêng.</p> : null}
            </div>;
          })}
          {selectedSourcePayload.length > 60 && <p role="alert" className="text-sm text-amber-700">Chọn tối đa 60 mục nguồn trong một lần tạo.</p>}
          <Button disabled={!profile?._id || !selectedSourcePayload.length || selectedSourcePayload.length > 60 || !pendingTargets.length || generate.isPending} onClick={() => generate.mutate()}>
            {generate.isPending ? "Đang tạo bộ tài liệu…" : pendingTargets.length ? `Tạo ${pendingTargets.length} tài liệu đã chọn` : "Tạo tài liệu đã chọn"}
          </Button>
        </section>
      </div>
    )}
    {sourceAnalysis && <section className="mt-4 rounded-xl border border-indigo-200 bg-indigo-50/50 p-4 dark:border-indigo-900 dark:bg-indigo-950/20"><p className="text-sm font-bold text-indigo-900 dark:text-indigo-100">Kết quả phân tích nguồn — không tự thay đổi tài liệu</p><p className="mt-2 text-xs leading-5 text-slate-700 dark:text-slate-200">{sourceAnalysis.summary}</p><div className="mt-3 grid gap-3 md:grid-cols-2"><div><p className="text-xs font-bold">Khoảng trống</p><ul className="mt-1 list-disc pl-5 text-xs text-slate-600 dark:text-slate-300">{(sourceAnalysis.gaps || []).map((item, index) => <li key={index}>{item}</li>)}</ul></div><div><p className="text-xs font-bold">Trùng lặp</p><ul className="mt-1 list-disc pl-5 text-xs text-slate-600 dark:text-slate-300">{(sourceAnalysis.duplicates || []).map((item, index) => <li key={index}>{item}</li>)}</ul></div></div>{(sourceAnalysis.conflicts || []).length > 0 && <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3 dark:border-amber-900 dark:bg-amber-950/20"><p className="text-xs font-bold text-amber-800 dark:text-amber-200">Mâu thuẫn cần người có thẩm quyền quyết định</p>{sourceAnalysis.conflicts.map((conflict, index) => <p key={index} className="mt-1 text-xs text-amber-700 dark:text-amber-300">{conflict.topic}: {conflict.reason} — {conflict.requiredDecision}</p>)}</div>}</section>}
    <section className="mt-7 border-t border-slate-200 pt-5 dark:border-slate-700"><div className="flex flex-wrap items-center justify-between gap-3"><div><p className="font-bold">Tài liệu AI dẫn xuất đã tạo</p><p className="mt-1 text-xs text-slate-500">Chỉnh sửa nội dung hoặc xem trước bản A4 để tải xuống.</p></div><Badge tone="blue">{derived.data?.length || 0} tài liệu</Badge></div>
      {project && profile?._id && <Button className="mt-3" size="sm" variant="outline" asChild>
        <Link to={`/documents?${new URLSearchParams({ project, profile: profile._id, type: "AI dẫn xuất" }).toString()}`}>Mở trong Thư viện tài liệu</Link>
      </Button>}
      <div className="mt-4 space-y-3">
        {derived.isLoading ? <p className="text-sm text-slate-500">Đang tải…</p>
          : derived.isError ? <p role="alert" className="text-sm text-red-700">{derived.error.message}</p>
            : !derived.data?.length ? <p className="rounded-xl border border-dashed p-4 text-sm text-slate-500">Chưa có tài liệu AI dẫn xuất.</p>
              : <DerivedDraftList drafts={derived.data} project={project} />}
      </div>
    </section>
  </Card>;
}

function UserStoryStep({
  intakeOnly = false,
  reference = "",
  project,
  profile,
  intake,
  useCases,
  requirements,
  stories,
  StoryDraftCard,
  user,
  updateStory,
  submitStory,
  qaReviewStory,
  download,
  onNext,
  onStored,
  canContinue,
}) {
  const qc = useQueryClient();
  const documentKind = "UserStory";
  const [mode, setMode] = useState("manual");
  const emptyDraft = () => ({ title: "", functionalGroup: "", externalId: "", version: "", actor: "", goal: "", benefit: "", description: "", criteria: "", priority: "Medium", storyPoints: "3", estimatedHours: "", labels: "", businessValue: "", inScope: "", outOfScope: "", nonFunctionalRequirements: "", risks: "", assumptions: "", dependencies: "", definitionOfReady: "", definitionOfDone: "", testDataRequirements: "", dataRestrictions: "", parentRequirements: [], linkedUseCases: [] });
  const [draft, setDraft] = useState(emptyDraft);
  const [importMeta, setImportMeta] = useState({ externalId: "", version: "", system: "File", effectiveAt: new Date().toISOString().slice(0, 10), parentRequirements: [] });
  const intakeSystem = intake?.sourceSystem === "Jira" ? "Jira" : intake?.sourceSystem === "AzureDevOps" ? "AzureDevOps" : intake?.sourceSystem === "Customer" || intake?.sourceSystem === "ProductOwner" ? "Other" : "File";
  const resolvedImportMeta = {
    ...importMeta,
    system: importMeta.system === "File" ? intakeSystem : importMeta.system,
    externalId: importMeta.externalId || intake?.externalId || "",
    version: importMeta.version || intake?.version || "",
    effectiveAt: importMeta.effectiveAt || intake?.receivedAt || null,
  };
  const approvedUseCases = (useCases.data || []).filter(
    (item) => item.status === "Approved",
  );
  const sourceStories = stories.filter((item) => item.source !== "AI");
  const approvedStories = sourceStories.filter(
    (item) => item.approvalStatus === "Approved",
  );
  const pendingStories = sourceStories.filter((item) => item.approvalStatus === "PendingApproval");
  const recentStories = [...sourceStories].sort((left, right) => new Date(right.updatedAt || right.createdAt || 0) - new Date(left.updatedAt || left.createdAt || 0));
  const storyLibraryUrl = `/documents?${new URLSearchParams({ project: String(project || ""), profile: String(profile?._id || ""), type: "User Story" }).toString()}`;
  const createManual = useMutation({
    mutationFn: () => requirementApi.createStory({
      project,
      reference,
      title: draft.title.trim(),
      functionalGroup: draft.functionalGroup,
      description: draft.description.trim() || `As a ${draft.actor.trim()}, I want ${draft.goal.trim()}, so that ${draft.benefit.trim()}.`,
      acceptanceCriteria: lines(draft.criteria).map((criteria) => ({ criteria })),
      priority: draft.priority,
      storyPoints: Number(draft.storyPoints) || 0,
      estimatedHours: Number(draft.estimatedHours) || 0,
      labels: lines(draft.labels),
      businessValue: draft.businessValue.trim(),
      inScope: lines(draft.inScope), outOfScope: lines(draft.outOfScope),
      nonFunctionalRequirements: lines(draft.nonFunctionalRequirements), risks: lines(draft.risks),
      assumptions: lines(draft.assumptions), dependencies: lines(draft.dependencies),
      definitionOfReady: lines(draft.definitionOfReady), definitionOfDone: lines(draft.definitionOfDone),
      testDataRequirements: lines(draft.testDataRequirements), dataRestrictions: lines(draft.dataRestrictions),
      parentRequirements: draft.parentRequirements,
      source: "Manual",
      approvalStatus: "Draft",
      externalReference: {
        system: intakeSystem === "File" ? "Other" : intakeSystem,
        externalId: draft.externalId.trim() || intake?.externalId || "",
        version: draft.version.trim() || intake?.version || "",
      },
      e2e: { systemProfile: profile._id, requirements: draft.parentRequirements, useCases: draft.linkedUseCases, useCase: draft.linkedUseCases[0] || null, definitionOfDone: lines(draft.definitionOfDone), assumptions: lines(draft.assumptions), dependencies: lines(draft.dependencies) },
    }),
    onSuccess: () => {
      setDraft(emptyDraft());
      toast.success("Đã lưu User Story nháp.");
      qc.invalidateQueries({ queryKey: ["e2e-stories"] });
      onStored?.();
    },
    onError: (error) => toast.error(error.message),
  });
  const upload = useMutation({
    mutationFn: async (file) => {
      const result = await aiApi.suggestUserStoryDocument(project, file, documentKind);
      const suggestions = result.suggestions || (result.suggestion ? [result.suggestion] : []);
      if (documentKind === "UserStory") {
        return requirementApi.importStories({
          project, systemProfile: profile?._id || profile, stories: suggestions, document: result.document, reference,
          externalReference: { system: resolvedImportMeta.system, externalId: resolvedImportMeta.externalId, version: resolvedImportMeta.version, effectiveAt: resolvedImportMeta.effectiveAt || null },
          parentRequirements: resolvedImportMeta.parentRequirements,
        });
      }
      const stories = await Promise.all(suggestions.map((suggestion) => requirementApi.createStory({
        ...suggestion,
        project,
        reference,
        source: "AI",
        sourceDocument: { fileName: file.name, documentType: "Requirement", extractedAt: new Date().toISOString() },
        approvalStatus: "Draft",
        e2e: { systemProfile: profile?._id || profile },
      })));
      return { stories };
    },
    onSuccess: ({ stories, skipped, quality }) => {
      if (documentKind === "UserStory") {
        const details = [skipped > 0 && `${skipped} mục đã có trong đợt này.`, quality?.needsClarification > 0 && `${quality.needsClarification} mục cần bổ sung trước khi gửi duyệt.`].filter(Boolean).join(" ");
        const message = `Đã lưu ${stories.length} User Story nháp.`;
        if (stories.length) toast.success(message, { description: details || "Hãy rà soát trước khi gửi duyệt." });
        else toast.info("Các User Story trong tài liệu đã có trong đợt này.", { description: details });
      } else {
        toast.success("AI đã tạo User Story nháp từ tài liệu yêu cầu. Hãy kiểm tra và gửi duyệt.");
      }
      qc.invalidateQueries({ queryKey: ["e2e-stories"] });
      onStored?.(stories);
    },
    onError: (error) =>
      toast.error(error.message || "Không thể xử lý tài liệu.", {
        description: Array.isArray(error.details) ? error.details.join(" · ") : undefined,
      }),
  });
  return (
    <Card className="document-stage document-form p-5">
      <div className="document-stage-title document-tone-blue"><SectionTitle
        title="User Story"
        description="User Story là một Test Basis độc lập, ngang hàng với Requirement và Use Case; có thể nhập trực tiếp từ backlog hoặc liên kết khi cần truy vết."
      /></div>
      <div className="mt-4 flex flex-wrap gap-2">
        {[["manual", "Tự nhập"], ["upload", "Nhập User Story mới"]].map(([key, label]) => (
          <Button key={key} type="button" variant={mode === key ? "default" : "outline"} aria-pressed={mode === key} onClick={() => setMode(key)}>{label}</Button>
        ))}
        {sourceStories.length > 0 && <BatchUserStoryFileRevision key={profile?._id} profileId={profile?._id} />}
      </div>
      {profile?._id && <div className="mt-3 flex justify-end"><ImportUndoButton profileId={profile._id} artifactType="UserStory" onDone={() => qc.invalidateQueries({ queryKey: ["e2e-stories"] })} /></div>}
      {mode === "manual" && <div className="mt-4 space-y-4">
        <div className="rounded-xl border border-violet-200 bg-violet-50/40 p-4 dark:border-violet-900 dark:bg-violet-950/20">
          <p className="text-sm font-semibold">Nội dung cốt lõi</p><p className="mt-1 text-xs text-slate-500">Chỉ cần hoàn thành các trường này để lưu bản nháp. Những thông tin chi tiết có thể bổ sung sau.</p>
          <div className="mt-4 grid gap-4 md:grid-cols-2"><Field className="md:col-span-2" label="Tiêu đề *"><Input maxLength={300} value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} placeholder="US-ORDER-001 · Đặt món từ nhà hàng" /></Field><ProjectFunctionalGroupInput project={project} value={draft.functionalGroup} onChange={(functionalGroup) => setDraft({ ...draft, functionalGroup })} /><Field label="Với vai trò *"><Input value={draft.actor} onChange={(e) => setDraft({ ...draft, actor: e.target.value })} placeholder="Khách hàng" /></Field><Field label="Tôi muốn *"><Input value={draft.goal} onChange={(e) => setDraft({ ...draft, goal: e.target.value })} placeholder="chọn món và đặt hàng" /></Field><Field className="md:col-span-2" label="Để *"><Input value={draft.benefit} onChange={(e) => setDraft({ ...draft, benefit: e.target.value })} placeholder="nhận món phù hợp tại địa chỉ đã chọn." /></Field><Field className="md:col-span-2" label="Acceptance Criteria * · mỗi dòng một tiêu chí"><Textarea rows={4} value={draft.criteria} onChange={(e) => setDraft({ ...draft, criteria: e.target.value })} placeholder={"Given khách hàng đã chọn món hợp lệ\nWhen khách hàng xác nhận đặt hàng\nThen hệ thống tạo đơn và hiển thị mã đơn."} /></Field></div>
        </div>
        <details className="rounded-xl border border-sky-200 bg-sky-50 p-4 dark:border-slate-700 dark:bg-slate-900"><summary className="cursor-pointer text-sm font-semibold text-violet-700 dark:text-violet-300">Bổ sung chi tiết: phạm vi, ưu tiên, truy vết, rủi ro và dữ liệu</summary><p className="mt-1 text-xs text-slate-500">Mở khi bạn cần làm rõ phạm vi hoặc chuẩn bị hồ sơ đầy đủ để review.</p><div className="mt-4 grid gap-4 md:grid-cols-2"><Field label="Phạm vi User Story" hint="Một lát cắt nhỏ có thể bàn giao và kiểm thử trong một feature hoặc flow."><Textarea rows={2} value={draft.inScope} onChange={(e) => setDraft({ ...draft, inScope: e.target.value })} placeholder="Ví dụ: Checkout — khách hàng áp mã voucher và xác nhận đơn hàng." /></Field><Field label="Mã nguồn / phiên bản"><div className="grid grid-cols-2 gap-2"><Input value={draft.externalId} onChange={(e) => setDraft({ ...draft, externalId: e.target.value })} placeholder="US-123" /><Input value={draft.version} onChange={(e) => setDraft({ ...draft, version: e.target.value })} placeholder="v1.0" /></div></Field><Field label="Ưu tiên · Story Point · Giờ ước tính"><div className="grid grid-cols-3 gap-2"><Select value={draft.priority} onChange={(e) => setDraft({ ...draft, priority: e.target.value })}>{["Critical", "High", "Medium", "Low"].map((item) => <option key={item}>{item}</option>)}</Select><Select value={draft.storyPoints} onChange={(e) => setDraft({ ...draft, storyPoints: e.target.value })}>{["1", "2", "3", "5", "8", "13", "21"].map((item) => <option key={item} value={item}>{item} SP</option>)}</Select><Input type="number" min="0" step="0.5" value={draft.estimatedHours} onChange={(e) => setDraft({ ...draft, estimatedHours: e.target.value })} placeholder="Giờ" /></div></Field><Field label="Giá trị nghiệp vụ"><Textarea rows={2} value={draft.businessValue} onChange={(e) => setDraft({ ...draft, businessValue: e.target.value })} placeholder="Giảm thời gian đặt món, tăng tỷ lệ hoàn tất đơn." /></Field><Field className="md:col-span-2" label="Diễn giải bổ sung"><Textarea rows={2} value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} placeholder="Bổ sung bối cảnh nghiệp vụ nếu cần." /></Field><Field label="Requirement nguồn / truy vết"><Select multiple className="min-h-24" value={draft.parentRequirements} onChange={(event) => setDraft({ ...draft, parentRequirements: [...event.target.selectedOptions].map((item) => item.value) })}>{(requirements?.data || []).filter((item) => item.status === "Baselined").map((item) => <option key={item._id} value={item._id}>{item.requirementId} · {item.title}</option>)}</Select></Field><Field label="Definition of Ready"><Textarea rows={3} value={draft.definitionOfReady} onChange={(e) => setDraft({ ...draft, definitionOfReady: e.target.value })} placeholder="Requirement đã Baseline\nThiết kế/API liên quan đã rõ" /></Field><Field label="Tags · mỗi dòng một tag"><Input value={draft.labels} onChange={(e) => setDraft({ ...draft, labels: e.target.value })} placeholder="Order\nCustomer\nMVP" /></Field><Field label="Ngoài phạm vi"><Textarea rows={3} value={draft.outOfScope} onChange={(e) => setDraft({ ...draft, outOfScope: e.target.value })} /></Field><Field label="Yêu cầu phi chức năng"><Textarea rows={3} value={draft.nonFunctionalRequirements} onChange={(e) => setDraft({ ...draft, nonFunctionalRequirements: e.target.value })} placeholder="Phản hồi dưới 3 giây…" /></Field><Field label="Rủi ro"><Textarea rows={3} value={draft.risks} onChange={(e) => setDraft({ ...draft, risks: e.target.value })} /></Field><Field label="Giả định"><Textarea rows={3} value={draft.assumptions} onChange={(e) => setDraft({ ...draft, assumptions: e.target.value })} /></Field><Field label="Phụ thuộc"><Textarea rows={3} value={draft.dependencies} onChange={(e) => setDraft({ ...draft, dependencies: e.target.value })} /></Field><Field label="Dữ liệu test cần có"><Textarea rows={3} value={draft.testDataRequirements} onChange={(e) => setDraft({ ...draft, testDataRequirements: e.target.value })} /></Field><Field label="Dữ liệu cấm sử dụng"><Textarea rows={3} value={draft.dataRestrictions} onChange={(e) => setDraft({ ...draft, dataRestrictions: e.target.value })} placeholder="PII thật, mật khẩu, token, dữ liệu production" /></Field><Field className="md:col-span-2" label="Definition of Done"><Textarea rows={3} value={draft.definitionOfDone} onChange={(e) => setDraft({ ...draft, definitionOfDone: e.target.value })} placeholder="Acceptance Criteria được QA xác nhận\nKhông còn lỗi Critical/High\nTài liệu và bằng chứng đã cập nhật" /></Field></div></details>
        {!!approvedUseCases.length && <Field label="Liên kết Use Case hiện có · tùy chọn"><Select multiple className="min-h-24" value={draft.linkedUseCases} onChange={(event) => setDraft({ ...draft, linkedUseCases: [...event.target.selectedOptions].map((item) => item.value) })}>{approvedUseCases.map((item) => <option key={item._id} value={item._id}>{item.code} · {item.name}</option>)}</Select></Field>}
        <div className="flex items-center justify-between gap-3 border-t border-slate-100 pt-4 dark:border-slate-800"><p className="text-xs text-slate-500">User Story có thể độc lập hoặc liên kết nhiều Requirement và Use Case.</p><Button disabled={!draft.title.trim() || !draft.actor.trim() || !draft.goal.trim() || !draft.benefit.trim() || !lines(draft.criteria).length || createManual.isPending} onClick={() => createManual.mutate()}>{createManual.isPending ? "Đang lưu…" : "Lưu User Story nháp"}</Button></div>
      </div>}
      {mode === "upload" && <div className="mt-5 rounded-xl border border-dashed border-violet-300 bg-violet-50/40 p-4 dark:border-violet-900 dark:bg-violet-950/20">
        {documentKind === "UserStory" && <div className="mt-3 grid gap-3 rounded-lg border border-slate-200 bg-white/80 p-3 dark:border-slate-700 dark:bg-slate-900/70 md:grid-cols-2"><Field label="Nguồn hệ thống"><Select value={resolvedImportMeta.system} onChange={(event) => setImportMeta((value) => ({ ...value, system: event.target.value }))}>{["File", "Jira", "AzureDevOps", "Other"].map((item) => <option key={item}>{item}</option>)}</Select></Field><Field label="External ID / mã backlog"><Input value={resolvedImportMeta.externalId} onChange={(event) => setImportMeta((value) => ({ ...value, externalId: event.target.value }))} placeholder="PROJ-123 (nếu cả tệp có cùng mã)" /></Field><Field label="Phiên bản"><Input value={resolvedImportMeta.version} onChange={(event) => setImportMeta((value) => ({ ...value, version: event.target.value }))} placeholder="v2.1" /></Field><Field label="Ngày hiệu lực"><Input type="date" value={resolvedImportMeta.effectiveAt} onChange={(event) => setImportMeta((value) => ({ ...value, effectiveAt: event.target.value }))} /></Field><Field className="md:col-span-2" label="Requirement cha (tuỳ chọn)"><Select multiple className="min-h-24" value={resolvedImportMeta.parentRequirements} onChange={(event) => setImportMeta((value) => ({ ...value, parentRequirements: [...event.target.selectedOptions].map((item) => item.value) }))}>{(requirements?.data || []).filter((item) => item.status === "Baselined").map((item) => <option key={item._id} value={item._id}>{item.requirementId} · {item.title}</option>)}</Select></Field></div>}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3"><p className="text-xs text-slate-600 dark:text-slate-300">Hỗ trợ PDF, DOC, DOCX · tối đa 10 MB · nội dung luôn cần được rà soát trước khi gửi duyệt.</p>
        <label className="inline-flex h-10 cursor-pointer items-center justify-center rounded-lg bg-violet-600 px-4 text-sm font-semibold text-white hover:bg-violet-700">
          {upload.isPending ? "Đang xử lý tài liệu…" : "Tải và trích xuất User Story"}
          <input
            className="hidden"
            type="file"
            accept=".pdf,.doc,.docx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
            disabled={upload.isPending}
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) upload.mutate(file);
              e.target.value = "";
            }}
          />
        </label>
      </div>
      </div>}
      {!!sourceStories.length && <div className="mt-7 border-t border-slate-200 pt-5 dark:border-slate-700"><div className="flex flex-wrap items-start justify-between gap-3"><div><p className="font-semibold">User Story nguồn đã lưu</p><p className="mt-1 text-xs text-slate-500">Xem User Story nguồn theo nhóm chức năng.</p></div><Button asChild><Link to={storyLibraryUrl}>Mở Thư viện User Story <ArrowRight className="h-4 w-4" /></Link></Button></div><div className="mt-4 grid gap-3 sm:grid-cols-3"><div className="rounded-xl border border-slate-200 p-4 dark:border-slate-700"><p className="text-2xl font-bold">{sourceStories.length}</p><p className="mt-1 text-xs text-slate-500">Tổng User Story nguồn</p></div><div className="rounded-xl border border-amber-300 bg-amber-50/60 p-4 dark:border-amber-900 dark:bg-amber-950/20"><p className="text-2xl font-bold text-amber-700 dark:text-amber-300">{pendingStories.length}</p><p className="mt-1 text-xs text-amber-700 dark:text-amber-300">Đang chờ duyệt</p></div><div className="rounded-xl border border-emerald-300 bg-emerald-50/60 p-4 dark:border-emerald-900 dark:bg-emerald-950/20"><p className="text-2xl font-bold text-emerald-700 dark:text-emerald-300">{approvedStories.length}</p><p className="mt-1 text-xs text-emerald-700 dark:text-emerald-300">Đã duyệt</p></div></div>
      <FunctionalDocumentList items={recentStories}>{(visible) => <div className="space-y-2">
        {visible.map((item) => (
          <StoryDraftCard
            key={`${item._id}-${item.updatedAt || ""}`}
            item={item}
            updateStory={updateStory}
            submitStory={submitStory}
            qaReviewStory={qaReviewStory}
            download={download}
          />
        ))}
      </div>}</FunctionalDocumentList></div>}
      {!intakeOnly && <div className="mt-4 flex flex-wrap items-center justify-between gap-3"><p className="text-xs text-slate-500">Có thể tiếp tục khi ít nhất một Requirement, Use Case hoặc User Story đã được xác nhận.</p><Button variant="outline" disabled={!canContinue} onClick={onNext}>Tiếp tục Test Plan <ArrowRight className="h-4 w-4" /></Button></div>}
    </Card>
  );
}
function ProfileConfig({
  profile,
  profileMode,
  setProfileMode,
  setProfile,
  currentProfile,
  profiles,
  newProfile,
  selectProfile,
  createProfile,
  updateProfile,
  integrations,
  activeProject,
  projects,
  github,
  git,
  setGit,
  analyzeGithub,
  GitHubForm,
  onNext,
}) {
  const [editingGitHubProfile, setEditingGitHubProfile] = useState(false);
  const change = (key, value) => setProfile({ ...profile, [key]: value });
  const save = currentProfile ? updateProfile : createProfile;
  const sourceReady =
    currentProfile?.mode !== "GitHubE2E" ||
    Boolean(
      currentProfile.repository?.fullName &&
        currentProfile.repository?.commitSha,
    );
  if (!activeProject)
    return (
      <Card className="p-5">
        <SectionTitle
          title="Bắt đầu với một project"
          description="Project lưu các yêu cầu, Profile và kết quả kiểm thử của cùng một sản phẩm."
        />
        {projects.isPending ? (
          <p className="mt-4 text-sm text-slate-500">Đang tải project…</p>
        ) : projects.isError ? (
          <div className="mt-4">
            <p className="text-sm text-rose-600">
              Không tải được danh sách project.
            </p>
            <Button
              className="mt-2"
              variant="outline"
              onClick={() => projects.refetch()}
            >
              Thử tải lại
            </Button>
          </div>
        ) : (
          <>
            <p className="mt-4 text-sm text-slate-500">
              Chọn project phía trên hoặc tạo project mới trước.
            </p>
            <Button className="mt-3" asChild>
              <Link to="/projects">Mở danh sách project</Link>
            </Button>
          </>
        )}
      </Card>
    );
  return (
    <Card className="border-slate-200 p-5 dark:border-slate-700 sm:p-6">
      <div>
        <p className="text-xs font-bold uppercase tracking-wider text-violet-700 dark:text-violet-300">
          Bước 1 · Bắt đầu
        </p>
        <h2 className="mt-2 text-xl font-bold tracking-tight text-slate-950 dark:text-white">
          Nguồn và phạm vi hệ thống
        </h2>
        <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-700 dark:text-slate-300">
          Profile lưu ngữ cảnh chung cho Use Case, User Story và Test Case. Chưa
          cần URL hoặc môi trường chạy để tạo tài liệu.
        </p>
      </div>
      <div className="mt-6 grid gap-5 md:grid-cols-2">
        <div>
          <Field label="Tên Profile *">
            <Input
              value={profile.name}
              onChange={(e) => change("name", e.target.value)}
              placeholder="Ví dụ: Kiểm thử đặt món FoodRush"
            />
          </Field>
          <p className="mt-2 text-sm font-medium leading-5 text-slate-700 dark:text-slate-200">
            Đặt tên để dễ tìm lại hồ sơ.
          </p>
        </div>
        <div>
          {profiles.isPending ? (
            <p className="text-sm text-slate-700 dark:text-slate-300">
              Đang tải Profile…
            </p>
          ) : profiles.isError ? (
            <div className="text-sm text-rose-700 dark:text-rose-300">
              <p>Không tải được Profile của project.</p>
              <Button
                variant="outline"
                size="sm"
                className="mt-2"
                onClick={() => profiles.refetch()}
              >
                Thử tải lại
              </Button>
            </div>
          ) : (profiles.data || []).length ? (
            <>
              <Field label="Profile đã lưu">
                <Select
                  value={currentProfile?._id || ""}
                  onChange={(e) => {
                    setEditingGitHubProfile(false);
                    selectProfile(e.target.value);
                  }}
                >
                  <option value="">Tạo Profile mới</option>
                  {profiles.data.map((item) => (
                    <option key={item._id} value={item._id}>
                      {item.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <p className="mt-2 text-sm leading-5 text-slate-600 dark:text-slate-300">
                Chọn hồ sơ đã lưu để tiếp tục.
              </p>
            </>
          ) : (
            <p className="pt-1 text-sm leading-6 text-slate-600 dark:text-slate-300">
              Chưa có Profile trong project này. Hãy tạo hồ sơ đầu tiên.
            </p>
          )}
        </div>
      </div>
      {!currentProfile && (
        <fieldset className="mt-6">
          <legend className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Chọn nguồn để bắt đầu
          </legend>
          <div className="mt-3 grid gap-3 md:grid-cols-2">
            {[
              {
                value: "SystemProfile",
                title: "Mô tả hoặc tài liệu yêu cầu",
                detail:
                  "Tự mô tả hệ thống; có thể tải tài liệu ở bước User Story.",
                Icon: FileCheck2,
              },
              {
                value: "GitHubE2E",
                title: "Repository GitHub",
                detail:
                  "Phân tích mã nguồn để thiết kế tài liệu, không cần Docker.",
                Icon: FileCode2,
              },
            ].map(({ value, title, detail, Icon }) => (
              <button
                key={value}
                type="button"
                aria-pressed={profileMode === value}
                onClick={() => setProfileMode(value)}
                className={`flex min-h-24 items-start gap-3 rounded-xl border p-4 text-left transition duration-200 motion-safe:hover:-translate-y-0.5 motion-safe:hover:shadow-md motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-600 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-slate-900 ${profileMode === value ? "border-violet-600 bg-violet-50 ring-1 ring-violet-600 dark:border-violet-400 dark:bg-violet-950/50 dark:ring-violet-400" : "border-slate-200 bg-white hover:border-violet-400 dark:border-slate-700 dark:bg-slate-900 dark:hover:border-violet-400"}`}
              >
                <Icon
                  aria-hidden="true"
                  className="mt-0.5 h-5 w-5 shrink-0 text-violet-700 dark:text-violet-300"
                />
                <span>
                  <span className="block text-sm font-bold text-slate-900 dark:text-white">
                    {title}
                  </span>
                  <span className="mt-1 block text-sm font-medium leading-5 text-slate-700 dark:text-slate-200">
                    {detail}
                  </span>
                </span>
              </button>
            ))}
          </div>
        </fieldset>
      )}
      {currentProfile?.mode === "GitHubE2E" && !editingGitHubProfile && (
        <GitHubProfileSummary
          profile={currentProfile}
          sourceReady={sourceReady}
          onEdit={() => setEditingGitHubProfile(true)}
          onCreate={newProfile}
          onNext={onNext}
        />
      )}
      {!currentProfile && profileMode === "GitHubE2E" ? (
        <div className="mt-6">
          <GitHubForm
            {...{
              github,
              integrations,
              git,
              setGit,
              analyzeGithub,
              activeProject,
              profile,
            }}
          />
        </div>
      ) : (
        !(currentProfile?.mode === "GitHubE2E" && !editingGitHubProfile) && (
          <>
            <div className="mt-6 grid gap-5 md:grid-cols-2">
              <div className="md:col-span-2">
                <Field label="Mô tả hệ thống và phạm vi kiểm thử">
                  <Textarea
                    rows={3}
                    value={profile.description || ""}
                    onChange={(e) => change("description", e.target.value)}
                    placeholder="Ví dụ: Sinh viên đăng nhập, tìm khóa học và nộp bài tập. Mô tả những gì đã biết; nội dung chưa rõ sẽ cần QA xác nhận."
                  />
                </Field>
              </div>
              <div>
                <Field label="Website tham khảo (tuỳ chọn)">
                  <Input
                    value={profile.referenceUrl || ""}
                    onChange={(e) => change("referenceUrl", e.target.value)}
                    placeholder="https://example.com"
                  />
                </Field>
                <p className="mt-2 text-sm font-medium leading-5 text-slate-700 dark:text-slate-200">
                  Chỉ lưu để tham khảo; không tự đọc website hoặc dùng làm môi
                  trường chạy.
                </p>
              </div>
              <div>
                <Field label="Vai trò / tham chiếu tài khoản (tuỳ chọn)">
                  <Input
                    value={profile.roles}
                    onChange={(e) => change("roles", e.target.value)}
                    placeholder="Sinh viên | /login | student-e2e"
                  />
                </Field>
                <p className="mt-2 text-sm font-medium leading-5 text-slate-700 dark:text-slate-200">
                  Chỉ nhập tham chiếu; không nhập mật khẩu hoặc thông tin bí
                  mật.
                </p>
              </div>
            </div>
            <div className="mt-7 flex flex-col gap-3 border-t border-slate-200 pt-5 dark:border-slate-700 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-sm font-medium leading-5 text-slate-700 dark:text-slate-200">
                Bạn có thể dừng sau khi xuất tài liệu; môi trường được chọn ở
                bước thực thi.
              </p>
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  onClick={() => setEditingGitHubProfile(false)}
                  className={
                    currentProfile?.mode === "GitHubE2E" ? "" : "hidden"
                  }
                >
                  Xem Profile
                </Button>
                <Button
                  size="lg"
                  className="shrink-0 bg-gradient-to-r from-violet-800 to-indigo-700 text-white shadow-[0_8px_22px_-8px_rgba(109,40,217,0.65)] enabled:hover:from-violet-900 enabled:hover:to-indigo-800 disabled:shadow-none"
                  disabled={!activeProject || !profile.name || save.isPending}
                  onClick={() => save.mutate()}
                >
                  {save.isPending
                    ? "Đang lưu…"
                    : currentProfile
                      ? "Lưu Profile"
                      : "Tạo Profile"}
                </Button>
              </div>
            </div>
          </>
        )
      )}
      {currentProfile &&
        !(currentProfile.mode === "GitHubE2E" && !editingGitHubProfile) && (
          <div className="mt-4 flex flex-wrap justify-end gap-2">
            <Button variant="outline" onClick={newProfile}>
              Tạo Profile mới
            </Button>
            <Button disabled={!sourceReady} onClick={onNext}>
              Tiếp tục Use Case <ArrowRight className="h-4 w-4" />
            </Button>
          </div>
        )}
    </Card>
  );
}

function GitHubProfileSummary({
  profile,
  sourceReady,
  onEdit,
  onCreate,
  onNext,
}) {
  const map = profile.systemMap || {};
  const modules = Array.isArray(map.modules) ? map.modules : [];
  const risks = Array.isArray(map.risks) ? map.risks : [];
  const files = profile.repository?.selectedPaths || [];
  return (
    <section className="mt-6 rounded-xl border border-emerald-200 bg-emerald-50/40 p-5 dark:border-emerald-900 dark:bg-emerald-950/20">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-sm font-bold text-emerald-900 dark:text-emerald-100">
            Profile GitHub đã tạo
          </p>
          <p className="mt-1 text-sm text-emerald-800 dark:text-emerald-200">
            Đây là ngữ cảnh đã lưu từ nguồn bạn chọn; không cần tạo lại hoặc
            điền form rỗng.
          </p>
        </div>
        <Badge tone="green">Ready</Badge>
      </div>
      <dl className="mt-5 grid gap-3 text-sm sm:grid-cols-3">
        <div>
          <dt className="text-slate-500">Repository</dt>
          <dd className="mt-1 break-all font-semibold">
            {profile.repository?.fullName || "Chưa xác định"}
          </dd>
        </div>
        <div>
          <dt className="text-slate-500">Branch</dt>
          <dd className="mt-1 font-semibold">
            {profile.repository?.ref || "—"}
          </dd>
        </div>
        <div>
          <dt className="text-slate-500">Commit</dt>
          <dd className="mt-1 break-all font-semibold">
            {profile.repository?.commitSha?.slice(0, 12) || "Chưa xác định"}
          </dd>
        </div>
      </dl>
      <div className="mt-5 grid gap-3 sm:grid-cols-3">
        <div className="rounded-lg bg-white/70 p-3 dark:bg-slate-900/50">
          <strong>{modules.length}</strong>
          <p className="mt-1 text-xs text-slate-500">module được nhận diện</p>
        </div>
        <div className="rounded-lg bg-white/70 p-3 dark:bg-slate-900/50">
          <strong>{files.length}</strong>
          <p className="mt-1 text-xs text-slate-500">
            tệp đã dùng để phân tích
          </p>
        </div>
        <div className="rounded-lg bg-white/70 p-3 dark:bg-slate-900/50">
          <strong>{risks.length}</strong>
          <p className="mt-1 text-xs text-slate-500">rủi ro cần lưu ý</p>
        </div>
      </div>
      <details className="mt-5 rounded-lg border border-emerald-200 bg-white/70 p-3 text-sm dark:border-emerald-900 dark:bg-slate-900/50">
        <summary className="cursor-pointer font-semibold">
          Xem System Map và tệp nguồn
        </summary>
        <div className="mt-3 space-y-3">
          <div>
            <p className="font-semibold">Modules</p>
            {modules.length ? (
              <ul className="mt-1 list-disc space-y-1 pl-5 text-slate-700 dark:text-slate-300">
                {modules.map((item, index) => (
                  <li key={`${item.name || "module"}-${index}`}>
                    {item.name || "Chưa đặt tên"}
                    {Array.isArray(item.routes) && item.routes.length
                      ? ` · ${item.routes.join(", ")}`
                      : ""}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-1 text-slate-500">
                AI chưa xác định module rõ ràng.
              </p>
            )}
          </div>
          <div>
            <p className="font-semibold">Rủi ro</p>
            {risks.length ? (
              <ul className="mt-1 list-disc space-y-1 pl-5 text-slate-700 dark:text-slate-300">
                {risks.map((risk, index) => (
                  <li key={index}>
                    {typeof risk === "string" ? risk : JSON.stringify(risk)}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-1 text-slate-500">Chưa có rủi ro được nêu.</p>
            )}
          </div>
          <div>
            <p className="font-semibold">Tệp nguồn ({files.length})</p>
            <ul className="mt-1 max-h-40 list-disc space-y-1 overflow-auto break-all pl-5 text-slate-700 dark:text-slate-300">
              {files.map((file) => (
                <li key={file}>{file}</li>
              ))}
            </ul>
          </div>
        </div>
      </details>
      <div className="mt-5 flex flex-wrap justify-end gap-2">
        <Button variant="outline" onClick={onEdit}>
          Chỉnh sửa ghi chú
        </Button>
        <Button variant="outline" onClick={onCreate}>
          Tạo Profile mới
        </Button>
        <Button disabled={!sourceReady} onClick={onNext}>
          Tiếp tục Use Case <ArrowRight className="h-4 w-4" />
        </Button>
      </div>
    </section>
  );
}
function Overview({ title, description, count, action, to }) {
  return (
    <Card className="p-8 text-center">
      <CheckCircle2 className="mx-auto h-10 w-10 text-violet-500" />
      <h2 className="mt-3 text-lg font-semibold">{title}</h2>
      <p className="mx-auto mt-2 max-w-2xl text-sm leading-6 text-slate-500">
        {description}
      </p>
      {typeof count === "number" && (
        <p className="mt-3 text-sm font-semibold text-violet-600">
          {count} mục đã được duyệt
        </p>
      )}
      <Button className="mt-5" asChild>
        <Link to={to}>
          {action}
          <ArrowRight className="h-4 w-4" />
        </Link>
      </Button>
    </Card>
  );
}
function Blocked({ title, description, onClick }) {
  return (
    <Card className="p-8 text-center">
      <FileCheck2 className="mx-auto h-10 w-10 text-amber-500" />
      <h2 className="mt-3 text-lg font-semibold">{title}</h2>
      <p className="mx-auto mt-2 max-w-xl text-sm leading-6 text-slate-500">
        {description}
      </p>
      <Button className="mt-5" onClick={onClick}>
        Mở bước cần hoàn tất
      </Button>
    </Card>
  );
}
function TestPlanning({
  activeProject,
  profile,
  stories,
  items,
  onNext,
  setActiveStep,
}) {
  const qc = useQueryClient();
  const [form, setForm] = useState({
    name: "",
    scope: "",
    strategy: "",
    data: "",
    environment: "",
    risks: "",
  });
  const approve = useMutation({
    mutationFn: ({ id, reviewNote }) =>
      executionApi.decidePlan(id, {
        decision: "Approved",
        reviewNote,
      }),
    onSuccess: () => {
      toast.success("Đã duyệt Test Plan");
      qc.invalidateQueries({ queryKey: ["e2e-plans"] });
    },
    onError: (error) => toast.error(error.message),
  });
  const approvedStories = stories.filter(
    (item) => item.approvalStatus === "Approved",
  );
  const canSubmitPlan = approvedStories.length > 0 && form.name.trim() && form.scope.trim() && form.strategy.trim() && form.environment.trim();
  const suggest = useMutation({
    mutationFn: () =>
      executionApi.suggestPlanFromRequirements({
        project: activeProject,
        userStories: approvedStories.map((item) => ({
          title: item.title,
          description: item.description,
          acceptanceCriteria: item.acceptanceCriteria,
        })),
        environment: form.environment || "Staging",
      }),
    onSuccess: ({ suggestion, fallback }) => {
      setForm({
        name: suggestion.name || "",
        scope: suggestion.scope || "",
        strategy: suggestion.testStrategy || "",
        data: suggestion.testData || "",
        environment: suggestion.environment || "",
        risks: suggestion.risks || "",
      });
      toast.success(
        fallback
          ? "Đã điền bản nháp theo User Story; bạn hãy rà soát trước khi gửi duyệt."
          : "AI đã đề xuất Test Plan; bạn hãy rà soát trước khi gửi duyệt.",
      );
    },
    onError: (error) => toast.error(error.message),
  });
  const create = useMutation({
    mutationFn: () =>
      executionApi.createPlan({
        project: activeProject,
        systemProfile: profile._id,
        userStories: approvedStories.map((story) => story._id),
        kind: "TestPlan",
        name: form.name,
        scope: form.scope,
        testStrategy: form.strategy,
        environment: form.environment,
        description: `Test data: ${form.data}\nRủi ro: ${form.risks}`,
        objectives: ["Xác nhận các User Story và Use Case đã duyệt."],
        entryCriteria: ["Environment sẵn sàng", "Test data sẵn sàng"],
        exitCriteria: ["Test Case đã được review", "Bug Critical đã triage"],
        approvalStatus: "PendingApproval",
      }),
    onSuccess: () => {
      toast.success("Đã gửi Test Plan cho QA duyệt");
      qc.invalidateQueries({ queryKey: ["e2e-plans"] });
      onNext();
    },
    onError: (error) => toast.error(error.message),
  });
  return (
    <Card className="p-5">
      <SectionTitle
        title="Test Plan · dùng User Story có sẵn hoặc AI gợi ý"
        description="Có thể dùng User Story đã duyệt làm nguồn để AI đề xuất phạm vi, rủi ro, approach, test data và môi trường; QA vẫn là người quyết định bản cuối."
      />
      <div className="mt-4 rounded-xl border border-dashed border-violet-300 bg-violet-50/40 p-4 dark:border-violet-900 dark:bg-violet-950/20">
        <p className="text-sm font-semibold">Không có Test Plan sẵn?</p>
        <p className="mt-1 text-xs text-slate-500">
          AI sẽ đề xuất bản nháp từ {approvedStories.length} User Story đã duyệt
          trong flow này.
        </p>
        {!approvedStories.length && (
          <p className="mt-2 text-xs text-amber-700 dark:text-amber-300">
            Chưa có User Story được duyệt.{" "}
            <button
              type="button"
              className="font-semibold underline"
              onClick={() => setActiveStep("story")}
            >
              Tạo hoặc gửi duyệt User Story
            </button>
            .
          </p>
        )}
        <Button
          className="mt-3"
          variant="outline"
          disabled={!approvedStories.length || suggest.isPending}
          onClick={() => suggest.mutate()}
        >
          {suggest.isPending ? "AI đang đề xuất…" : "Nhờ AI gợi ý Test Plan"}
        </Button>
      </div>
      <div className="mt-5 grid gap-3 md:grid-cols-2">
        <Field label="Tên Test Plan">
          <Input
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            placeholder="CTU Login E2E · Sprint 1"
          />
        </Field>
        <Field label="Môi trường">
          <Input
            value={form.environment}
            onChange={(e) => setForm({ ...form, environment: e.target.value })}
            placeholder="Staging · Chrome"
          />
        </Field>
        <Field label="Phạm vi">
          <Textarea
            value={form.scope}
            onChange={(e) => setForm({ ...form, scope: e.target.value })}
            placeholder="Đăng nhập thành công từ login page đến homepage."
          />
        </Field>
        <Field label="Approach">
          <Textarea
            value={form.strategy}
            onChange={(e) => setForm({ ...form, strategy: e.target.value })}
            placeholder="Risk-based E2E; ưu tiên xác thực và phân quyền."
          />
        </Field>
        <Field label="Test data">
          <Textarea
            value={form.data}
            onChange={(e) => setForm({ ...form, data: e.target.value })}
            placeholder="CTU_E2E_STUDENT"
          />
        </Field>
        <Field label="Rủi ro / xử lý">
          <Textarea
            value={form.risks}
            onChange={(e) => setForm({ ...form, risks: e.target.value })}
            placeholder="SSO timeout — retry và ghi evidence."
          />
        </Field>
      </div>
      <Button
        className="mt-4"
        disabled={
          !canSubmitPlan ||
          create.isPending
        }
        onClick={() => create.mutate()}
      >
        Gửi QA duyệt Test Plan
      </Button>
      <div className="mt-5 space-y-2">
        {items.map((item) => (
          <div key={item._id} className="rounded-lg border p-3 text-sm">
            <Badge tone={statusTone[item.approvalStatus] || "slate"}>
              {item.approvalStatus}
            </Badge>
            <strong className="ml-2">{item.name}</strong>
            {item.approvalStatus === "PendingApproval" && (
              <Button
                className="ml-3"
                size="sm"
                disabled={approve.isPending || item.quality?.canApprove === false}
                onClick={() => { const reviewNote = window.prompt("Ghi chú duyệt; nếu tự duyệt hãy nêu lý do Project không có QA khác (tối thiểu 10 ký tự):"); if (reviewNote?.trim()) approve.mutate({ id: item._id, reviewNote: reviewNote.trim() }); }}
              >
                Duyệt Test Plan
              </Button>
            )}
          </div>
        ))}
      </div>
    </Card>
  );
}
function CaseStep({
  useCases,
  stories,
  suites,
  target,
  setTarget,
  generate,
  cases,
  onNext,
}) {
  const approvedStories = stories.filter(
    (item) => item.approvalStatus === "Approved",
  );
  const update = (key, value) => setTarget({ ...target, [key]: value });
  return (
    <Card className="p-5">
      <SectionTitle
        title="Test Case"
        description="Chọn đúng Use Case, User Story và nhóm Test Case nội bộ; chỉ sinh case trong cùng phạm vi."
      />
      <div className="mt-5 grid gap-3 md:grid-cols-3">
        <Select
          value={target.useCaseId}
          onChange={(e) => update("useCaseId", e.target.value)}
        >
          <option value="">Use Case đã duyệt</option>
          {(useCases.data || [])
            .filter((item) => item.status === "Approved")
            .map((item) => (
              <option key={item._id} value={item._id}>
                {item.code} · {item.name}
              </option>
            ))}
        </Select>
        <Select
          value={target.storyId}
          onChange={(e) => update("storyId", e.target.value)}
        >
          <option value="">User Story đã duyệt</option>
          {approvedStories.map((item) => (
            <option key={item._id} value={item._id}>
              {item.title}
            </option>
          ))}
        </Select>
        <Select
          value={target.suiteId}
          onChange={(e) => update("suiteId", e.target.value)}
        >
          <option value="">Module / nhóm Test Case</option>
          {(suites.data || []).filter((item) => item.quality?.canApprove !== false).map((item) => (
            <option key={item._id} value={item._id}>
              {item.name}
            </option>
          ))}
        </Select>
      </div>
      <Button
        className="mt-4"
        disabled={
          !target.useCaseId ||
          !target.storyId ||
          !target.suiteId ||
          generate.isPending
        }
        onClick={() => generate.mutate()}
      >
        <ClipboardCheck className="h-4 w-4" />
        Sinh Test Case
      </Button>
      <p className="mt-5 text-sm text-slate-500">
        Đã có {cases.length} Test Case trong System Profile. QA cần rà locator,
        test data và expected result trước khi gửi review.
      </p>
      <Button
        variant="outline"
        className="mt-3"
        disabled={!cases.length}
        onClick={onNext}
      >
        Sang QA review
      </Button>
    </Card>
  );
}
function ReviewStep({ cases, onNext }) {
  const approved = cases.filter((item) => item.status === "Approved").length;
  return (
    <Card className="p-5">
      <SectionTitle
        title="QA review / approve"
        description="QA review các Test Case trong ngữ cảnh Test Plan; chỉ case approved mới được đưa vào Automation hoặc Execution."
      />
      <div className="mt-5 grid grid-cols-2 gap-3">
        <div className="rounded-xl bg-slate-50 p-4 text-sm dark:bg-slate-900">
          <strong>{cases.length}</strong>
          <p className="mt-1 text-xs">Tổng Test Case</p>
        </div>
        <div className="rounded-xl bg-emerald-50 p-4 text-sm dark:bg-emerald-950/30">
          <strong>{approved}</strong>
          <p className="mt-1 text-xs">Đã duyệt</p>
        </div>
      </div>
      <Button className="mt-5" asChild>
        <Link to="/approvals">Mở hàng chờ QA review</Link>
      </Button>
      <Button
        variant="outline"
        className="ml-2 mt-5"
        disabled={!approved}
        onClick={onNext}
      >
        Gắn môi trường chạy <ArrowRight className="h-4 w-4" />
      </Button>
    </Card>
  );
}
function DocumentExports({ useCases, stories, plans, cases, download }) {
  const [selected, setSelected] = useState({});
  const groups = [
    {
      key: "use-case",
      title: "Use Case",
      items: useCases,
      format: "docx",
      label: (item) => `${item.code || ""} · ${item.name}`,
    },
    {
      key: "user-story",
      title: "User Story",
      items: stories,
      format: "docx",
      label: (item) => item.title,
    },
    {
      key: "test-plan",
      title: "Test Plan",
      items: plans,
      format: "docx",
      label: (item) => item.name,
    },
    {
      key: "test-case",
      title: "Test Case",
      items: cases,
      format: "xlsx",
      label: (item) => `${item.testCaseId || ""} · ${item.title}`,
    },
  ];
  return (
    <Card className="document-stage document-form p-5">
      <div className="document-stage-title document-tone-green"><SectionTitle
        title="Chỉ cần tài liệu? Xuất và hoàn tất tại đây"
        description="Bạn không cần tạo môi trường hay chạy automation để tải tài liệu. Hãy kiểm tra trạng thái và nội dung trước khi sử dụng."
      /></div>
      <div className="mt-4 grid gap-3 md:grid-cols-2">
        {groups.map((group) => (
          <div key={group.key} className="document-tinted document-tone-blue rounded-xl border border-sky-200 p-4 dark:border-sky-900">
            <Field label={group.title}>
              <Select
                value={selected[group.key] || ""}
                onChange={(event) =>
                  setSelected({ ...selected, [group.key]: event.target.value })
                }
              >
                <option value="">
                  {group.items.length
                    ? `Chọn ${group.title}`
                    : `Chưa có ${group.title}`}
                </option>
                {group.items.map((item) => (
                  <option key={item._id} value={item._id}>
                    {group.label(item)} ·{" "}
                    {item.approvalStatus || item.status || "Draft"}
                  </option>
                ))}
              </Select>
            </Field>
            <Button
              size="sm"
              variant="outline"
              className="mt-2"
              disabled={!selected[group.key]}
              onClick={() => {
                const id = selected[group.key];
                const request =
                  group.key === "test-plan"
                    ? () => executionApi.exportPlan(id, group.format)
                    : () => e2eApi.exportArtifact(group.key, id, group.format);
                download(request, `${group.key}-${id}.${group.format}`);
              }}
            >
              Tải {group.title}
              {group.format === "xlsx" ? " · Excel" : ""}
            </Button>
          </div>
        ))}
      </div>
      {cases.length > 1 && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-violet-200 bg-violet-50/50 p-4 dark:border-violet-900 dark:bg-violet-950/20">
          <div>
            <p className="text-sm font-semibold">Xuất toàn bộ Test Case</p>
            <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
              Một workbook Excel chứa {cases.length} case, các bước, dữ liệu
              an toàn và liên kết truy vết.
            </p>
          </div>
          <Button
            variant="outline"
            onClick={() =>
              download(
                () => testCaseApi.exportMany(cases.map((item) => item._id)),
                "test-cases.xlsx",
              )
            }
          >
            Tải bộ Test Case (.xlsx)
          </Button>
        </div>
      )}
    </Card>
  );
}
function automationScriptsUrl({ project, profile, environment, run }) {
  const params = new URLSearchParams({ project, section: "scripts" });
  if (profile) params.set("returnProfile", profile);
  if (environment) params.set("environment", environment);
  if (run) params.set("run", run);
  return `/automation?${params}`;
}

function RuntimeBindingStep({
  profile,
  environments,
  project,
  requestedEnvironment,
  updateProfile,
  onBound,
  run,
}) {
  const [selected, setSelected] = useState(
    String(
      requestedEnvironment ||
        profile?.environment?._id ||
        profile?.environment ||
        "",
    ),
  );
  const [showBuilder, setShowBuilder] = useState(false);
  const builderRef = useRef(null);
  useEffect(() => {
    if (showBuilder) builderRef.current?.scrollIntoView({ block: "start" });
  }, [showBuilder]);
  const all = environments?.data || [];
  const ready = all.filter((item) => item.status === "Ready" && item.targetUrl);
  const boundId = String(
    profile?.environment?._id || profile?.environment || "",
  );
  const bound = ready.find((item) => String(item._id) === boundId);
  const runtimeUrl = boundId ? bound?.targetUrl : profile?.baseUrl;
  const selectedEnvironment = ready.find((item) => String(item._id) === selected);
  const scriptsUrl = selectedEnvironment && automationScriptsUrl({
    project, profile: profile?._id, environment: selectedEnvironment._id, run,
  });
  const bindEnvironment = (environmentId) => {
    if (!environmentId || updateProfile.isPending) return;
    updateProfile.mutate(
      { environment: environmentId, baseUrl: "" },
      {
        onSuccess: () => {
          environments.refetch();
          toast.success("Đã gắn môi trường vào Profile.");
          onBound?.();
        },
      },
    );
  };
  return (
    <section className="overflow-hidden rounded-2xl border border-sky-200 bg-gradient-to-br from-sky-100/90 via-cyan-50/80 to-indigo-100/70 shadow-sm dark:border-sky-900 dark:from-sky-950/40 dark:via-slate-950 dark:to-indigo-950/30">
      <header className="border-b border-sky-200/80 px-5 py-5 dark:border-sky-900 sm:px-6">
        <p className="text-xs font-bold uppercase tracking-wide text-sky-700 dark:text-sky-300">Môi trường cho Test Run</p>
        <h2 className="mt-1 text-xl font-bold text-slate-950 dark:text-white">Chọn website cần kiểm thử</h2>
        <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-600 dark:text-slate-300">Chọn website đang hoạt động mà Test Case sẽ truy cập. Danh sách chỉ hiển thị các môi trường đã kiểm tra và sẵn sàng sử dụng.</p>
      </header>
      <div className="px-5 py-5 sm:px-6">
      {environments?.isPending ? (
        <p className="mt-4 text-sm text-slate-500">Đang tải môi trường…</p>
      ) : environments?.isError ? (
        <div className="mt-4 rounded-lg border p-4">
          <p className="text-sm">Không tải được danh sách môi trường.</p>
          <Button
            size="sm"
            variant="outline"
            className="mt-2"
            onClick={() => environments.refetch()}
          >
            Thử tải lại
          </Button>
        </div>
      ) : ready.length ? (
        <div className="grid gap-3 md:grid-cols-[1fr_auto]">
          <Select
            value={selectedEnvironment?._id || ""}
            onChange={(e) => setSelected(e.target.value)}
          >
            <option value="">Chọn website đã sẵn sàng</option>
            {ready.map((item) => (
              <option key={item._id} value={item._id}>
                {item.name} · {item.targetUrl}
              </option>
            ))}
          </Select>
          <Button
            disabled={
              !selectedEnvironment ||
              selected === boundId ||
              updateProfile.isPending
            }
            onClick={() => bindEnvironment(selected)}
          >
            Lưu lựa chọn
          </Button>
        </div>
      ) : (
        <div className="mt-5 rounded-xl border border-dashed border-slate-300 p-4 dark:border-slate-700">
          <p className="text-sm font-semibold">Chưa có môi trường sẵn sàng</p>
          <p className="mt-1 text-xs leading-5 text-slate-500">
            {all.length
              ? "Project có môi trường chưa Ready. Kiểm tra lại hoặc tạo môi trường khác tại đây."
              : "Bạn có thể dùng website đang chạy hoặc dựng từ GitHub + Docker ngay tại đây."}
          </p>
        </div>
      )}
      <p className="mt-4 border-l-4 border-sky-500 pl-3 text-sm font-medium text-slate-700 dark:text-slate-200">
        {runtimeUrl
          ? `Website đang được chọn: ${runtimeUrl}`
          : boundId
            ? "Môi trường đã gắn chưa sẵn sàng."
            : "Chưa chọn website để chạy Test Case."}
      </p>
      {profile?.repository?.fullName && (
        <p className="mt-3 text-xs text-slate-500">
          Nguồn tài liệu: {profile.repository.fullName} ·{" "}
          {profile.repository.commitSha?.slice(0, 12) || profile.repository.ref}
          .{" "}
          {bound?.repository?.fullName
            ? `Môi trường: ${bound.repository.fullName} · ${bound.repository.commitSha?.slice(0, 12) || bound.repository.ref || "chưa xác định commit"}.`
            : "Với URL có sẵn, hãy xác nhận phiên bản ứng dụng tương ứng với nguồn tài liệu."}{" "}
          QA cần xác nhận hai phiên bản phù hợp trước khi chạy.
        </p>
      )}
      <div className="mt-5 flex flex-wrap gap-2 border-t border-sky-200/80 pt-4 dark:border-sky-900">
        <Button
          variant="outline"
          aria-expanded={showBuilder}
          aria-controls="runtime-environment-builder"
          onClick={() => setShowBuilder((value) => !value)}
        >
          {showBuilder
            ? "Đóng phần tạo môi trường"
            : "Tạo hoặc kiểm tra website khác"}
        </Button>
        {scriptsUrl ? (
          <Button asChild><Link to={scriptsUrl}>Tiếp tục chuẩn bị Test Script</Link></Button>
        ) : (
          <Button disabled>Tiếp tục chuẩn bị Test Script</Button>
        )}
      </div>
      {selectedEnvironment && selected !== boundId && <p className="mt-2 text-xs text-slate-500">Test Script sẽ dùng {selectedEnvironment.name}. Bấm “Lưu lựa chọn” để ghi nhớ website này cho các bước tiếp theo.</p>}
      {showBuilder && (
        <div id="runtime-environment-builder" ref={builderRef} className="mt-5 scroll-mt-24">
          <AutomationLabPage
            embedded
            initialProject={project}
            onEnvironmentReady={(item) => {
              setSelected(String(item._id));
              setShowBuilder(false);
            }}
          />
        </div>
      )}
      </div>
    </section>
  );
}
function AutomationStep({ profile, project, run }) {
  const runtimeUrl = runtimeUrlForProfile(profile);
  return (
    <Card className="p-5">
      <SectionTitle
        title="Automation DSL / Script"
        description="Chỉ sinh và kiểm tra script khi Runtime URL đã được gắn. Các Test Case source-only vẫn là tài liệu thiết kế hợp lệ, nhưng không được đưa vào runner."
      />
      {runtimeUrl ? (
        <p className="mt-4 rounded-lg bg-emerald-50 p-3 text-xs text-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-100">
          Runtime đang dùng: {runtimeUrl}
        </p>
      ) : (
        <p className="mt-4 rounded-lg bg-amber-50 p-3 text-xs text-amber-900 dark:bg-amber-950/30 dark:text-amber-100">
          Cần quay lại bước “Gắn môi trường chạy” trước khi tự động hóa.
        </p>
      )}
      <div className="mt-5 flex flex-wrap gap-2">
        <Button asChild>
          <Link to={automationScriptsUrl({ project, profile: profile?._id, environment: profile?.environment?._id || profile?.environment, run })}>Mở Test Script</Link>
        </Button>
      </div>
    </Card>
  );
}
const runStatuses = {
  NotStarted: { label: "Chưa bắt đầu", color: "border-amber-200 bg-amber-100 text-amber-950 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100" },
  InProgress: { label: "Đang thực hiện", color: "border-blue-200 bg-blue-100 text-blue-950 dark:border-blue-800 dark:bg-blue-950 dark:text-blue-100" },
  Completed: { label: "Đã hoàn tất", color: "border-emerald-200 bg-emerald-100 text-emerald-950 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-100" },
  Aborted: { label: "Đã hủy", color: "border-rose-200 bg-rose-100 text-rose-950 dark:border-rose-800 dark:bg-rose-950 dark:text-rose-100" },
};
const planStatuses = { Draft: "Nháp", PendingApproval: "Chờ duyệt", Approved: "Đã duyệt", Rejected: "Từ chối" };

function ExecutionStep({ project, profile, cases, plans, setActiveStep, requestedRun }) {
  const qc = useQueryClient();
  const [, setSearchParams] = useSearchParams();
  const openRun = (id) => setSearchParams((current) => {
    const next = new URLSearchParams(current);
    if (id) next.set("run", id);
    else next.delete("run");
    return next;
  });
  const runs = useQuery({
    queryKey: ["e2e-runs", project],
    queryFn: () => executionApi.runs(project),
    enabled: Boolean(project),
  });
  const [selected, setSelected] = useState("");
  const [openDialog, setDialog] = useState("");
  const caseIds = new Set(cases.map((item) => String(item._id)));
  const executionPlans = (plans.data || []).filter(
    (item) =>
      item.kind === "ExecutionPlan" &&
      item.testCases?.length &&
      item.testCases.every((testCase) =>
        caseIds.has(String(testCase._id || testCase)),
      ),
  );
  const runtimeUrl = runtimeUrlForProfile(profile);
  const projectRuns = runs.data || [];
  const approvedPlans = executionPlans.filter((item) => item.approvalStatus === "Approved");
  const selectedPlan = approvedPlans.find((item) => item._id === selected);
  const approveExecution = useMutation({
    mutationFn: (id) =>
      executionApi.decidePlan(id, {
        decision: "Approved",
        reviewNote: "Execution Plan đã được duyệt.",
      }),
    onSuccess: () => {
      toast.success("Đã duyệt Execution Plan");
      qc.invalidateQueries({ queryKey: ["e2e-plans"] });
      qc.invalidateQueries({ queryKey: ["test-run-detail"] });
    },
    onError: (error) => toast.error(error.message),
  });
  const submitBoardPlan = useMutation({
    mutationFn: (plan) => executionApi.updatePlan(plan._id, {
      approvalStatus: "PendingApproval",
      objectives: plan.objectives?.length ? plan.objectives : [`Xác minh các Test Case đã duyệt trong phạm vi ${plan.scope}.`],
      testStrategy: plan.testStrategy || "Chạy Manual hoặc script Auto đã duyệt và ghi kết quả từng Test Case.",
      entryCriteria: plan.entryCriteria?.length ? plan.entryCriteria : ["Test Case đã duyệt và môi trường kiểm thử sẵn sàng."],
      exitCriteria: plan.exitCriteria?.length ? plan.exitCriteria : ["Mọi Test Case có kết quả; lỗi phát hiện được ghi vào Bug Log."],
    }),
    onSuccess: () => { toast.success("Đã gửi Execution Plan để duyệt"); qc.invalidateQueries({ queryKey: ["e2e-plans"] }); qc.invalidateQueries({ queryKey: ["test-run-detail"] }); },
    onError: (error) => toast.error(error.message),
  });
  const createRun = useMutation({
    mutationFn: () =>
      executionApi.createRun({
        testPlan: selected,
        name: `${selectedPlan.name} · ${new Date().toLocaleDateString("vi-VN")}`,
        environment: runtimeUrl,
        status: "NotStarted",
      }),
    onSuccess: (run) => {
      setDialog("");
      setSelected("");
      toast.success("Đã tạo Test Run");
      qc.invalidateQueries({ queryKey: ["e2e-runs", project] });
      openRun(run._id);
    },
    onError: (error) => toast.error(error.message),
  });
  const canCreate = Boolean(runtimeUrl && selectedPlan && !createRun.isPending);
  if (requestedRun) {
    return (
      <div>
        <Button type="button" variant="outline" className="border-indigo-300 bg-indigo-100 text-indigo-950 hover:bg-indigo-200 dark:border-indigo-700 dark:bg-indigo-950 dark:text-indigo-100" onClick={() => openRun("")}>
          <ChevronLeft aria-hidden="true" className="h-4 w-4" /> Danh sách Test Run
        </Button>
        <TestRunExecutionPanel
          key={requestedRun}
          runId={requestedRun}
          project={project}
          profile={profile?._id}
          onBindEnvironment={() => setActiveStep("runtime")}
        />
      </div>
    );
  }

  return (
    <section className="overflow-hidden rounded-2xl border border-indigo-200 bg-indigo-50/60 shadow-sm dark:border-indigo-900 dark:bg-slate-950">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-indigo-200 bg-indigo-100/75 p-4 dark:border-indigo-900 dark:bg-indigo-950 sm:px-6">
        <div className="flex items-center gap-2.5">
          <ListChecks aria-hidden="true" className="h-5 w-5 shrink-0 text-violet-700 dark:text-violet-300" />
          <h2 className="text-lg font-bold text-indigo-950 dark:text-indigo-50">Danh sách Test Run</h2>
          {runs.isSuccess && <Badge tone="purple" className="bg-indigo-200 text-indigo-950 dark:bg-indigo-800 dark:text-indigo-50">{projectRuns.length}</Badge>}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" className="border-indigo-300 bg-indigo-100 text-indigo-900 hover:bg-indigo-200 dark:border-indigo-800 dark:bg-indigo-950 dark:text-indigo-100" onClick={() => setDialog("plans")}>Execution Plan</Button>
          <Button type="button" onClick={() => setDialog("create")}>
            <Plus aria-hidden="true" className="h-4 w-4" /> Tạo Test Run
          </Button>
        </div>
      </header>
      {projectRuns.length > 0 && <dl aria-label="Tổng hợp trạng thái Test Run" className="grid grid-cols-2 gap-2 border-b border-indigo-200 p-4 dark:border-indigo-900 sm:grid-cols-4 sm:px-6">
        {Object.entries(runStatuses).map(([status, { label, color }]) => <div key={status} className={`flex flex-col gap-1 rounded-xl border px-3 py-2.5 ${color}`}>
          <dt className="text-xs font-semibold sm:text-sm">{label}</dt>
          <dd className="text-xl font-bold tabular-nums">{projectRuns.filter((run) => (run.status || "NotStarted") === status).length}</dd>
        </div>)}
      </dl>}
      <ul className="divide-y divide-indigo-100 dark:divide-indigo-900/70">
        {projectRuns.map((item) => {
          const mode = item.executionMode || "Manual";
          const automation = mode === "Automation";
          const ModeIcon = automation ? Bot : ClipboardCheck;
          const status = runStatuses[item.status || "NotStarted"];
          return <li key={item._id} className="flex flex-wrap items-center gap-x-4 gap-y-2 bg-slate-50 px-4 py-3.5 even:bg-indigo-50/75 hover:bg-indigo-100/70 dark:bg-slate-900 dark:even:bg-indigo-950/45 dark:hover:bg-indigo-950 sm:px-6">
            <div className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl ${automation ? "bg-violet-200 text-violet-950 dark:bg-violet-900 dark:text-violet-100" : "bg-sky-200 text-sky-950 dark:bg-sky-900 dark:text-sky-100"}`}>
              <ModeIcon aria-hidden="true" className="h-4 w-4" />
            </div>
            <div className="min-w-0 flex-1 basis-44">
              <p className="break-words font-bold text-indigo-950 dark:text-indigo-50">{item.name}</p>
              <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-sm text-slate-700 dark:text-slate-300">
                <Badge className={automation ? "bg-violet-100 text-violet-950 dark:bg-violet-900 dark:text-violet-100" : "bg-sky-100 text-sky-950 dark:bg-sky-900 dark:text-sky-100"}>{mode}</Badge>
                <span className="font-semibold tabular-nums">{item.totalCases ?? 0} Test Case</span>
                {item.environment && <span className="flex min-w-0 items-center gap-1.5 break-all"><Server aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-indigo-600 dark:text-indigo-300" />{item.environment}</span>}
              </div>
            </div>
            <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
              <Badge className={`border px-3 text-xs ${status?.color || "border-slate-300 bg-slate-100 text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"}`}>{status?.label || item.status}</Badge>
              <Button type="button" variant="outline" className="border-indigo-300 bg-indigo-100 text-indigo-950 hover:bg-indigo-200 dark:border-indigo-700 dark:bg-indigo-950 dark:text-indigo-100" aria-label={`Mở Test Run ${item.name}`} onClick={() => openRun(item._id)}>
                Mở Test Run <ArrowRight aria-hidden="true" className="h-4 w-4" />
              </Button>
            </div>
          </li>;
        })}
      </ul>
      {!projectRuns.length && (
        <div className="bg-indigo-50/75 px-6 py-10 text-center text-sm text-indigo-950 dark:bg-indigo-950/40 dark:text-indigo-100">
          <p role="status">{runs.isPending ? "Đang tải Test Run…" : runs.isError ? "Không tải được Test Run." : "Dự án này chưa có Test Run."}</p>
          {runs.isError && <Button type="button" variant="outline" className="mt-3" onClick={() => runs.refetch()}>Thử lại</Button>}
        </div>
      )}

      <Dialog open={openDialog === "create"} onOpenChange={(open) => { if (!open && !createRun.isPending) setDialog(""); }} title="Tạo Test Run"
        className="border-indigo-200 bg-indigo-50 dark:border-indigo-800 dark:bg-slate-950"
        headerClassName="text-indigo-950 dark:text-indigo-100">
        {approvedPlans.length ? (
          <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); if (canCreate) createRun.mutate(); }}>
            <Field label="Execution Plan đã duyệt" className="rounded-xl border border-indigo-200 bg-indigo-100/70 p-3 dark:border-indigo-800 dark:bg-indigo-950">
              <Select required className="border-indigo-300 bg-indigo-100 font-semibold text-indigo-950 [&>option]:bg-indigo-100 dark:border-indigo-700 dark:bg-indigo-900 dark:text-indigo-100 dark:[&>option]:bg-indigo-900" value={selectedPlan?._id || ""} onChange={(event) => setSelected(event.target.value)}>
                <option value="">Chọn kế hoạch</option>
                {approvedPlans.map((item) => <option key={item._id} value={item._id}>{item.name} · {item.testCases.length} Test Case</option>)}
              </Select>
            </Field>
            {runtimeUrl ? <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-950 dark:border-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-100">
              <p className="flex items-center gap-2 font-semibold"><Server aria-hidden="true" className="h-4 w-4" />Môi trường chạy</p>
              <p className="mt-1 break-all">{runtimeUrl}</p>
            </div> : (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
                <span>Chưa chọn môi trường chạy</span>
                <Button type="button" size="sm" variant="outline" onClick={() => setActiveStep("runtime")}>Chọn môi trường</Button>
              </div>
            )}
            <div className="flex justify-end">
              <Button type="submit" disabled={!canCreate}>{createRun.isPending ? "Đang tạo…" : "Tạo Test Run"}</Button>
            </div>
          </form>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-slate-600 dark:text-slate-300">{plans.isPending ? "Đang tải kế hoạch…" : plans.isError ? "Không tải được kế hoạch." : "Chưa có Execution Plan đã duyệt."}</p>
            <Button type="button" variant="outline" onClick={() => setDialog("plans")}>Xem Execution Plan</Button>
          </div>
        )}
      </Dialog>

      <Dialog open={openDialog === "plans"} onOpenChange={(open) => { if (!open) setDialog(""); }} title="Execution Plan"
        className="border-indigo-200 bg-indigo-50 dark:border-indigo-800 dark:bg-slate-950"
        headerClassName="text-indigo-950 dark:text-indigo-100">
        <ul className="space-y-2">
          {executionPlans.map((item) => (
            <li key={item._id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-indigo-200 bg-indigo-100/60 p-3 dark:border-indigo-800 dark:bg-indigo-950">
              <div>
                <p className="text-sm font-semibold">{item.name}</p>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{item.testCases.length} Test Case</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={statusTone[item.approvalStatus] || "slate"}>{planStatuses[item.approvalStatus] || item.approvalStatus}</Badge>
                {item.origin === "Board" && item.approvalStatus === "Draft" && <Button type="button" size="sm" disabled={submitBoardPlan.isPending} onClick={() => submitBoardPlan.mutate(item)}>Gửi duyệt</Button>}
                {item.approvalStatus === "PendingApproval" && <Button type="button" size="sm" disabled={approveExecution.isPending} onClick={() => approveExecution.mutate(item._id)}>Duyệt kế hoạch</Button>}
              </div>
            </li>
          ))}
        </ul>
        {!executionPlans.length && <p role="status" className="text-sm text-slate-600 dark:text-slate-300">{plans.isPending ? "Đang tải kế hoạch…" : plans.isError ? "Không tải được kế hoạch." : "Chưa có Execution Plan trong phạm vi này."}</p>}
        <div className="mt-4 flex justify-end">
          <Button variant="outline" asChild><Link to={`/board?project=${project}`}>Mở Test Board <ArrowRight aria-hidden="true" className="h-4 w-4" /></Link></Button>
        </div>
      </Dialog>
    </section>
  );
}
function Field({ label, hint, className = "", children }) {
  return (
    <label className={`grid gap-1.5 text-sm font-medium text-slate-700 dark:text-slate-200 ${className}`}>
      <span>{label}{hint && <span className="mt-0.5 block text-xs font-normal leading-4 text-slate-500 dark:text-slate-400">{hint}</span>}</span>
      {children}
    </label>
  );
}

const planLines = (value) =>
  Array.isArray(value)
    ? value.filter(Boolean)
    : String(value || "")
        .split(/\r?\n/)
        .map((item) => item.trim())
        .filter(Boolean);
const planListText = (value) => planLines(value).join("\n");
const planRiskText = (value) =>
  Array.isArray(value)
    ? value
        .map(
          (item) =>
            `${item.risk || ""} | ${item.mitigation || ""} | ${item.owner || ""}`,
        )
        .join("\n")
    : String(value || "");
const planRisks = (value) =>
  planLines(value)
    .map((line) => {
      const [risk, mitigation, owner] = line
        .split("|")
        .map((item) => item.trim());
      return { risk, mitigation, owner };
    })
    .filter((item) => item.risk);

function PlanEmpty() {
  return <p className="text-xs italic text-slate-400">Chưa khai báo</p>;
}

function PlanList({ value, ordered = false }) {
  const rows = planLines(value);
  if (!rows.length) return <PlanEmpty />;
  const Tag = ordered ? "ol" : "ul";
  return <Tag className={`${ordered ? "list-decimal" : "list-disc"} space-y-1 pl-5 text-sm leading-5 text-slate-700 dark:text-slate-200`}>{rows.map((row, index) => <li key={index}>{row}</li>)}</Tag>;
}

function PlanTable({ rows = [], columns }) {
  const visibleRows = (Array.isArray(rows) ? rows : []).filter((row) => row && columns.some(({ key }) => Array.isArray(row[key]) ? row[key].length : row[key]));
  if (!visibleRows.length) return <PlanEmpty />;
  return <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-700"><table className="w-full min-w-[620px] table-fixed text-left text-xs"><thead className="bg-slate-100/80 text-slate-600 dark:bg-slate-800 dark:text-slate-300"><tr>{columns.map(({ key, label, width }) => <th key={key} className="px-3 py-2 font-semibold" style={width ? { width } : undefined}>{label}</th>)}</tr></thead><tbody>{visibleRows.map((row, index) => <tr key={index} className="border-t border-slate-200 align-top dark:border-slate-700">{columns.map(({ key }) => <td key={key} className="whitespace-pre-wrap break-words px-3 py-2 leading-5 text-slate-700 dark:text-slate-200">{Array.isArray(row[key]) ? row[key].join(", ") : row[key] || "—"}</td>)}</tr>)}</tbody></table></div>;
}

function PlanPanel({ number, title, subtitle, children, wide = false }) {
  return <section className={`min-w-0 rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-700 dark:bg-slate-950/25 ${wide ? "lg:col-span-2" : ""}`}><div className="mb-3 flex items-start gap-3"><span className="grid h-7 min-w-7 place-items-center rounded-lg bg-violet-100 px-1 text-[11px] font-bold text-violet-700 dark:bg-violet-950 dark:text-violet-300">{number}</span><div><h4 className="text-sm font-bold text-slate-900 dark:text-white">{title}</h4>{subtitle && <p className="mt-0.5 text-[11px] text-slate-500">{subtitle}</p>}</div></div>{children}</section>;
}

function PrintList({ value, empty = "Chưa khai báo" }) {
  const rows = planLines(value);
  return rows.length ? <ul className="list-disc space-y-1 pl-5 text-[11px] leading-5 text-slate-800">{rows.map((row, index) => <li key={index}>{row}</li>)}</ul> : <p className="text-[11px] italic text-slate-400">{empty}</p>;
}

function PrintTable({ rows = [], columns }) {
  const visibleRows = (Array.isArray(rows) ? rows : []).filter((row) => row && columns.some(({ key }) => Array.isArray(row[key]) ? row[key].length : row[key]));
  if (!visibleRows.length) return <p className="text-[11px] italic text-slate-400">Chưa khai báo</p>;
  return <div className="overflow-hidden border border-slate-400"><table className="w-full table-fixed border-collapse text-left text-[10px]"><thead className="bg-slate-100"><tr>{columns.map(({ key, label, width }) => <th key={key} className="border-r border-slate-400 px-2 py-1.5 font-bold last:border-r-0" style={width ? { width } : undefined}>{label}</th>)}</tr></thead><tbody>{visibleRows.map((row, index) => <tr key={index} className="border-t border-slate-300 align-top">{columns.map(({ key }) => <td key={key} className="whitespace-pre-wrap break-words border-r border-slate-300 px-2 py-1.5 leading-4 last:border-r-0">{Array.isArray(row[key]) ? row[key].join(", ") : row[key] || "—"}</td>)}</tr>)}</tbody></table></div>;
}

function PrintSection({ number, title, children }) {
  return <section className="break-inside-avoid"><h2 className="mb-2 border-b border-slate-400 pb-1 text-[12px] font-bold uppercase tracking-wide text-slate-900"><span className="mr-2 text-violet-700">{number}.</span>{title}</h2>{children}</section>;
}

function PrintPage({ page, total, documentId, children }) {
  return <section className="relative mx-auto min-h-[760px] w-full max-w-[794px] bg-white px-[7%] pb-14 pt-12 text-slate-900 shadow-[0_12px_40px_rgba(15,23,42,0.14)] ring-1 ring-slate-300 sm:min-h-[1000px] sm:px-14 sm:pb-16 sm:pt-14"><div className="absolute left-[7%] right-[7%] top-5 flex items-center justify-between border-b border-slate-200 pb-2 text-[9px] uppercase tracking-[0.14em] text-slate-400 sm:left-14 sm:right-14"><span>{documentId || "TEST PLAN"}</span><span>Quality Assurance</span></div><div className="space-y-6">{children}</div><div className="absolute bottom-5 left-[7%] right-[7%] flex items-center justify-between border-t border-slate-200 pt-2 text-[9px] text-slate-400 sm:left-14 sm:right-14"><span>Tài liệu Test Plan</span><span>Trang {page} / {total}</span></div></section>;
}

function TestPlanPrintPreview({ plan, risks, planTypeLabel }) {
  const control = plan.documentControl || {};
  const testItems = plan.testItemMatrix?.length ? plan.testItemMatrix : planLines(plan.testItems).map((module, index) => ({ itemId: `TI-${String(index + 1).padStart(2, "0")}`, module, description: "" }));
  const riskRows = plan.riskMatrix?.length ? plan.riskMatrix : risks.map((item) => ({ ...item, impact: "" }));
  const total = 5;
  return <div role="region" aria-label="Bản xem trước Test Plan A4" tabIndex={0}
    className="max-h-[min(76dvh,784px)] space-y-5 overflow-y-auto overscroll-y-contain bg-slate-200/70 p-3 [scrollbar-gutter:stable] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-violet-500 sm:max-h-[min(76dvh,1048px)] sm:p-6 dark:bg-slate-950/60 print:max-h-none print:overflow-visible">
    <PrintPage page={1} total={total} documentId={control.documentId || plan.planId}>
      <div className="flex min-h-[280px] flex-col items-center justify-center border-y-4 border-violet-700 py-12 text-center"><p className="text-[11px] font-bold uppercase tracking-[0.3em] text-violet-700">{planTypeLabel}</p><h1 className="mt-5 max-w-2xl text-2xl font-bold leading-tight sm:text-4xl">{plan.name || "TEST PLAN"}</h1><p className="mt-4 max-w-xl text-xs leading-5 text-slate-500">{plan.description || "Kế hoạch kiểm thử phần mềm"}</p><div className="mt-8 grid w-full max-w-xl grid-cols-2 gap-x-8 gap-y-3 text-left text-[10px] sm:grid-cols-3"><div><span className="block text-slate-400">Document ID</span><b>{control.documentId || plan.planId || "—"}</b></div><div><span className="block text-slate-400">Version</span><b>{control.version || "—"}</b></div><div><span className="block text-slate-400">Status</span><b>{control.documentStatus || plan.approvalStatus || "Draft"}</b></div><div><span className="block text-slate-400">Author</span><b>{control.author || "—"}</b></div><div><span className="block text-slate-400">Reviewer</span><b>{control.reviewer || "—"}</b></div><div><span className="block text-slate-400">Date</span><b>{control.documentDate ? String(control.documentDate).slice(0, 10) : "—"}</b></div></div></div>
      <PrintSection number="1" title="Document Control"><PrintTable rows={control.versionHistory} columns={[{ key: "version", label: "Version", width: "14%" }, { key: "date", label: "Date", width: "18%" }, { key: "author", label: "Author", width: "24%" }, { key: "description", label: "Description" }]} /></PrintSection>
      <PrintSection number="2" title="Introduction"><p className="text-[11px] leading-5">{plan.introduction?.purpose || "Chưa khai báo mục đích tài liệu."}</p>{plan.introduction?.background && <p className="mt-2 text-[11px] leading-5">{plan.introduction.background}</p>}<h3 className="mb-1 mt-3 text-[10px] font-bold uppercase">Objectives</h3><PrintList value={plan.objectives} /></PrintSection>
    </PrintPage>
    <PrintPage page={2} total={total} documentId={control.documentId || plan.planId}>
      <PrintSection number="3" title="System Under Test"><div className="grid gap-3 text-[11px] sm:grid-cols-2"><p><b>System name:</b> {plan.systemUnderTest?.name || "Chưa khai báo"}</p><p className="break-all"><b>Target URL:</b> {plan.systemUnderTest?.targetUrl || "Chưa khai báo"}</p></div><div className="mt-2"><PrintList value={plan.systemUnderTest?.primaryModules} /></div></PrintSection>
      <PrintSection number="4" title="Test Scope"><div className="grid gap-5 sm:grid-cols-2"><div><h3 className="mb-1 text-[10px] font-bold uppercase text-emerald-700">In scope</h3><PrintList value={plan.scope} /></div><div><h3 className="mb-1 text-[10px] font-bold uppercase text-rose-700">Out of scope</h3><PrintList value={plan.outOfScope} /></div></div></PrintSection>
      <PrintSection number="5" title="Test Items & Features"><PrintTable rows={testItems} columns={[{ key: "itemId", label: "ID", width: "16%" }, { key: "module", label: "Test Item / Module", width: "35%" }, { key: "description", label: "Description" }]} /></PrintSection>
      <PrintSection number="6" title="Test Strategy & Methodology"><PrintList value={[...planLines(plan.testStrategy), ...planLines(plan.methodologies)]} /></PrintSection>
      <PrintSection number="7" title="Test Levels & Test Types"><div className="grid gap-5 sm:grid-cols-2"><div><h3 className="mb-1 text-[10px] font-bold uppercase">Test levels</h3><PrintList value={plan.testLevels} /></div><div><h3 className="mb-1 text-[10px] font-bold uppercase">Test types</h3><PrintList value={plan.testTypes} /></div></div><div className="mt-3"><PrintTable rows={plan.testTypeMatrix} columns={[{ key: "testType", label: "Test Type", width: "35%" }, { key: "purpose", label: "Purpose" }]} /></div></PrintSection>
    </PrintPage>
    <PrintPage page={3} total={total} documentId={control.documentId || plan.planId}>
      <PrintSection number="8" title="Test Environment"><PrintList value={plan.environmentRequirements || plan.environment} /><div className="mt-3"><PrintTable rows={plan.environmentSpecifications} columns={[{ key: "category", label: "Category", width: "32%" }, { key: "specification", label: "Configuration / Specification" }]} /></div></PrintSection>
      <PrintSection number="9" title="Test Data"><PrintList value={plan.testDataRequirements} />{plan.testData && <p className="mt-2 text-[11px] leading-5">{plan.testData}</p>}</PrintSection>
      <PrintSection number="10" title="Test Execution Schedule & Milestones"><PrintTable rows={plan.milestones} columns={[{ key: "phase", label: "Phase", width: "20%" }, { key: "activity", label: "Milestone / Activity" }, { key: "timeframe", label: "Timeframe", width: "28%" }]} /></PrintSection>
      <PrintSection number="11" title="Entry & Exit Criteria"><div className="grid gap-5 sm:grid-cols-2"><div><h3 className="mb-1 text-[10px] font-bold uppercase">Entry criteria</h3><PrintList value={plan.entryCriteria} /></div><div><h3 className="mb-1 text-[10px] font-bold uppercase">Exit criteria</h3><PrintList value={plan.exitCriteria} /></div></div></PrintSection>
      <PrintSection number="12" title="Pass / Fail Criteria"><div className="space-y-2 text-[11px] leading-5"><p><b>PASS:</b> {plan.passFailCriteria?.testCasePass || "Chưa khai báo"}</p><p><b>FAIL:</b> {plan.passFailCriteria?.testCaseFail || "Chưa khai báo"}</p><p><b>Test cycle:</b> {plan.passFailCriteria?.testCycleCompletion || "Chưa khai báo"}</p></div></PrintSection>
    </PrintPage>
    <PrintPage page={4} total={total} documentId={control.documentId || plan.planId}>
      <PrintSection number="13" title="Defect Management & Severity / Priority"><p className="text-[11px] leading-5"><b>Workflow:</b> {planLines(plan.defectManagement?.workflow).join(" → ") || "Chưa khai báo"}</p><div className="mt-3 grid gap-4 sm:grid-cols-2"><PrintTable rows={plan.defectManagement?.severityDefinitions} columns={[{ key: "level", label: "Severity", width: "35%" }, { key: "definition", label: "Definition" }]} /><PrintTable rows={plan.defectManagement?.priorityDefinitions} columns={[{ key: "level", label: "Priority", width: "35%" }, { key: "definition", label: "Definition" }]} /></div></PrintSection>
      <PrintSection number="14" title="Roles & Responsibilities"><PrintTable rows={plan.rolesResponsibilities} columns={[{ key: "role", label: "Role", width: "32%" }, { key: "responsibilities", label: "Responsibilities" }]} /></PrintSection>
      <PrintSection number="15" title="Deliverables"><PrintList value={plan.deliverables} /></PrintSection>
      <PrintSection number="16" title="Risks, Assumptions & Dependencies"><PrintTable rows={riskRows} columns={[{ key: "risk", label: "Risk", width: "27%" }, { key: "impact", label: "Impact", width: "16%" }, { key: "mitigation", label: "Mitigation" }, { key: "owner", label: "Owner", width: "16%" }]} /><div className="mt-4 grid gap-5 sm:grid-cols-2"><div><h3 className="mb-1 text-[10px] font-bold uppercase">Assumptions</h3><PrintList value={plan.assumptions} /></div><div><h3 className="mb-1 text-[10px] font-bold uppercase">Dependencies</h3><PrintList value={plan.dependencies} /></div></div></PrintSection>
    </PrintPage>
    <PrintPage page={5} total={total} documentId={control.documentId || plan.planId}>
      <PrintSection number="17" title="Traceability Matrix"><PrintTable rows={plan.traceabilityMatrix} columns={[{ key: "feature", label: "Feature", width: "22%" }, { key: "basisReference", label: "Test Case ID / Basis", width: "21%" }, { key: "testType", label: "Test Type", width: "18%" }, { key: "coverageStatus", label: "Status", width: "16%" }, { key: "notes", label: "Bug ID / Notes" }]} /></PrintSection>
      <PrintSection number="18" title="Approval & Sign-off"><PrintTable rows={plan.signOff} columns={[{ key: "role", label: "Role", width: "24%" }, { key: "name", label: "Name" }, { key: "date", label: "Date", width: "20%" }, { key: "status", label: "Signature / Status", width: "22%" }]} /></PrintSection>
      <div className="mt-16 border-t border-slate-300 pt-8 text-center"><p className="text-sm font-bold uppercase tracking-[0.2em] text-slate-400">End of Test Plan</p><p className="mt-2 text-[10px] text-slate-400">Nội dung trên bản xem trước được lấy từ bản nháp hiện tại.</p></div>
    </PrintPage>
  </div>;
}

function TestPlanDocument({
  plan,
  onApprove,
  approving,
  isDraft = false,
  onEdit,
  onSupplement,
  project,
}) {
  const [exporting, setExporting] = useState("");
  const [documentGroup, setDocumentGroup] = useState("overview");
  const [previewMode, setPreviewMode] = useState("document");
  const exportDocument = async (format) => {
    setExporting(format);
    try {
      const response = isDraft
        ? await executionApi.exportPlanPreview(project, plan, format)
        : await executionApi.exportPlan(plan._id, format);
      const url = URL.createObjectURL(response.data);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `${(plan.name || "test-plan")
        .replace(/[<>:"/\\|?*]/g, "-")
        .split("")
        .filter((char) => char.charCodeAt(0) >= 32)
        .join("")
        .slice(0, 100)}.${format}`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast.success(`Đã tải Test Plan ${format.toUpperCase()}`);
    } catch (error) {
      toast.error(
        error.message || "Không thể xuất tài liệu. Vui lòng thử lại.",
      );
    } finally {
      setExporting("");
    }
  };
  const risks = Array.isArray(plan.risks)
    ? plan.risks.filter((item) => item?.risk || item?.mitigation || item?.owner)
    : planRisks(plan.risks);
  const approval = plan.approvalStatus || "Draft";
  const planTypeLabel =
    plan.planLevel === "Master"
      ? "Master Test Plan"
      : plan.planLevel === "CycleExecution"
        ? "Cycle Execution Plan"
        : "Feature Test Plan";
  const boardLink = project
    ? `/board?project=${project}${plan.cycle?._id || plan.cycle ? `&cycle=${plan.cycle?._id || plan.cycle}` : ""}`
    : "";
  const control = plan.documentControl || {};
  const groups = [
    ["overview", "1–5", "Tổng quan"], ["strategy", "6–7", "Chiến lược"],
    ["resources", "8–10", "Nguồn lực"], ["governance", "11–16", "Quản trị"],
    ["traceability", "17–18", "Truy vết & duyệt"],
  ];
  return (
    <article className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-700 dark:bg-slate-900">
      <header className="border-b-4 border-violet-600 bg-slate-50 px-5 py-4 dark:border-violet-400 dark:bg-slate-800/60">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.16em] text-violet-700 dark:text-violet-300">
              {planTypeLabel}
            </p>
            <h3 className="mt-1 text-lg font-bold text-slate-950 dark:text-white">
              {plan.name || "Chưa đặt tên Test Plan"}
            </h3>
            <p className="mt-1 text-sm leading-6 text-slate-600 dark:text-slate-300">
              {plan.description ||
                "Bản kế hoạch kiểm thử đang được hoàn thiện."}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2"><Badge tone={statusTone[approval] || "slate"}>{isDraft ? "Bản nháp để rà soát" : approval}</Badge><DocumentQualityBadge quality={plan.quality} /></div>
        </div>
        <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <dt className="text-slate-500">Document ID</dt>
            <dd className="mt-1 font-semibold">
              {control.documentId || plan.planId || "Sẽ tạo khi lưu"}
            </dd>
          </div>
          <div>
            <dt className="text-slate-500">Phiên bản</dt>
            <dd className="mt-1 font-semibold">{control.version || "Chưa xác định"}</dd>
          </div>
          <div>
            <dt className="text-slate-500">Hệ thống</dt>
            <dd className="mt-1 font-semibold">{plan.systemUnderTest?.name || "Chưa xác định"}</dd>
          </div>
          <div>
            <dt className="text-slate-500">Trạng thái phê duyệt</dt>
            <dd className="mt-1 font-semibold">{approval}</dd>
          </div>
        </dl>
      </header>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-5 py-3 dark:border-slate-700 dark:bg-slate-900"><div><p className="text-xs font-semibold">Chế độ xem trước</p><p className="mt-0.5 text-[11px] text-slate-500">Bản A4 và file xuất luôn lấy dữ liệu mới nhất đang hiển thị; dữ liệu theo nhóm dùng để rà soát nhanh.</p></div><div className="flex rounded-lg bg-slate-100 p-1 dark:bg-slate-800" role="tablist" aria-label="Chế độ xem Test Plan"><button type="button" role="tab" aria-selected={previewMode === "document"} onClick={() => setPreviewMode("document")} className={`rounded-md px-3 py-1.5 text-xs font-semibold transition ${previewMode === "document" ? "bg-white text-violet-700 shadow-sm dark:bg-slate-700 dark:text-violet-200" : "text-slate-500"}`}>Bản in A4</button><button type="button" role="tab" aria-selected={previewMode === "data"} onClick={() => setPreviewMode("data")} className={`rounded-md px-3 py-1.5 text-xs font-semibold transition ${previewMode === "data" ? "bg-white text-violet-700 shadow-sm dark:bg-slate-700 dark:text-violet-200" : "text-slate-500"}`}>Dữ liệu theo nhóm</button></div></div>
      {previewMode === "document" ? <TestPlanPrintPreview plan={plan} risks={risks} planTypeLabel={planTypeLabel} /> : <div className="p-5">
        <DocumentQualityNotice quality={plan.quality} action="duyệt Test Plan" />
        <div className="mt-4 flex gap-2 overflow-x-auto border-b border-slate-200 pb-3 dark:border-slate-700" role="tablist" aria-label="Nhóm nội dung Test Plan">{groups.map(([id, number, label]) => <button key={id} type="button" role="tab" aria-selected={documentGroup === id} onClick={() => setDocumentGroup(id)} className={`shrink-0 rounded-lg px-3 py-2 text-left text-xs transition ${documentGroup === id ? "bg-violet-600 font-semibold text-white shadow-sm" : "bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300"}`}><span className="mr-1.5 opacity-75">{number}</span>{label}</button>)}</div>
        <div className="mt-4 grid gap-3 lg:grid-cols-2">
          {documentGroup === "overview" && <>
            <PlanPanel number="1" title="Document Control" subtitle="Mã, phiên bản, tác giả và lịch sử thay đổi" wide><dl className="grid gap-2 text-xs sm:grid-cols-2 lg:grid-cols-4">{[["Tiêu đề", control.documentTitle || plan.name], ["Tác giả", control.author], ["Người rà soát", control.reviewer], ["Ngày", control.documentDate ? String(control.documentDate).slice(0, 10) : ""]].map(([label, value]) => <div key={label}><dt className="text-slate-500">{label}</dt><dd className="mt-0.5 font-semibold">{value || "Chưa khai báo"}</dd></div>)}</dl><div className="mt-3"><PlanTable rows={control.versionHistory} columns={[{ key: "version", label: "Phiên bản", width: "14%" }, { key: "date", label: "Ngày", width: "18%" }, { key: "author", label: "Tác giả", width: "22%" }, { key: "description", label: "Mô tả" }]} /></div></PlanPanel>
            <PlanPanel number="2" title="Introduction">{plan.introduction?.purpose ? <p className="text-sm leading-5 text-slate-700 dark:text-slate-200">{plan.introduction.purpose}</p> : <PlanEmpty />}{plan.introduction?.background && <p className="mt-2 text-sm leading-5 text-slate-600 dark:text-slate-300">{plan.introduction.background}</p>}<div className="mt-3"><p className="mb-1 text-[11px] font-semibold uppercase text-slate-500">Mục tiêu</p><PlanList value={plan.objectives} /></div></PlanPanel>
            <PlanPanel number="3" title="System Under Test"><dl className="space-y-2 text-sm"><div><dt className="text-xs text-slate-500">Tên hệ thống</dt><dd className="font-semibold">{plan.systemUnderTest?.name || "Chưa khai báo"}</dd></div><div><dt className="text-xs text-slate-500">Target URL</dt><dd className="break-all">{plan.systemUnderTest?.targetUrl || "Chưa khai báo"}</dd></div></dl><div className="mt-3"><PlanList value={plan.systemUnderTest?.primaryModules} /></div></PlanPanel>
            <PlanPanel number="4" title="Test Scope"><div className="grid gap-3 sm:grid-cols-2"><div><p className="mb-1 text-[11px] font-semibold uppercase text-emerald-700">Trong phạm vi</p><PlanList value={plan.scope} /></div><div><p className="mb-1 text-[11px] font-semibold uppercase text-rose-700">Ngoài phạm vi</p><PlanList value={plan.outOfScope} /></div></div></PlanPanel>
            <PlanPanel number="5" title="Test Items & Features" wide><PlanTable rows={plan.testItemMatrix?.length ? plan.testItemMatrix : planLines(plan.testItems).map((module, index) => ({ itemId: `TI-${String(index + 1).padStart(2, "0")}`, module, description: "" }))} columns={[{ key: "itemId", label: "ID", width: "15%" }, { key: "module", label: "Module", width: "32%" }, { key: "description", label: "Mô tả" }]} /></PlanPanel>
          </>}
          {documentGroup === "strategy" && <>
            <PlanPanel number="6" title="Test Strategy & Methodology"><PlanList value={[...planLines(plan.testStrategy), ...planLines(plan.methodologies)]} /></PlanPanel>
            <PlanPanel number="7" title="Test Levels & Test Types"><div className="grid gap-3 sm:grid-cols-2"><div><p className="mb-1 text-[11px] font-semibold uppercase text-slate-500">Test level</p><PlanList value={plan.testLevels} /></div><div><p className="mb-1 text-[11px] font-semibold uppercase text-slate-500">Test type</p><PlanList value={plan.testTypes} /></div></div><div className="mt-3"><PlanTable rows={plan.testTypeMatrix} columns={[{ key: "testType", label: "Loại", width: "35%" }, { key: "purpose", label: "Mục đích" }]} /></div><div className="mt-3"><p className="mb-1 text-[11px] font-semibold uppercase text-slate-500">Coverage</p><PlanList value={plan.coverageTargets} /></div></PlanPanel>
          </>}
          {documentGroup === "resources" && <>
            <PlanPanel number="8" title="Test Environment"><PlanList value={plan.environmentRequirements || plan.environment} /><div className="mt-3"><PlanTable rows={plan.environmentSpecifications} columns={[{ key: "category", label: "Hạng mục", width: "32%" }, { key: "specification", label: "Cấu hình / đặc tả" }]} /></div></PlanPanel>
            <PlanPanel number="9" title="Test Data"><PlanList value={plan.testDataRequirements} />{plan.testData && <p className="mt-3 rounded-lg bg-slate-100 p-3 text-xs leading-5 text-slate-600 dark:bg-slate-800 dark:text-slate-300">{plan.testData}</p>}</PlanPanel>
            <PlanPanel number="10" title="Execution Schedule & Milestones" wide><PlanTable rows={plan.milestones} columns={[{ key: "phase", label: "Giai đoạn", width: "20%" }, { key: "activity", label: "Hoạt động" }, { key: "timeframe", label: "Thời gian", width: "28%" }]} />{(plan.startDate || plan.endDate) && <p className="mt-3 text-xs text-slate-500">{plan.startDate ? `Bắt đầu: ${String(plan.startDate).slice(0, 10)}` : ""}{plan.startDate && plan.endDate ? " · " : ""}{plan.endDate ? `Kết thúc: ${String(plan.endDate).slice(0, 10)}` : ""}</p>}</PlanPanel>
          </>}
          {documentGroup === "governance" && <>
            <PlanPanel number="11" title="Entry & Exit Criteria"><div className="grid gap-3 sm:grid-cols-2"><div><p className="mb-1 text-[11px] font-semibold uppercase text-emerald-700">Entry</p><PlanList value={plan.entryCriteria} /></div><div><p className="mb-1 text-[11px] font-semibold uppercase text-rose-700">Exit</p><PlanList value={plan.exitCriteria} /></div></div></PlanPanel>
            <PlanPanel number="12" title="Pass / Fail Criteria"><dl className="space-y-2 text-xs">{[["PASS", plan.passFailCriteria?.testCasePass], ["FAIL", plan.passFailCriteria?.testCaseFail], ["Test cycle", plan.passFailCriteria?.testCycleCompletion]].map(([label, value]) => <div key={label} className="rounded-lg bg-white p-2 dark:bg-slate-900"><dt className="font-bold text-slate-500">{label}</dt><dd className="mt-1 leading-5">{value || "Chưa khai báo"}</dd></div>)}</dl></PlanPanel>
            <PlanPanel number="13" title="Defect Management"><div className="flex flex-wrap items-center gap-1.5">{planLines(plan.defectManagement?.workflow).length ? planLines(plan.defectManagement.workflow).map((step, index, all) => <span key={index} className="contents"><span className="rounded-full bg-slate-200 px-2.5 py-1 text-[11px] font-medium dark:bg-slate-700">{step}</span>{index < all.length - 1 && <span className="text-slate-400">→</span>}</span>) : <PlanEmpty />}</div><div className="mt-3 grid gap-3 sm:grid-cols-2"><PlanTable rows={plan.defectManagement?.severityDefinitions} columns={[{ key: "level", label: "Severity", width: "35%" }, { key: "definition", label: "Định nghĩa" }]} /><PlanTable rows={plan.defectManagement?.priorityDefinitions} columns={[{ key: "level", label: "Priority", width: "35%" }, { key: "definition", label: "Định nghĩa" }]} /></div></PlanPanel>
            <PlanPanel number="14" title="Roles & Responsibilities"><PlanTable rows={plan.rolesResponsibilities} columns={[{ key: "role", label: "Vai trò", width: "32%" }, { key: "responsibilities", label: "Trách nhiệm" }]} /></PlanPanel>
            <PlanPanel number="15" title="Deliverables"><PlanList value={plan.deliverables} /></PlanPanel>
            <PlanPanel number="16" title="Risks, Assumptions & Dependencies"><PlanTable rows={plan.riskMatrix?.length ? plan.riskMatrix : risks.map((item) => ({ ...item, impact: "" }))} columns={[{ key: "risk", label: "Rủi ro", width: "28%" }, { key: "impact", label: "Tác động", width: "18%" }, { key: "mitigation", label: "Giảm thiểu" }, { key: "owner", label: "Phụ trách", width: "18%" }]} /><div className="mt-3 grid gap-3 sm:grid-cols-2"><div><p className="mb-1 text-[11px] font-semibold uppercase text-slate-500">Giả định</p><PlanList value={plan.assumptions} /></div><div><p className="mb-1 text-[11px] font-semibold uppercase text-slate-500">Phụ thuộc</p><PlanList value={plan.dependencies} /></div></div></PlanPanel>
          </>}
          {documentGroup === "traceability" && <>
            <PlanPanel number="17" title="Traceability Matrix" wide><PlanTable rows={plan.traceabilityMatrix} columns={[{ key: "feature", label: "Feature", width: "22%" }, { key: "basisReference", label: "Test Basis", width: "20%" }, { key: "testType", label: "Test type", width: "18%" }, { key: "coverageStatus", label: "Coverage", width: "16%" }, { key: "notes", label: "Ghi chú" }]} /></PlanPanel>
            <PlanPanel number="18" title="Approval & Sign-off" wide><PlanTable rows={plan.signOff} columns={[{ key: "role", label: "Vai trò", width: "24%" }, { key: "name", label: "Họ tên" }, { key: "date", label: "Ngày", width: "20%" }, { key: "status", label: "Trạng thái", width: "20%" }]} /></PlanPanel>
          </>}
        </div>
      </div>}
      <footer className="flex flex-wrap justify-end gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3 dark:border-slate-700 dark:bg-slate-800/40">
        {boardLink && !isDraft && (
          <Button variant="outline" asChild>
            <Link to={boardLink}>Xem Test Board</Link>
          </Button>
        )}
        <Button
          variant="outline"
          disabled={Boolean(exporting)}
          onClick={() => exportDocument("docx")}
        >
          {exporting === "docx" ? "Đang xuất Word…" : "Tải Word (.docx)"}
        </Button>
        <Button
          variant="outline"
          disabled={Boolean(exporting)}
          onClick={() => exportDocument("pdf")}
        >
          {exporting === "pdf" ? "Đang xuất PDF…" : "Tải PDF"}
        </Button>
        {!isDraft && onSupplement && plan.quality?.canApprove === false && (
          <Button onClick={onSupplement}>
            Bổ sung thông tin
          </Button>
        )}
        {(isDraft || onEdit) && (
          <Button variant="outline" onClick={onEdit}>
            Chỉnh sửa
          </Button>
        )}
        {!isDraft && approval === "PendingApproval" && (
          <Button size="sm" disabled={approving || plan.quality?.canApprove === false} onClick={onApprove}>
            Duyệt Feature Test Plan
          </Button>
        )}
      </footer>
    </article>
  );
}

const parsePlanRows = (value, keys) => planLines(value).map((line) => {
  const cells = String(line).split("|").map((cell) => cell.trim());
  return Object.fromEntries(keys.map((key, index) => [key, cells[index] || ""]));
}).filter((row) => Object.values(row).some(Boolean));
const planRowsText = (rows, keys) => (rows || []).map((row) => keys.map((key) => {
  const cell = Array.isArray(row?.[key]) ? row[key].join(", ") : row?.[key] || "";
  return String(cell).replaceAll("|", "｜").replace(/\s+/g, " ").trim();
}).join(" | ")).join("\n");

const testPlanRequiredFields = [
  { key: "documentId", label: "Document ID", placeholder: "TP-PROJECT-001" },
  { key: "name", label: "Tên Test Plan" },
  { key: "version", label: "Phiên bản tài liệu", placeholder: "1.0" },
  { key: "purpose", label: "Mục đích tài liệu", multiline: true },
  { key: "background", label: "Bối cảnh hệ thống", multiline: true },
  { key: "systemName", label: "Hệ thống dưới kiểm thử" },
  { key: "scope", label: "Phạm vi", multiline: true },
  { key: "objectives", label: "Mục tiêu kiểm thử", multiline: true, placeholder: "Mỗi dòng một mục tiêu" },
  { key: "testItemMatrix", label: "Test item", multiline: true, placeholder: "ID | module | mô tả" },
  { key: "strategy", label: "Chiến lược kiểm thử", multiline: true },
  { key: "testLevels", label: "Test level", multiline: true, placeholder: "Mỗi dòng một mức" },
  { key: "testTypes", label: "Test type", multiline: true, placeholder: "Mỗi dòng một loại" },
  { key: "coverageTargets", label: "Mục tiêu coverage", multiline: true },
  { key: "environmentRequirements", label: "Yêu cầu môi trường", multiline: true },
  { key: "testDataRequirements", label: "Yêu cầu dữ liệu kiểm thử", multiline: true },
  { key: "entryCriteria", label: "Entry criteria", multiline: true },
  { key: "exitCriteria", label: "Exit criteria", multiline: true },
  { key: "testCasePass", label: "Điều kiện Test Case Pass", multiline: true },
  { key: "testCaseFail", label: "Điều kiện Test Case Fail", multiline: true },
  { key: "testCycleCompletion", label: "Điều kiện hoàn tất Test Cycle", multiline: true },
  { key: "defectWorkflow", label: "Quy trình quản lý defect", multiline: true },
  { key: "rolesResponsibilities", label: "Vai trò và trách nhiệm", multiline: true, placeholder: "Vai trò | trách nhiệm" },
  { key: "deliverables", label: "Deliverables", multiline: true },
  { key: "riskMatrix", label: "Rủi ro và phương án xử lý", multiline: true, placeholder: "Rủi ro | tác động | giảm thiểu | phụ trách" },
  { key: "traceabilityMatrix", label: "Ma trận truy vết", multiline: true, placeholder: "Feature | Test Basis | test type | coverage | ghi chú" },
];

const testPlanInputGuide = {
  environmentRequirements: { label: "Môi trường chạy kiểm thử", why: "Cho đội QA biết cần chạy trên bản nào.", how: "Ghi tên môi trường hoặc URL đã được cấp. Thêm trình duyệt hay tích hợp cần dùng nếu đã thống nhất.", example: "Ví dụ: Staging, Chrome, cổng thanh toán Sandbox." },
  testCycleCompletion: { label: "Khi nào được kết thúc đợt test?", why: "Đặt tiêu chí để cả nhóm biết khi nào có thể chốt kết quả.", how: "Ghi các điều kiện đội đã thống nhất về ca kiểm thử bắt buộc, lỗi còn mở và người duyệt kết quả.", example: "Ví dụ: Đã chạy tất cả ca bắt buộc, không còn lỗi chặn và QA Lead đã duyệt báo cáo." },
  rolesResponsibilities: { label: "Ai làm việc gì?", why: "Phân công rõ ai chuẩn bị, ai thực hiện và ai duyệt.", how: "Mỗi dòng nhập một vai trò và công việc của vai trò đó. Có thể dùng tên vai trò khi chưa phân công cá nhân.", example: "Ví dụ: QA — chuẩn bị dữ liệu và chạy test. Dev — sửa lỗi. QA Lead — duyệt báo cáo." },
  testDataRequirements: { why: "Giúp QA chuẩn bị dữ liệu trước khi chạy.", how: "Ghi các loại tài khoản hoặc trạng thái dữ liệu cần tạo, cùng giới hạn sử dụng dữ liệu.", example: "Ví dụ: Một tài khoản khách và một đơn hàng đã thanh toán." },
  riskMatrix: { how: "Mỗi dòng ghi một rủi ro cùng tác động và cách xử lý.", example: "Môi trường gián đoạn | Trễ kiểm thử | Xác nhận lại lịch chạy | QA" },
};

const testPlanIssuePending = (entry) => entry.decision === "waiting" || entry.decision === "" || !entry.resolution?.trim();
const testPlanRoles = (value) => parsePlanRows(value, ["role", "responsibilities"]);
const hasCompletePlanRoles = (value) => {
  const rows = testPlanRoles(value);
  return rows.length > 0 && rows.every(({ role, responsibilities }) => role && responsibilities);
};
const mergeImportedPlanRoles = (current, imported) => {
  if (hasCompletePlanRoles(current) || !hasCompletePlanRoles(imported)) return current || imported;
  const byRole = new Map(testPlanRoles(imported).map((row) => [row.role.toLowerCase(), row]));
  for (const row of testPlanRoles(current)) {
    if (row.role && row.responsibilities) byRole.set(row.role.toLowerCase(), row);
  }
  return planRowsText([...byRole.values()], ["role", "responsibilities"]);
};

function TestPlanRoleInputs({ value, onChange }) {
  const [rows, setRows] = useState(() => {
    const saved = testPlanRoles(value);
    return saved.length ? saved : [{ role: "", responsibilities: "" }];
  });
  const writtenValue = useRef(value);
  useEffect(() => {
    if (writtenValue.current === value) return;
    writtenValue.current = value;
    const saved = testPlanRoles(value);
    setRows(saved.length ? saved : [{ role: "", responsibilities: "" }]);
  }, [value]);
  const replaceRows = (next) => {
    const text = planRowsText(next.filter(({ role, responsibilities }) => role.trim() || responsibilities.trim()), ["role", "responsibilities"]);
    setRows(next);
    writtenValue.current = text;
    onChange(text);
  };
  return (
    <div className="space-y-2">
      {rows.map((row, index) => (
        <div key={index} className="grid gap-2 rounded-lg bg-slate-50 p-2 dark:bg-slate-800/70 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_auto]">
          {[[ "role", "Vai trò", "QA Lead" ], [ "responsibilities", "Trách nhiệm", "Duyệt báo cáo kiểm thử" ]].map(([key, label, placeholder]) => (
            <Field key={key} label={label}>
              <Input value={row[key]} placeholder={placeholder} onChange={(event) => replaceRows(rows.map((item, position) => position === index ? { ...item, [key]: event.target.value } : item))} />
            </Field>
          ))}
          <Button type="button" variant="ghost" className="self-end justify-self-start sm:justify-self-auto" disabled={rows.length < 2} aria-label={`Xóa vai trò dòng ${index + 1}`} onClick={() => replaceRows(rows.filter((_, position) => position !== index))}>Xóa</Button>
        </div>
      ))}
      <Button type="button" variant="outline" size="sm" onClick={() => setRows([...rows, { role: "", responsibilities: "" }])}>Thêm vai trò</Button>
    </div>
  );
}

function TestPlanMissingFields({ missing, form, update, onUpload, onEdit, importing, feedback }) {
  const [fields, setFields] = useState(missing);
  useEffect(() => {
    setFields((current) => {
      const additional = missing.filter((field) => !current.some(({ key }) => key === field.key));
      return additional.length ? [...current, ...additional] : current;
    });
  }, [missing]);
  if (!fields.length) return feedback || null;
  return (
    <section aria-labelledby="plan-required-heading" className="mt-5 overflow-hidden rounded-xl border border-indigo-200 bg-indigo-50/50 dark:border-indigo-900 dark:bg-indigo-950/20">
      <header className="flex flex-wrap items-start justify-between gap-3 border-b border-indigo-200 p-4 dark:border-indigo-900">
        <div>
          <h3 id="plan-required-heading" className="font-bold text-indigo-950 dark:text-indigo-100">Thông tin cần bổ sung</h3>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">Điền thông tin đã thống nhất cho đợt này. Nếu chưa biết, lưu bản nháp để hỏi lại trước khi gửi duyệt.</p>
        </div>
        <Badge tone={missing.length ? "amber" : "green"}>{missing.length ? `Còn ${missing.length} trường bắt buộc` : "Đã điền đủ"}</Badge>
      </header>
      <div className="grid items-stretch gap-3 p-4 lg:grid-cols-2">
        {fields.map((field) => {
          const guide = testPlanInputGuide[field.key];
          const pending = missing.some(({ key }) => key === field.key);
          const label = guide?.label || field.label;
          return (
            <article key={field.key} className={`flex min-w-0 flex-col gap-3 document-form rounded-xl border border-amber-200 bg-amber-50/65 p-4 dark:border-slate-700 dark:bg-slate-900 ${field.key === "rolesResponsibilities" || fields.length === 1 ? "lg:col-span-2" : ""}`}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <h4 className="text-sm font-bold">{label}</h4>
                <Badge tone={pending ? "amber" : "green"}>{pending ? "Bắt buộc" : "Đã điền"}</Badge>
              </div>
              {guide && <div className="space-y-1 text-sm text-slate-600 dark:text-slate-300">
                {guide.why && <p>{guide.why}</p>}
                <p><strong>Cách điền.</strong> {guide.how}</p>
                <p className="text-xs text-slate-500 dark:text-slate-400">{guide.example}</p>
              </div>}
              <div className="mt-auto">
                {field.key === "rolesResponsibilities" ? <TestPlanRoleInputs value={form[field.key]} onChange={(value) => update(field.key, value)} /> :
                  field.multiline ? <Textarea aria-label={label} rows={3} className="min-h-24" value={form[field.key] || ""} onChange={(event) => update(field.key, event.target.value)} placeholder={field.placeholder} /> :
                    <Input aria-label={label} type={field.type || "text"} value={form[field.key] || ""} onChange={(event) => update(field.key, event.target.value)} placeholder={field.placeholder} />}
              </div>
            </article>
          );
        })}
      </div>
      <footer className="space-y-3 border-t border-indigo-200 p-4 dark:border-indigo-900">
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" size="sm" disabled={importing} onClick={onUpload}><FileUp className="h-4 w-4" />{importing ? "Đang đọc tài liệu…" : "Tải file bổ sung"}</Button>
          <Button type="button" variant="outline" size="sm" onClick={onEdit}>Mở trình soạn đầy đủ</Button>
        </div>
        {feedback}
      </footer>
    </section>
  );
}

function TestBasisPreviewPanel({ source, item, excerpt, fullByDefault }) {
  const [full, setFull] = useState(fullByDefault || !excerpt);
  const highlightedRow = useRef(null);

  useEffect(() => {
    if (full) highlightedRow.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [full]);

  const sections = full ? getTestBasisSections(item) : [{
    title: excerpt.title,
    rows: [...excerpt.neighbors, excerpt].sort((left, right) => left.index - right.index),
  }];
  const quoteStart = excerpt?.value.indexOf(excerpt.quote) ?? 0;
  return (
    <article className="min-w-0 overflow-hidden rounded-xl border border-indigo-200 bg-white dark:border-indigo-900 dark:bg-slate-900">
      <header className="flex flex-wrap items-start justify-between gap-3 border-b border-indigo-100 bg-indigo-50 p-4 dark:border-indigo-900 dark:bg-indigo-950/30">
        <div className="min-w-0">
          {source.code && <p className="text-xs font-semibold text-indigo-800 dark:text-indigo-200">{source.code}</p>}
          <h4 className="mt-1 break-words text-sm font-bold">{source.title}</h4>
        </div>
        {item && excerpt && <Button type="button" variant="outline" size="sm" aria-pressed={full} onClick={() => setFull(!full)}>
          {full ? "Chỉ xem đoạn đối chiếu" : "Xem nội dung tài liệu"}
        </Button>}
      </header>
      {sections.length ? (
        <div className="max-h-[55dvh] space-y-4 overflow-y-auto overscroll-contain p-4 text-sm" tabIndex={0} aria-label={`Nội dung ${source.code || source.title}`}>
          {sections.map(({ title, rows }) => (
            <section key={title} className="space-y-2">
              <h5 className="font-semibold text-slate-700 dark:text-slate-200">{title}</h5>
              {rows.map((row) => {
                const highlighted = row.field === excerpt?.field && row.index === excerpt.index;
                return (
                  <div key={row.index} ref={highlighted ? highlightedRow : undefined} className={highlighted ? "rounded-lg border border-amber-200 bg-amber-50 p-3 dark:border-amber-900 dark:bg-amber-950/25" : "rounded-lg bg-slate-50 px-3 py-2 dark:bg-slate-800/50"}>
                    {row.label !== title && <p className="text-xs font-semibold text-slate-600 dark:text-slate-300">{row.label}{highlighted && !excerpt.verified && " · Đoạn gợi ý"}</p>}
                    <p className="break-words leading-relaxed">
                      {highlighted ? <>
                        {row.value.slice(0, quoteStart)}
                        <mark className="rounded bg-yellow-200 px-0.5 text-slate-950 dark:bg-yellow-800 dark:text-yellow-50">{excerpt.quote}</mark>
                        {row.value.slice(quoteStart + excerpt.quote.length)}
                      </> : row.value}
                    </p>
                  </div>
                );
              })}
            </section>
          ))}
        </div>
      ) : <p className="p-4 text-sm text-slate-600 dark:text-slate-300">Nội dung nguồn này chưa có trong phạm vi Test Plan đang mở.</p>}
    </article>
  );
}

function TestBasisComparison({ comparison, onClose }) {
  const parallel = (comparison?.sources.length || 0) > 1;
  return (
    <Dialog open={Boolean(comparison)} onOpenChange={(open) => { if (!open) onClose(); }} title={parallel ? "So sánh song song" : "Xem tài liệu nguồn"} description={comparison?.description || "Đối chiếu ngay trong Test Plan."} className={parallel ? "max-w-6xl p-4 sm:p-6" : "max-w-4xl p-4 sm:p-6"}>
      {comparison && (
        <div className={parallel ? "grid items-start gap-4 md:grid-cols-2" : ""}>
          {comparison.sources.map(({ source, item, excerpt }) => (
            <TestBasisPreviewPanel key={source.key} source={source} item={item} excerpt={excerpt} fullByDefault={!parallel} />
          ))}
        </div>
      )}
    </Dialog>
  );
}

function TestBasisConflictDecision({ entry, sources, onDecision }) {
  const [pickSource, setPickSource] = useState(false);
  const hasSources = sources.length >= 2;
  const decision = entry.decision ?? (entry.resolution?.trim() ? "agreed" : "");
  const sourceLabel = (source) => source.code || source.title;
  const selected = sources.find(({ source }) => source.key === entry.selectedSourceKey)?.source;
  const applyDecision = (next, source) => {
    setPickSource(false);
    if (next === decision && (next === "waiting" || !testPlanIssuePending(entry)) && (!source || source.key === entry.selectedSourceKey)) return;
    const references = sources.map(({ source: document }) => sourceLabel(document)).join(", ");
    const resolution = next === "consistent"
      ? `Đã đối chiếu ${references}. Kiểm thử theo cả hai nguồn cho các hành vi liên quan.`
      : next === "agreed" ? `Dùng quy tắc trong ${sourceLabel(source)} cho điểm đang đối chiếu.` : "";
    onDecision({
      decision: next, resolution, selectedSourceKey: source?.key || "",
      ...(decision === "waiting" && entry.reviewNote === undefined && entry.resolution ? { reviewNote: entry.resolution } : {}),
    });
  };
  const buttons = [
    ["consistent", "Kiểm thử cả hai", "Hai đoạn giống nhau hoặc mô tả hai bước khác nhau.", () => applyDecision("consistent")],
    ["agreed", "Dùng một tài liệu", "Đội đã chốt tài liệu nào đúng cho điểm này.", () => setPickSource(!pickSource)],
    ["waiting", "Hỏi thêm", "Chưa biết quy tắc nào đúng. Có thể lưu nháp.", () => applyDecision("waiting")],
  ];
  return (
    <div className="mt-auto space-y-3 border-t border-slate-200 pt-3 dark:border-slate-700">
      <fieldset className="min-w-0">
        <legend className="mb-2 text-sm font-bold">Bạn muốn kiểm thử theo cách nào?</legend>
        <div className="grid gap-2 sm:grid-cols-3">
          {buttons.map(([key, label, explanation, action]) => {
            const active = key === decision || (key === "agreed" && pickSource);
            return (
              <button key={key} type="button" aria-pressed={active} disabled={!hasSources && key !== "waiting"} onClick={action}
                className={`rounded-lg border p-2.5 text-left transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500 disabled:opacity-50 ${active ? "border-indigo-400 bg-indigo-50 text-indigo-950 dark:border-indigo-700 dark:bg-indigo-950/40 dark:text-indigo-100" : "border-slate-200 bg-white text-slate-800 hover:border-indigo-300 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"}`}>
                <span className="block text-sm font-semibold">{label}</span>
                <span className="mt-1 block text-xs leading-4 text-slate-600 dark:text-slate-300">{explanation}</span>
              </button>
            );
          })}
        </div>
      </fieldset>
      {pickSource && (
        <div className="rounded-lg border border-indigo-200 bg-indigo-50/70 p-3 dark:border-indigo-900 dark:bg-indigo-950/25">
          <p className="mb-2 text-xs font-semibold">Chọn tài liệu có quy tắc đã được chốt cho điểm này</p>
          <div className="flex flex-wrap gap-2">
            {sources.map(({ source }) => <Button key={source.key} type="button" variant="outline" size="sm" onClick={() => applyDecision("agreed", source)}>Dùng {sourceLabel(source)}</Button>)}
          </div>
        </div>
      )}
      {decision === "waiting" ? (
        <Field label="Cần hỏi gì? (tùy chọn)">
          <Textarea rows={2} value={entry.reviewNote ?? entry.resolution ?? ""} onChange={(event) => onDecision({ reviewNote: event.target.value })} placeholder="Ghi câu hỏi để hỏi lại người phụ trách" />
        </Field>
      ) : !testPlanIssuePending(entry) && (
        <div className="space-y-2 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-950 dark:bg-emerald-950/25 dark:text-emerald-100">
          <p aria-live="polite">{selected ? `Đã chọn ${sourceLabel(selected)} cho điểm này.` : entry.resolution}</p>
          <details>
            <summary className="cursor-pointer text-xs font-semibold">Ghi chú thêm (tùy chọn)</summary>
            <div className="mt-2"><Textarea aria-label="Ghi chú đối chiếu" rows={2} value={entry.reviewNote || ""} onChange={(event) => onDecision({ reviewNote: event.target.value })} /></div>
          </details>
        </div>
      )}
    </div>
  );
}

function TestPlanGenerationReport({ report, missing, scopeChanged, onDecision, reportRef, sourceDocuments }) {
  const [comparison, setComparison] = useState(null);
  const comparisonTrigger = useRef(null);
  const traced = report.sources.filter((source) => source.itemId).length;
  const openIssues = [...report.gaps, ...report.conflicts].filter(testPlanIssuePending).length;
  const labels = new Map(testPlanRequiredFields.map(({ key, label }) => [key, label]));
  const byKey = new Map(report.sources.map((source) => [source.key, source]));
  return (
    <section ref={reportRef} tabIndex={-1} aria-labelledby="test-plan-generation-heading" className="mt-4 scroll-mt-28 space-y-3 rounded-xl border border-indigo-200 bg-indigo-50/70 p-4 text-sm dark:border-indigo-900 dark:bg-indigo-950/25">
      <h3 id="test-plan-generation-heading" className="text-base font-semibold text-indigo-950 dark:text-indigo-100">Kết quả xử lý Test Basis</h3>
      <div className="grid gap-2 sm:grid-cols-3">
        <div className="rounded-lg bg-white/90 p-3 dark:bg-slate-900"><b className="text-lg">{report.sources.length}</b><p>Nguồn đã kiểm tra</p></div>
        <div className="rounded-lg bg-emerald-50 p-3 text-emerald-950 dark:bg-emerald-950/40 dark:text-emerald-100"><b className="text-lg">{traced}/{report.sources.length}</b><p>Nguồn đã gắn với mục kiểm thử</p></div>
        <div className="rounded-lg bg-amber-50 p-3 text-amber-950 dark:bg-amber-950/40 dark:text-amber-100"><b className="text-lg">{missing.length + openIssues}</b><p>Việc còn chờ bạn</p><p className="mt-1 text-xs">{openIssues} mục đối chiếu · {missing.length} trường cần điền</p></div>
      </div>
      {scopeChanged && <p className="font-semibold text-amber-900 dark:text-amber-200">Phạm vi đã đổi. Tạo lại bản nháp từ Test Basis để cập nhật ma trận truy vết.</p>}
      {report.aiUnavailable && <p>AI chưa tổng hợp được. Bản nháp sử dụng dữ liệu trích từ tài liệu nguồn.</p>}
      <details>
        <summary className="cursor-pointer font-semibold">Nguồn dữ liệu của bản nháp</summary>
        <dl className="mt-2 space-y-1 text-xs">
          {[["project", "Hệ thống và dữ liệu đã khai báo"], ["sources", "Từ tài liệu đã chọn"], ["proposed", "Đề xuất để QA rà soát"]].map(([key, label]) => (
            <div key={key}><dt className="inline font-semibold">{label}</dt><dd className="ml-2 inline">{report.fieldOrigins[key].map((field) => labels.get(field)).filter(Boolean).join(", ") || "—"}</dd></div>
          ))}
        </dl>
      </details>
      {(report.gaps.length > 0 || report.conflicts.length > 0) && (
        <details open className="rounded-xl border border-amber-200 bg-amber-50/75 p-4 dark:border-amber-900 dark:bg-amber-950/25">
          <summary className="cursor-pointer font-bold text-amber-950 dark:text-amber-100">Đối chiếu tài liệu nguồn · {openIssues} mục đang chờ</summary>
          <p className="mt-2 text-slate-700 dark:text-slate-300">Đọc các đoạn tô vàng rồi chọn cách kiểm thử. Nếu chưa rõ quy tắc, chọn <strong>Hỏi thêm</strong> và lưu bản nháp.</p>
          <div className="mt-3 grid items-stretch gap-3 xl:grid-cols-2">
            {["gaps", "conflicts"].map((kind) => report[kind].map((entry, index) => {
              const isGap = kind === "gaps";
              const pending = testPlanIssuePending(entry);
              const decision = entry.decision ?? (entry.resolution?.trim() ? "agreed" : "");
              const sources = (isGap ? [entry.key] : entry.sourceKeys || []).map((key) => byKey.get(key)).filter((source) => source?.id && source?.title).map((source) => {
                const evidence = entry.evidence?.find(({ sourceKey }) => sourceKey === source.key);
                const item = sourceDocuments.get(source.key);
                return { source, item, excerpt: getTestBasisExcerpt(item, entry.description, evidence) };
              });
              return (
                <article key={`${kind}-${index}`} className="flex min-w-0 flex-col gap-3 rounded-xl border border-amber-200 bg-white p-4 dark:border-amber-900 dark:bg-slate-900 xl:[&:last-child:nth-child(odd)]:col-span-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="font-bold">{isGap ? `Nguồn chưa đủ thông tin · ${entry.label}` : "Nghi có điểm chưa thống nhất"}</h4>
                    <Badge tone={pending ? "amber" : "green"}>{pending ? "Cần kiểm tra" : "Đã ghi quyết định"}</Badge>
                  </div>
                  <p className="leading-relaxed text-slate-700 dark:text-slate-300">{isGap ? entry.reason : entry.description}</p>
                  {sources.length > 1 && <Button type="button" variant="outline" size="sm" aria-haspopup="dialog" className="self-start" onClick={(event) => {
                    comparisonTrigger.current = event.currentTarget;
                    setComparison({ description: entry.description, sources });
                  }}><Columns2 aria-hidden="true" className="h-4 w-4" />So sánh song song</Button>}
                  {sources.length > 0 && <ul className="space-y-2" aria-label="Đoạn tài liệu cần đối chiếu">
                    {sources.map((preview) => {
                      const { source, excerpt } = preview;
                      return (
                        <li key={source.key} className="rounded-lg border border-amber-200 bg-amber-50/60 p-3 dark:border-amber-900 dark:bg-amber-950/20">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className="min-w-0 text-xs font-semibold">{source.code || source.title}</p>
                            <button type="button" aria-haspopup="dialog" aria-label={`Xem tại đây · ${source.code || source.title}`} onClick={(event) => {
                              comparisonTrigger.current = event.currentTarget;
                              setComparison({ description: isGap ? entry.reason : entry.description, sources: [preview] });
                            }} className="inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-800 underline-offset-2 hover:underline dark:text-indigo-200">
                              <FileCheck2 aria-hidden="true" className="h-4 w-4 shrink-0" /> Xem tại đây
                            </button>
                          </div>
                          {excerpt ? <>
                            <p className="mt-1 text-xs font-medium text-amber-900 dark:text-amber-200">{excerpt.label}{!excerpt.verified && " · Đoạn gợi ý để đối chiếu"}</p>
                            <p className="mt-1 break-words text-sm leading-relaxed"><mark className="rounded bg-yellow-200 px-0.5 text-slate-950 dark:bg-yellow-800 dark:text-yellow-50">{excerpt.quote}</mark></p>
                          </> : <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">Chưa định vị được đoạn cụ thể trong nguồn.</p>}
                        </li>
                      );
                    })}
                  </ul>}
                  {isGap ? <div className="mt-auto space-y-3">
                    <Field label="Kết quả đối chiếu" hint={isGap ? "Chốt cách xử lý nguồn này trong Test Plan hoặc để lại để bổ sung." : "Chọn mục phản ánh kết quả sau khi đọc các tài liệu."}>
                      <Select value={decision} onChange={(event) => {
                        const next = event.target.value;
                        onDecision(kind, index, { decision: next, ...((decision === "waiting") !== (next === "waiting") ? { resolution: "" } : {}) });
                      }}>
                        <option value="">Chọn kết quả</option>
                        {!isGap && <option value="consistent">Các tài liệu thống nhất</option>}
                        <option value="agreed">{isGap ? "Đã chốt cách xử lý nguồn này" : "Đã thống nhất quy tắc sẽ kiểm thử"}</option>
                        <option value="waiting">Chờ người phụ trách</option>
                      </Select>
                    </Field>
                    {(decision || entry.resolution) && <Field label={decision === "waiting" ? "Cần hỏi ai hoặc hỏi điều gì?" : "Ghi căn cứ đã xác nhận"} hint={decision === "waiting" ? "Mục này vẫn ở trạng thái chờ khi lưu bản nháp." : "Ghi quy tắc sẽ kiểm thử và mã tài liệu hoặc người đã xác nhận."}>
                      <Textarea rows={2} className="min-h-20" value={entry.resolution || ""} onChange={(event) => onDecision(kind, index, { resolution: event.target.value })} placeholder={decision === "waiting" ? "Ví dụ: Hỏi PO trạng thái đơn nào được tính vào báo cáo." : "Ví dụ: Hai tài liệu đều yêu cầu chỉ tính đơn đã hoàn tất."} />
                    </Field>}
                  </div> : <TestBasisConflictDecision entry={entry} sources={sources} onDecision={(change) => onDecision(kind, index, change)} />}
                </article>
              );
            }))}
          </div>
        </details>
      )}
      <TestBasisComparison comparison={comparison} onClose={() => {
        setComparison(null);
        requestAnimationFrame(() => comparisonTrigger.current?.focus());
      }} />
    </section>
  );
}

const TestPlanEditorContext = createContext(null);

function TestPlanEditorField({ label, name, type, rows, placeholder }) {
  const { form, update } = useContext(TestPlanEditorContext);
  const required = label.endsWith(" *");
  const props = {
    value: form[name] || "",
    onChange: (event) => update(name, event.target.value),
    placeholder,
    "aria-required": required || undefined,
    className: "border-indigo-200 bg-indigo-50/40 focus:bg-white dark:border-indigo-900 dark:bg-slate-950/60 dark:focus:bg-slate-950",
  };
  return (
    <Field label={required ? <>{label.slice(0, -2)} <span aria-hidden="true" className="font-bold text-amber-700 dark:text-amber-400">*</span></> : label}>
      {type ? <Input type={type} {...props} /> : <Textarea rows={rows || 3} {...props} />}
    </Field>
  );
}

function TestPlanEditorInput(props) {
  return <TestPlanEditorField {...props} type={props.type || "text"} />;
}

function FullTestPlanEditor({ form, update, onPreview, onSaveDraft, onUpload, saving, supplementing, feedback }) {
  const sections = [
    ["control", "1", "Kiểm soát tài liệu"], ["overview", "2–5", "Tổng quan & phạm vi"],
    ["strategy", "6–7", "Chiến lược kiểm thử"], ["resources", "8–10", "Môi trường, dữ liệu & lịch"],
    ["governance", "11–16", "Tiêu chí & quản trị"], ["traceability", "17–18", "Truy vết & phê duyệt"],
  ];
  const [active, setActive] = useState("control");
  const [, sectionNumber, sectionName] = sections.find(([id]) => id === active);
  return <TestPlanEditorContext.Provider value={{ form, update }}>
    <div className="mt-5 overflow-hidden rounded-2xl border border-indigo-200 bg-slate-100 dark:border-indigo-900 dark:bg-slate-950">
      <div className="border-b border-indigo-200 bg-indigo-100 px-4 py-4 dark:border-indigo-900 dark:bg-indigo-950/55 sm:px-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div><p className="font-bold text-indigo-950 dark:text-indigo-100">Bổ sung từ tài liệu</p><p className="mt-1 text-xs text-indigo-900/80 dark:text-indigo-200">Tải Word, PDF hoặc Excel để điền phần còn thiếu trước khi lưu bản nháp.</p></div>
          <Button type="button" disabled={supplementing || saving} onClick={onUpload}>
            <FileUp aria-hidden="true" className="h-4 w-4" />{supplementing ? "Đang đọc file…" : "Tải file bổ sung"}
          </Button>
        </div>
        {feedback && <div className="mt-3">{feedback}</div>}
      </div>
      <div className="grid lg:grid-cols-[220px_minmax(0,1fr)]">
        <nav aria-label="Các phần của Test Plan" className="grid content-start gap-1.5 border-b border-indigo-100 bg-indigo-50 p-3 dark:border-indigo-900 dark:bg-indigo-950/30 sm:grid-cols-2 lg:grid-cols-1 lg:border-b-0 lg:border-r">
          {sections.map(([id, number, label]) => (
            <button key={id} type="button" aria-current={active === id ? "true" : undefined} onClick={() => setActive(id)} className={`flex min-w-0 items-center gap-2 rounded-lg border px-2.5 py-2.5 text-left text-sm transition ${active === id ? "border-indigo-700 bg-indigo-700 font-semibold text-white shadow-sm dark:border-indigo-600 dark:bg-indigo-600" : "border-transparent text-indigo-950 hover:bg-indigo-100 dark:text-indigo-100 dark:hover:bg-indigo-900/50"}`}>
              <span className={`grid h-7 w-9 shrink-0 place-items-center rounded-md text-[11px] font-bold tabular-nums ${active === id ? "bg-white/20" : "bg-indigo-100 text-indigo-800 dark:bg-indigo-900 dark:text-indigo-100"}`}>{number}</span>
              <span>{label}</span>
            </button>
          ))}
        </nav>
        <div className="min-w-0 p-3 sm:p-5">
          <div className="overflow-hidden rounded-xl border border-indigo-100 bg-indigo-50/70 dark:border-indigo-900 dark:bg-slate-900">
            <div className="border-b border-indigo-100 bg-indigo-50 px-4 py-3 dark:border-indigo-900 dark:bg-indigo-950/40">
              <h3 className="flex flex-wrap items-center gap-2 text-base font-bold text-indigo-950 dark:text-indigo-100">
                <span className="rounded-md bg-indigo-200 px-2 py-0.5 text-xs text-indigo-950 dark:bg-indigo-900 dark:text-indigo-100">{sectionNumber}</span>
                {sectionName}
              </h3>
            </div>
            <div className="document-form p-4">
              {active === "control" && <div className="grid gap-4 md:grid-cols-2"><TestPlanEditorInput label="Document ID *" name="documentId" placeholder="TP-PROJECT-001" /><TestPlanEditorInput label="Tên Test Plan *" name="name" /><TestPlanEditorInput label="Phiên bản *" name="version" /><TestPlanEditorInput label="Ngày tài liệu" name="documentDate" type="date" /><TestPlanEditorInput label="Tác giả" name="author" /><TestPlanEditorInput label="Người rà soát" name="reviewer" /><div className="md:col-span-2"><TestPlanEditorField label="Lịch sử phiên bản · phiên bản | ngày | tác giả | mô tả" name="versionHistory" placeholder="1.0 | 13/11/2026 | Nguyễn Văn A | Tạo mới" /></div></div>}
              {active === "overview" && <div className="grid gap-4 md:grid-cols-2"><TestPlanEditorField label="2.1 Mục đích tài liệu *" name="purpose" /><TestPlanEditorField label="2.2 Bối cảnh hệ thống *" name="background" /><TestPlanEditorField label="2.3 Mục tiêu kiểm thử · mỗi dòng một mục *" name="objectives" /><TestPlanEditorInput label="3.1 Tên hệ thống dưới kiểm thử *" name="systemName" /><TestPlanEditorInput label="3.2 URL mục tiêu (nếu đã biết)" name="targetUrl" /><TestPlanEditorField label="3.3 Module chính · mỗi dòng một module" name="primaryModules" /><TestPlanEditorField label="4.1 Trong phạm vi *" name="scope" /><TestPlanEditorField label="4.2 Ngoài phạm vi" name="outOfScope" /><div className="md:col-span-2"><TestPlanEditorField label="5. Test item · ID | module | mô tả *" name="testItemMatrix" rows={5} placeholder="TI-01 | Authentication | Đăng nhập và phân quyền" /></div></div>}
              {active === "strategy" && <div className="grid gap-4 md:grid-cols-2"><TestPlanEditorField label="6. Chiến lược và phương pháp *" name="strategy" rows={5} /><TestPlanEditorField label="Phương pháp · mỗi dòng một mục" name="methodologies" /><TestPlanEditorField label="7.1 Test level · mỗi dòng một mức *" name="testLevels" /><TestPlanEditorField label="7.2 Test type · mỗi dòng một loại *" name="testTypes" /><div className="md:col-span-2"><TestPlanEditorField label="Ma trận loại kiểm thử · loại | mục đích" name="testTypeMatrix" placeholder="Functional | Xác nhận hành vi nghiệp vụ" /></div><div className="md:col-span-2"><TestPlanEditorField label="Mục tiêu coverage *" name="coverageTargets" /></div></div>}
              {active === "resources" && <div className="grid gap-4 md:grid-cols-2"><TestPlanEditorField label="8. Yêu cầu môi trường *" name="environmentRequirements" /><TestPlanEditorField label="Cấu hình · hạng mục | đặc tả" name="environmentSpecifications" placeholder="Browser | Chrome phiên bản hỗ trợ" /><TestPlanEditorField label="9. Yêu cầu dữ liệu kiểm thử *" name="testDataRequirements" /><TestPlanEditorField label="Ràng buộc dữ liệu" name="data" /><label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" checked={Boolean(form.scheduleRequired)} onChange={(event) => update("scheduleRequired", event.target.checked)} /> Kế hoạch này cần lịch cụ thể</label><span />{form.scheduleRequired && <><TestPlanEditorInput label="Ngày bắt đầu" name="startDate" type="date" /><TestPlanEditorInput label="Ngày kết thúc" name="endDate" type="date" /></>}<div className="md:col-span-2"><TestPlanEditorField label="10. Mốc thời gian · giai đoạn | hoạt động | thời gian" name="milestones" placeholder="Planning | Hoàn tất Test Plan | Tuần 1" /></div></div>}
              {active === "governance" && <div className="grid gap-4 md:grid-cols-2"><TestPlanEditorField label="11. Entry criteria *" name="entryCriteria" /><TestPlanEditorField label="11. Exit criteria *" name="exitCriteria" /><TestPlanEditorField label="12. Điều kiện Test Case Pass *" name="testCasePass" /><TestPlanEditorField label="12. Điều kiện Test Case Fail *" name="testCaseFail" /><TestPlanEditorField label="12. Điều kiện hoàn tất Test Cycle *" name="testCycleCompletion" /><TestPlanEditorField label="13. Defect workflow *" name="defectWorkflow" /><TestPlanEditorField label="Severity · mức | định nghĩa" name="severityDefinitions" /><TestPlanEditorField label="Priority · mức | định nghĩa" name="priorityDefinitions" /><div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 dark:border-emerald-900 dark:bg-emerald-950/25 md:col-span-2"><h4 className="mb-2 text-sm font-bold text-emerald-900 dark:text-emerald-100">14. Vai trò và trách nhiệm *</h4><TestPlanRoleInputs value={form.rolesResponsibilities} onChange={(value) => update("rolesResponsibilities", value)} /></div><TestPlanEditorField label="15. Deliverables *" name="deliverables" /><TestPlanEditorField label="16. Rủi ro · rủi ro | tác động | giảm thiểu | phụ trách *" name="riskMatrix" /><TestPlanEditorField label="Giả định" name="assumptions" /><div className="md:col-span-2"><TestPlanEditorField label="Phụ thuộc" name="dependencies" /></div></div>}
              {active === "traceability" && <div className="grid gap-4"><TestPlanEditorField label="17. Traceability · feature | Test Basis | test type | coverage | ghi chú *" name="traceabilityMatrix" rows={7} placeholder="Đăng nhập | REQ-AUTH-01 | Functional, Security | Planned |" /><TestPlanEditorField label="18. Sign-off · vai trò | họ tên | ngày | trạng thái" name="signOff" rows={4} placeholder="QA Lead | | | Pending" /></div>}
            </div>
          </div>
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-indigo-200 bg-indigo-50 px-4 py-3 dark:border-indigo-900 dark:bg-indigo-950/30 sm:px-5">
        <p className="text-xs text-indigo-900 dark:text-indigo-200">Bạn có thể lưu bản nháp khi còn thiếu thông tin. Các trường có dấu * cần điền trước khi gửi duyệt.</p>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" disabled={saving || supplementing || !form.name || !form.scope} onClick={onPreview}>Xem bản tóm tắt</Button>
          <Button type="button" disabled={saving || supplementing || !form.name} onClick={onSaveDraft}>{saving ? "Đang lưu…" : "Lưu bản nháp"}</Button>
        </div>
      </div>
    </div>
  </TestPlanEditorContext.Provider>;
}

const testBasisScopeStyles = {
  requirements: "border-violet-200 bg-violet-50 text-violet-950 hover:bg-violet-100 dark:border-violet-800 dark:bg-violet-950/40 dark:text-violet-100 dark:hover:bg-violet-900/50",
  stories: "border-sky-200 bg-sky-50 text-sky-950 hover:bg-sky-100 dark:border-sky-800 dark:bg-sky-950/40 dark:text-sky-100 dark:hover:bg-sky-900/50",
  useCases: "border-emerald-200 bg-emerald-50 text-emerald-950 hover:bg-emerald-100 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-100 dark:hover:bg-emerald-900/50",
};

const testBasisScopeLabels = {
  requirements: { title: "Requirement Baseline", labelOf: (item) => item.requirementId ? `${item.requirementId} · ${item.title}` : item.title },
  stories: { title: "User Story đã xác nhận", labelOf: (item) => item.title },
  useCases: { title: "Use Case đã duyệt", labelOf: (item) => item.code ? `${item.code} · ${item.name}` : item.name },
};

function TestBasisScopeGroup({ kind, items, selectedIds, onToggle, onSelectAll, onClear }) {
  const { title, labelOf } = testBasisScopeLabels[kind];
  const selected = new Set(selectedIds.map(String));
  return (
    <details className="group min-w-0 rounded-xl border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900">
      <summary className={`flex cursor-pointer list-none items-center gap-2 rounded-[11px] border-b border-transparent px-3 py-3 focus-visible:outline focus-visible:outline-2 focus-visible:outline-violet-600 group-open:rounded-b-none [&::-webkit-details-marker]:hidden ${testBasisScopeStyles[kind]}`}>
        <ChevronRight aria-hidden="true" className="h-4 w-4 shrink-0 transition-transform group-open:rotate-90" />
        <span className="flex-1 text-sm font-semibold">{title}</span>
        <span className="shrink-0 text-xs font-semibold tabular-nums">{selected.size}/{items.length} đã chọn</span>
      </summary>
      <div className="p-3">
        {items.length ? <>
          <div className="mb-2 flex flex-wrap gap-x-4 gap-y-2 text-xs">
            <button type="button" className="font-semibold text-violet-700 underline dark:text-violet-300" onClick={onSelectAll}>Chọn tất cả</button>
            <button type="button" className="underline" onClick={onClear}>Bỏ chọn tất cả</button>
          </div>
          <div className="grid max-h-56 gap-1.5 overflow-y-auto pr-1 sm:grid-cols-2 xl:grid-cols-3">
            {items.map((item) => {
              const id = String(item._id);
              return (
                <label key={id} className="flex cursor-pointer items-start gap-2 rounded-lg bg-slate-50 px-2.5 py-2 text-xs leading-5 hover:bg-violet-50 dark:bg-slate-800/60 dark:hover:bg-slate-800">
                  <input className="mt-1 shrink-0 accent-violet-700" type="checkbox" checked={selected.has(id)} onChange={(event) => onToggle(id, event.target.checked)} />
                  <span className="min-w-0 break-words">{labelOf(item)}</span>
                </label>
              );
            })}
          </div>
        </> : <p className="text-xs text-slate-500 dark:text-slate-400">Không có tài liệu trong phạm vi đã xác nhận.</p>}
      </div>
    </details>
  );
}

function TestPlanningDocumentEditor({ activeProject, profile, requirements = [], stories, useCases = [], items, onNext }) {
  const qc = useQueryClient();
  const generationRequest = useRef(null);
  const importRequest = useRef(null);
  const [supplementResult, setSupplementResult] = useState(null);
  const supplementFeedbackRef = useRef(null);
  useEffect(() => {
    if (supplementResult) supplementFeedbackRef.current?.scrollIntoView({ block: "nearest" });
  }, [supplementResult]);
  const reportRef = useRef(null);
  const reviewSectionRef = useRef(null);
  const focusReviewAfterOpen = useRef(false);
  const focusReportAfterGeneration = useRef(false);
  const planImportInputRef = useRef(null);
  const supplementPlanInputRef = useRef(null);
  const [generationError, setGenerationError] = useState("");
  const [generationReport, setGenerationReport] = useState(null);
  useEffect(() => () => {
    generationRequest.current?.abort();
    importRequest.current?.abort();
  }, []);
  const [screen, setScreen] = useState("start");
  const sourceDocuments = new Map([
    ...requirements.map((item) => [`Requirement:${item._id}`, item]),
    ...stories.map((item) => [`UserStory:${item._id}`, item]),
    ...useCases.map((item) => [`UseCase:${item._id}`, item]),
  ]);
  useEffect(() => {
    if (screen !== "preview" || !focusReportAfterGeneration.current || !reportRef.current) return;
    focusReportAfterGeneration.current = false;
    reportRef.current.focus({ preventScroll: true });
    reportRef.current.scrollIntoView({ block: "start" });
  }, [screen, generationReport]);
  const [editingPlanId, setEditingPlanId] = useState("");
  const focusReviewSection = () => {
    reviewSectionRef.current?.focus({ preventScroll: true });
    reviewSectionRef.current?.scrollIntoView({ block: "start" });
  };
  useEffect(() => {
    if (screen !== "preview" || !focusReviewAfterOpen.current) return;
    focusReviewAfterOpen.current = false;
    focusReviewSection();
  }, [screen, editingPlanId]);
  const [excludedBasisIds, setExcludedBasisIds] = useState({ requirements: [], stories: [], useCases: [] });
  const [planOrigin, setPlanOrigin] = useState("Manual");
  const [importMode, setImportMode] = useState("new");
  const [libraryPlanId, setLibraryPlanId] = useState("");
  const [importReport, setImportReport] = useState(null);
  const [importSource, setImportSource] = useState(null);
  const [importNeedsDraftSave, setImportNeedsDraftSave] = useState(false);
  const [form, setForm] = useState({ name: "", scope: "", objectives: "", testItems: "", outOfScope: "", strategy: "", entryCriteria: "", exitCriteria: "", data: "", environmentRequirements: "", risks: "", deliverables: "", testLevels: "System", testTypes: "Functional", coverageTargets: "Requirement / Use Case / User Story\nBusiness rule\nProduct risk\nPositive và negative", releaseOrSprint: "", moduleOrFeatures: "", changeType: "", releaseGoal: "", deadline: "", systemLifecycle: "Existing", criticalFunctions: "", compliance: "", nfrOrSla: "", constraints: "", estimatedEffortHours: "", startDate: "", endDate: "", scheduleRequired: false, documentId: "", version: "1.0", author: "", reviewer: "", documentDate: new Date().toISOString().slice(0, 10), versionHistory: "", purpose: "", background: "", systemName: "", targetUrl: "", primaryModules: "", testItemMatrix: "", methodologies: "Risk-based testing\nRequirements-based testing", testTypeMatrix: "", environmentSpecifications: "", testDataRequirements: "", milestones: "", testCasePass: "", testCaseFail: "", testCycleCompletion: "", defectWorkflow: "New\nAssigned\nIn Progress\nResolved\nRetest\nClosed / Reopened", severityDefinitions: "", priorityDefinitions: "", rolesResponsibilities: "", riskMatrix: "", assumptions: "", dependencies: "", traceabilityMatrix: "", signOff: "" });
  const selection = profile?.workflow?.testBasisSelection;
  const formSnapshot = useRef(form);
  formSnapshot.current = form;
  const selectedSourceIds = new Set([...(selection?.requirements || []), ...(selection?.useCases || []), ...(selection?.userStories || [])].map((item) => String(item?._id || item)));
  const approvedStories = uniqueTestBasis(stories.filter((item) => item.approvalStatus === "Approved" && item.source !== "AI" && selectedSourceIds.has(String(item._id))));
  const approvedRequirements = uniqueTestBasis(requirements.filter((item) => item.status === "Baselined" && selectedSourceIds.has(String(item._id))));
  const approvedUseCases = uniqueTestBasis(useCases.filter((item) => item.status === "Approved" && item.origin !== "AIProfile" && selectedSourceIds.has(String(item._id))));
  const selectedRequirements = approvedRequirements.filter((item) => !excludedBasisIds.requirements.includes(String(item._id)));
  const selectedStories = approvedStories.filter((item) => !excludedBasisIds.stories.includes(String(item._id)));
  const selectedUseCases = approvedUseCases.filter((item) => !excludedBasisIds.useCases.includes(String(item._id)));
  const planBasis = {
    requirements: selectedRequirements.map((item) => item._id),
    userStories: selectedStories.map((item) => item._id),
    useCases: selectedUseCases.map((item) => item._id),
  };
  const currentSourceKeys = new Set([
    ...planBasis.requirements.map((id) => `Requirement:${id}`),
    ...planBasis.userStories.map((id) => `UserStory:${id}`),
    ...planBasis.useCases.map((id) => `UseCase:${id}`),
  ]);
  const sourceCount = currentSourceKeys.size;
  const generationScopeChanged = Boolean(generationReport && (
    generationReport.sources.length !== currentSourceKeys.size ||
    generationReport.sources.some(({ key }) => !currentSourceKeys.has(key))
  ));
  const hasAvailableTestBasis = Boolean(approvedRequirements.length || approvedStories.length || approvedUseCases.length);
  const hasTestBasis = sourceCount > 0;
  const toggleBasis = (kind, id) => setExcludedBasisIds((current) => ({ ...current, [kind]: current[kind].includes(String(id)) ? current[kind].filter((item) => item !== String(id)) : [...current[kind], String(id)] }));
  const selectAllBasis = (kind) => setExcludedBasisIds((current) => ({ ...current, [kind]: [] }));
  const clearBasis = (kind, source) => setExcludedBasisIds((current) => ({ ...current, [kind]: source.map((item) => String(item._id)) }));
  const update = (key, value) => setForm((current) => ({ ...current, [key]: value, ...(key === "environment" ? { environmentRequirements: value } : {}) }));
  const planToForm = (plan = {}, defaults = true) => ({ name: plan.name || "", scope: plan.scope || "", objectives: planListText(plan.objectives), testItems: planListText(plan.testItems), outOfScope: planListText(plan.outOfScope), strategy: plan.testStrategy || plan.strategy || "", entryCriteria: planListText(plan.entryCriteria), exitCriteria: planListText(plan.exitCriteria), data: plan.testData || plan.data || "", environmentRequirements: plan.environmentRequirements || plan.environment || "", risks: planRiskText(plan.risks), deliverables: planListText(plan.deliverables), testLevels: planListText(plan.testLevels), testTypes: planListText(plan.testTypes), coverageTargets: planListText(plan.coverageTargets), releaseOrSprint: plan.planningContext?.releaseOrSprint || "", moduleOrFeatures: planListText(plan.planningContext?.moduleOrFeatures), changeType: plan.planningContext?.changeType || "", releaseGoal: plan.planningContext?.releaseGoal || "", deadline: plan.planningContext?.deadline ? String(plan.planningContext.deadline).slice(0, 10) : "", systemLifecycle: plan.planningContext?.systemLifecycle || (defaults ? "Existing" : ""), criticalFunctions: planListText(plan.planningConstraints?.criticalFunctions), compliance: planListText(plan.planningConstraints?.compliance), nfrOrSla: planListText(plan.planningConstraints?.nfrOrSla), constraints: planListText(plan.planningConstraints?.dataEnvironmentLimits), scheduleRequired: Boolean(plan.planningContext?.scheduleRequired), estimatedEffortHours: plan.estimatedEffortHours || "", startDate: plan.startDate ? String(plan.startDate).slice(0, 10) : "", endDate: plan.endDate ? String(plan.endDate).slice(0, 10) : "", documentId: plan.documentControl?.documentId || "", version: plan.documentControl?.version || (defaults ? "1.0" : ""), author: plan.documentControl?.author || "", reviewer: plan.documentControl?.reviewer || "", documentDate: plan.documentControl?.documentDate ? String(plan.documentControl.documentDate).slice(0, 10) : "", versionHistory: planRowsText(plan.documentControl?.versionHistory, ["version", "date", "author", "description"]), purpose: plan.introduction?.purpose || "", background: plan.introduction?.background || "", systemName: plan.systemUnderTest?.name || "", targetUrl: plan.systemUnderTest?.targetUrl || "", primaryModules: planListText(plan.systemUnderTest?.primaryModules), testItemMatrix: planRowsText(plan.testItemMatrix, ["itemId", "module", "description"]), methodologies: planListText(plan.methodologies), testTypeMatrix: planRowsText(plan.testTypeMatrix, ["testType", "purpose"]), environmentSpecifications: planRowsText(plan.environmentSpecifications, ["category", "specification"]), testDataRequirements: planListText(plan.testDataRequirements), milestones: planRowsText(plan.milestones, ["phase", "activity", "timeframe"]), testCasePass: plan.passFailCriteria?.testCasePass || "", testCaseFail: plan.passFailCriteria?.testCaseFail || "", testCycleCompletion: plan.passFailCriteria?.testCycleCompletion || "", defectWorkflow: planListText(plan.defectManagement?.workflow), severityDefinitions: planRowsText(plan.defectManagement?.severityDefinitions, ["level", "definition"]), priorityDefinitions: planRowsText(plan.defectManagement?.priorityDefinitions, ["level", "definition"]), rolesResponsibilities: planRowsText(plan.rolesResponsibilities, ["role", "responsibilities"]), riskMatrix: planRowsText(plan.riskMatrix, ["risk", "impact", "mitigation", "owner"]), assumptions: planListText(plan.assumptions), dependencies: planListText(plan.dependencies), traceabilityMatrix: planRowsText(plan.traceabilityMatrix, ["feature", "basisReference", "testType", "coverageStatus", "notes"]), signOff: planRowsText(plan.signOff, ["role", "name", "date", "status"]) });
  const mergeText = (left, right) => [...new Set([...lines(left), ...lines(right)])].join("\n");
  const applyImportedPlan = (plan, source, report = {}, requestedMode = importMode, supplement = false, targetScreen = "preview") => {
    const imported = planToForm(plan, !supplement);
    let changedFields = [];
    if (requestedMode === "new") { setEditingPlanId(""); setGenerationReport(null); setForm(imported); }
    else if (requestedMode === "replace") { setGenerationReport(null); setForm(imported); }
    else {
      const current = formSnapshot.current;
      const merged = {
        ...current,
        ...Object.fromEntries(Object.entries(imported).map(([key, value]) => [key, current[key] || value])),
        rolesResponsibilities: mergeImportedPlanRoles(current.rolesResponsibilities, imported.rolesResponsibilities),
        objectives: mergeText(current.objectives, imported.objectives), testItems: mergeText(current.testItems, imported.testItems), outOfScope: mergeText(current.outOfScope, imported.outOfScope),
        entryCriteria: mergeText(current.entryCriteria, imported.entryCriteria), exitCriteria: mergeText(current.exitCriteria, imported.exitCriteria), risks: mergeText(current.risks, imported.risks),
        deliverables: mergeText(current.deliverables, imported.deliverables), testLevels: mergeText(current.testLevels, imported.testLevels), testTypes: mergeText(current.testTypes, imported.testTypes),
        coverageTargets: mergeText(current.coverageTargets, imported.coverageTargets), testDataRequirements: mergeText(current.testDataRequirements, imported.testDataRequirements),
        defectWorkflow: mergeText(current.defectWorkflow, imported.defectWorkflow), assumptions: mergeText(current.assumptions, imported.assumptions), dependencies: mergeText(current.dependencies, imported.dependencies),
      };
      changedFields = Object.keys(merged).filter((field) => merged[field] && merged[field] !== current[field]);
      if (supplement && changedFields.length === 0) {
        setImportReport(report);
        setScreen(targetScreen);
        return changedFields;
      }
      setForm(merged);
    }
    setPlanOrigin("ImportedDocument");
    setImportSource(source);
    setImportReport(report);
    setImportNeedsDraftSave(true);
    setGenerationError("");
    setScreen(targetScreen);
    return changedFields;
  };
  const rolesComplete = hasCompletePlanRoles(form.rolesResponsibilities);
  const missingRequiredFields = testPlanRequiredFields.filter(({ key }) => key === "rolesResponsibilities" ? !rolesComplete : !String(form[key] || "").trim());
  if (form.scheduleRequired && !form.startDate) missingRequiredFields.push({ key: "startDate", label: "Ngày bắt đầu", type: "date" });
  if (form.scheduleRequired && !form.endDate) missingRequiredFields.push({ key: "endDate", label: "Ngày kết thúc", type: "date" });
  const preview = {
    planId: "", name: form.name, description: "Bản nháp Test Plan. QA cần rà soát trước khi gửi duyệt.",
    scope: form.scope, objectives: planLines(form.objectives), testItems: planLines(form.testItems), outOfScope: planLines(form.outOfScope),
    testStrategy: form.strategy, entryCriteria: planLines(form.entryCriteria), exitCriteria: planLines(form.exitCriteria),
    testData: form.data, environment: form.environmentRequirements, environmentRequirements: form.environmentRequirements,
    risks: planRisks(form.risks), deliverables: planLines(form.deliverables), testLevels: planLines(form.testLevels),
    testTypes: planLines(form.testTypes), coverageTargets: planLines(form.coverageTargets), estimatedEffortHours: Number(form.estimatedEffortHours) || 0,
    startDate: form.startDate || null, endDate: form.endDate || null, approvalStatus: "Draft", planLevel: "Feature",
    documentControl: { documentId: form.documentId, documentTitle: form.name, version: form.version, author: form.author, reviewer: form.reviewer, documentStatus: "Draft", documentDate: form.documentDate || null, versionHistory: parsePlanRows(form.versionHistory, ["version", "date", "author", "description"]) },
    introduction: { purpose: form.purpose, background: form.background },
    systemUnderTest: { name: form.systemName, targetUrl: form.targetUrl, primaryModules: planLines(form.primaryModules) },
    testItemMatrix: parsePlanRows(form.testItemMatrix, ["itemId", "module", "description"]),
    methodologies: planLines(form.methodologies), testTypeMatrix: parsePlanRows(form.testTypeMatrix, ["testType", "purpose"]),
    environmentSpecifications: parsePlanRows(form.environmentSpecifications, ["category", "specification"]),
    testDataRequirements: planLines(form.testDataRequirements), milestones: parsePlanRows(form.milestones, ["phase", "activity", "timeframe"]),
    passFailCriteria: { testCasePass: form.testCasePass, testCaseFail: form.testCaseFail, testCycleCompletion: form.testCycleCompletion },
    defectManagement: { workflow: planLines(form.defectWorkflow), severityDefinitions: parsePlanRows(form.severityDefinitions, ["level", "definition"]), priorityDefinitions: parsePlanRows(form.priorityDefinitions, ["level", "definition"]) },
    rolesResponsibilities: parsePlanRows(form.rolesResponsibilities, ["role", "responsibilities"]).map((item) => ({ ...item, responsibilities: planLines(String(item.responsibilities || "").replace(/,/g, "\n")) })),
    riskMatrix: parsePlanRows(form.riskMatrix, ["risk", "impact", "mitigation", "owner"]), assumptions: planLines(form.assumptions), dependencies: planLines(form.dependencies),
    traceabilityMatrix: parsePlanRows(form.traceabilityMatrix, ["feature", "basisReference", "testType", "coverageStatus", "notes"]),
    signOff: parsePlanRows(form.signOff, ["role", "name", "date", "status"]),
  };
  const pendingDecisions = [...(generationReport?.conflicts || []), ...(generationReport?.gaps || [])].filter(testPlanIssuePending).length;
  const reviewBlockers = [
    !hasTestBasis && "Chọn ít nhất một tài liệu Test Basis đã xác nhận.",
    generationScopeChanged && "Phạm vi Test Basis đã thay đổi. Hãy tạo lại bản nháp với phạm vi mới.",
    missingRequiredFields.length > 0 && `Điền ${missingRequiredFields.length} trường bắt buộc trong mục Thông tin cần bổ sung.`,
    pendingDecisions > 0 && `Chốt ${pendingDecisions} mục đang chờ trong phần Đối chiếu tài liệu nguồn.`,
    importNeedsDraftSave && "Lưu bản nháp để áp dụng dữ liệu vừa nhập.",
  ].filter(Boolean);
  const suggest = useMutation({
    mutationFn: async () => {
      setGenerationError("");
      const controller = new AbortController();
      generationRequest.current = controller;
      try {
        const result = await executionApi.suggestPlanFromRequirements({ project: activeProject, systemProfile: profile._id, ...planBasis, environmentRequirements: form.environmentRequirements, testLevels: planLines(form.testLevels), testTypes: planLines(form.testTypes), coverageTargets: planLines(form.coverageTargets), planningContext: { releaseOrSprint: form.releaseOrSprint, moduleOrFeatures: planLines(form.moduleOrFeatures), changeType: form.changeType, releaseGoal: form.releaseGoal, deadline: form.deadline || null, systemLifecycle: form.systemLifecycle, scheduleRequired: form.scheduleRequired }, planningConstraints: { criticalFunctions: planLines(form.criticalFunctions), compliance: planLines(form.compliance), nfrOrSla: planLines(form.nfrOrSla), dataEnvironmentLimits: planLines(form.constraints) } }, { signal: controller.signal });
        if (!Array.isArray(result.report?.sources)) throw new Error("Máy chủ chưa trả báo cáo xử lý Test Basis cho bản nháp.");
        return result;
      } finally { if (generationRequest.current === controller) generationRequest.current = null; }
    },
    onSuccess: ({ suggestion, report, fallback }) => {
      const generated = planToForm(suggestion);
      const generatedKeys = new Set(['scope', 'objectives', 'testItems', 'outOfScope', 'strategy', 'entryCriteria', 'exitCriteria', 'risks', 'purpose', 'background', 'systemName', 'primaryModules', 'testItemMatrix', 'riskMatrix', 'traceabilityMatrix', 'testCasePass', 'testCaseFail', 'dependencies']);
      setForm((current) => ({
        ...current,
        ...Object.fromEntries(Object.entries(generated).filter(([key, value]) => generatedKeys.has(key) || (value && !current[key]))),
        documentId: current.documentId || generated.documentId,
      }));
      setPlanOrigin(fallback ? 'Rule' : 'AI');
      setGenerationReport(report);
      setImportReport(null);
      setImportSource(null);
      setImportNeedsDraftSave(false);
      focusReportAfterGeneration.current = true;
      setScreen('preview');
      toast.success('Đã tạo bản nháp từ Test Basis để QA rà soát.');
    },
    onError: (error) => { if (error.code === "ERR_CANCELED") return; setGenerationError(error.message || "Không thể tạo Test Plan từ AI."); toast.error(error.message); },
  });
  const importDocument = useMutation({
    mutationFn: async ({ file, supplement }) => {
      const controller = new AbortController();
      importRequest.current = controller;
      try {
        return await executionApi.importPlanDocument(activeProject, profile._id, file, {
          supplement, signal: controller.signal,
        });
      } finally {
        if (importRequest.current === controller) importRequest.current = null;
      }
    },
    onMutate: () => setSupplementResult(null),
    onSuccess: (result, { supplement, mode, targetScreen }) => {
      const changedFields = applyImportedPlan(result.suggestion, result.source, result, mode, supplement, targetScreen);
      if (supplement) setSupplementResult({ fileName: result.source?.fileName, changedFields, aiTimedOut: result.aiTimedOut, readRoles: result.suggestion.rolesResponsibilities?.length || 0 });
      else toast.success(result.aiTimedOut ? "Đã nhập phần đọc được từ tài liệu." : "Đã trích xuất Test Plan thành bản nháp để đối chiếu.");
    },
    onError: (error) => {
      if (error.code === "ERR_CANCELED") return toast.info("Đã hủy đọc file. Nội dung bản nháp vẫn ở đây.");
      toast.error(error.message || "Không thể đọc Test Plan.");
    },
  });
  const importProgress = importDocument.isPending && (
    <div role="status" className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-indigo-200 bg-indigo-50 p-3 text-sm dark:border-indigo-900 dark:bg-indigo-950/25">
      <p>Đang đọc {importDocument.variables?.file?.name || "file"} để tìm thông tin cho bản nháp.</p>
      <Button type="button" variant="outline" size="sm" onClick={() => importRequest.current?.abort()}>Hủy đọc file</Button>
    </div>
  );
  const create = useMutation({
    mutationFn: (submitForReview = true) => {
      if (generationScopeChanged) throw new Error("Phạm vi đã thay đổi. Hãy tạo lại bản nháp từ Test Basis đã chọn.");
      const { planId, ...document } = preview;
      const approvalStatus = submitForReview ? "PendingApproval" : "Draft";
      const body = {
        ...document,
        project: activeProject,
        systemProfile: profile._id,
        ...planBasis,
        generationReport,
        kind: "TestPlan",
        origin: planOrigin,
        importSource: planOrigin === "ImportedDocument" ? importSource : undefined,
        planningContext: {
          releaseOrSprint: form.releaseOrSprint, moduleOrFeatures: planLines(form.moduleOrFeatures),
          changeType: form.changeType, releaseGoal: form.releaseGoal,
          deadline: form.deadline || null, systemLifecycle: form.systemLifecycle, scheduleRequired: form.scheduleRequired,
        },
        planningConstraints: {
          criticalFunctions: planLines(form.criticalFunctions), compliance: planLines(form.compliance),
          nfrOrSla: planLines(form.nfrOrSla), dataEnvironmentLimits: planLines(form.constraints),
        },
        documentControl: { ...document.documentControl, documentStatus: approvalStatus },
        approvalStatus,
      };
      return editingPlanId ? executionApi.updatePlan(editingPlanId, body) : executionApi.createPlan(body);
    },
    onSuccess: (saved, submitForReview) => { toast.success(submitForReview === false ? "Đã lưu Test Plan Draft" : editingPlanId ? "Đã cập nhật và gửi QA rà soát" : "Đã gửi Test Plan cho QA duyệt"); if (submitForReview === false) { setEditingPlanId(saved?._id || editingPlanId); setImportNeedsDraftSave(false); } else { setEditingPlanId(""); setImportReport(null); setImportSource(null); setImportNeedsDraftSave(false); } qc.invalidateQueries({ queryKey: ["e2e-plans"] }); if (submitForReview !== false) onNext(); }, onError: (error) => toast.error(error.message),
  });
  const approve = useMutation({ mutationFn: ({ id, reviewNote }) => executionApi.decidePlan(id, { decision: "Approved", reviewNote }), onSuccess: () => { toast.success("Đã duyệt Test Plan"); qc.invalidateQueries({ queryKey: ["e2e-plans"] }); }, onError: (error) => toast.error(error.message) });
  const summary = (plan) => <div className="grid gap-2 text-xs text-slate-600 dark:text-slate-300 sm:grid-cols-3"><span><b>Phạm vi:</b> {plan.scope || "Chưa khai báo"}</span><span><b>Môi trường:</b> {plan.environment || "Chưa khai báo"}</span><span><b>Rủi ro:</b> {(plan.risks || []).length || 0} mục</span></div>;
  const approvedPlanCount = items.filter((item) => item.approvalStatus === "Approved").length;
  const pendingPlanCount = items.filter((item) => item.approvalStatus === "PendingApproval").length;
  const recentPlans = [...items].sort((left, right) => new Date(right.updatedAt || right.createdAt || 0) - new Date(left.updatedAt || left.createdAt || 0)).slice(0, 5);
  const selectedLibraryPlan = items.find((item) => String(item._id) === String(libraryPlanId));
  const importFromLibrary = () => {
    if (!selectedLibraryPlan) return toast.error("Hãy chọn một Test Plan trong thư viện.");
    const missingFields = [["name", "Tên Test Plan", selectedLibraryPlan.name], ["scope", "Phạm vi", selectedLibraryPlan.scope], ["objectives", "Mục tiêu", selectedLibraryPlan.objectives?.length], ["testStrategy", "Chiến lược", selectedLibraryPlan.testStrategy], ["entryCriteria", "Tiêu chí bắt đầu", selectedLibraryPlan.entryCriteria?.length], ["exitCriteria", "Tiêu chí kết thúc", selectedLibraryPlan.exitCriteria?.length], ["environment", "Môi trường", selectedLibraryPlan.environment]].filter(([, , value]) => !value).map(([field, label]) => ({ field, label }));
    const conflicts = selectedLibraryPlan.approvalStatus === "Approved" ? ["Trạng thái Approved của bản nguồn không được sao chép; bản nhập mới luôn là Draft."] : [];
    applyImportedPlan(selectedLibraryPlan, { sourceType: "Library", fileName: `Thư viện · ${selectedLibraryPlan.name}`, sourcePlan: selectedLibraryPlan._id, extractionMethod: "library-copy", textLength: 0 }, { missingFields, conflicts, basisMatch: { matched: [], totalAvailable: selectedRequirements.length + selectedStories.length + selectedUseCases.length } });
    toast.success("Đã sao chép Test Plan từ thư viện thành bản nháp.");
  };
  const openSavedPlan = (plan, targetScreen) => {
    setSupplementResult(null);
    setExcludedBasisIds(Object.fromEntries([
      ["requirements", approvedRequirements, plan.requirements],
      ["stories", approvedStories, plan.userStories],
      ["useCases", approvedUseCases, plan.useCases],
    ].map(([kind, available, saved]) => {
      const ids = new Set((saved || []).map((item) => String(item?._id || item)));
      return [kind, available.filter((item) => !ids.has(String(item._id))).map((item) => String(item._id))];
    })));
    setGenerationReport(plan.generationReport || null);
    setEditingPlanId(plan._id); setPlanOrigin(plan.origin || "Manual"); setImportSource(plan.importSource || null); setImportReport(null); setImportNeedsDraftSave(false); setForm(planToForm(plan)); setScreen(targetScreen); };
  const editSavedPlan = (plan) => openSavedPlan(plan, "full");
  const supplementSavedPlan = (plan) => openSavedPlan(plan, "supplement");
  const reviewSavedPlan = (plan) => {
    if (screen === "preview" && editingPlanId === plan._id) {
      focusReviewSection();
      return;
    }
    create.reset();
    focusReviewAfterOpen.current = true;
    openSavedPlan(plan, "preview");
  };
  const planLibraryUrl = `/documents?${new URLSearchParams({ project: String(activeProject || ""), profile: String(profile?._id || ""), type: "Test Plan" }).toString()}`;
  const supplementFeedback = supplementResult && (
    <div ref={supplementFeedbackRef} role="status" className="rounded-lg border border-indigo-200 bg-indigo-50 p-3 text-sm dark:border-indigo-900 dark:bg-indigo-950/25">
      <p className="font-semibold">{supplementResult.changedFields.length ? `Đã cập nhật ${supplementResult.changedFields.length} trường` : "Đã đọc file. Chưa có thông tin mới cần điền."}</p>
      {supplementResult.fileName && <p className="mt-1 break-words">{supplementResult.fileName}</p>}
      {supplementResult.changedFields.length > 0 && <p className="mt-1">{testPlanRequiredFields.filter(({ key }) => supplementResult.changedFields.includes(key)).map(({ label }) => label).join(", ")}</p>}
      {supplementResult.readRoles > 0 && <p className="mt-1">Đọc được {supplementResult.readRoles} cặp Vai trò và Trách nhiệm từ file.</p>}
      {supplementResult.aiTimedOut && <p className="mt-1">AI phản hồi lâu. Studio đã dùng phần thông tin đọc được trực tiếp từ file.</p>}
    </div>
  );
  const editorImportError = importDocument.isError
    && importDocument.variables?.targetScreen === "full"
    && importDocument.error?.code !== "ERR_CANCELED"
    && (
      <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-900 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-100">
        {importDocument.error?.message || "Không thể đọc file bổ sung. Hãy thử chọn lại file."}
      </p>
    );
  return <Card className="document-stage p-5">
    <input ref={supplementPlanInputRef} hidden type="file" accept=".pdf,.doc,.docx,.xlsx" onChange={(event) => {
      const file = event.target.files?.[0];
      if (file) importDocument.mutate({ file, supplement: true, mode: "merge", targetScreen: screen === "full" ? "full" : "preview" });
      event.target.value = "";
    }} />
    <div className="document-stage-title"><SectionTitle title="Feature Test Plan" description="Tạo bản nháp từ Requirement, User Story hoặc Use Case đã xác nhận; QA có thể thiết kế Test Case trong lúc kế hoạch chờ duyệt." /></div>
    <Dialog open={screen === "full"} onOpenChange={(open) => {
      if (open) return;
      if (importDocument.variables?.targetScreen === "full") importRequest.current?.abort();
      setScreen("start");
    }} title={editingPlanId ? "Chỉnh sửa Test Plan" : "Soạn Test Plan"} description="Bổ sung từ tài liệu hoặc chỉnh từng phần, sau đó lưu thay đổi vào bản kế hoạch." className="document-workflow-dialog max-w-6xl border-indigo-200 bg-slate-50 p-4 dark:border-indigo-900 dark:bg-slate-950 sm:p-6">
      <FullTestPlanEditor form={form} update={update}
        onPreview={() => {
          focusReviewAfterOpen.current = true;
          setScreen("preview");
        }}
        onSaveDraft={() => create.mutate(false)}
        onUpload={() => supplementPlanInputRef.current?.click()}
        saving={create.isPending || generationScopeChanged}
        supplementing={importDocument.isPending}
        feedback={importProgress || editorImportError || supplementFeedback}
      />
    </Dialog>
    <Dialog open={screen === "supplement"} onOpenChange={(open) => { if (!open) setScreen("start"); }} title="Bổ sung thông tin từ tài liệu" description="Chọn file để đọc và điền thông tin còn thiếu vào Test Plan hiện tại." className="document-workflow-dialog max-w-3xl">
      {missingRequiredFields.length > 0 && <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-amber-950 dark:border-amber-900 dark:bg-amber-950/20 dark:text-amber-100"><p className="font-semibold">Test Plan đang thiếu {missingRequiredFields.length} trường</p><div className="mt-3 flex flex-wrap gap-2">{missingRequiredFields.map((field) => <span key={field.key} className="rounded-full border border-amber-300 bg-white/70 px-3 py-1 text-xs font-medium dark:border-amber-800 dark:bg-amber-950/40">{field.label}</span>)}</div></div>}
      <div className="mt-4 rounded-xl border-2 border-dashed border-violet-300 bg-violet-50/50 p-8 text-center dark:border-violet-800 dark:bg-violet-950/20"><FileUp className="mx-auto h-8 w-8 text-violet-600 dark:text-violet-300" /><p className="mt-3 text-sm font-semibold">Tải tài liệu có thông tin bổ sung</p><p className="mt-1 text-xs text-slate-500">PDF, DOC, DOCX hoặc XLSX · tối đa 10 MB. Nội dung hiện có sẽ được giữ nguyên.</p><Button type="button" className="mt-4" disabled={importDocument.isPending} onClick={() => supplementPlanInputRef.current?.click()}>{importDocument.isPending ? "Đang đọc file…" : "Chọn file bổ sung"}</Button></div>
      {importProgress}
    </Dialog>
    {screen === "edit" && <div className="mt-3 flex justify-end"><Button variant="outline" disabled={!form.name || !form.scope || create.isPending} onClick={() => create.mutate(false)}>Lưu Test Plan Draft</Button></div>}
    {screen === "edit" && <div className="mt-3 grid gap-3 rounded-xl border border-slate-200 p-4 dark:border-slate-700 md:grid-cols-2"><Field label="Release / sprint / milestone"><Input value={form.releaseOrSprint} onChange={(event) => update("releaseOrSprint", event.target.value)} placeholder="Dữ kiện thực tế; AI không tự bịa" /></Field><Field label="Module / feature · mỗi dòng một mục"><Textarea rows={2} value={form.moduleOrFeatures} onChange={(event) => update("moduleOrFeatures", event.target.value)} /></Field><Field label="Test level · mỗi dòng một mức"><Textarea rows={3} value={form.testLevels} onChange={(event) => update("testLevels", event.target.value)} placeholder="Integration\nSystem\nAcceptance" /></Field><Field label="Test type · mỗi dòng một loại"><Textarea rows={3} value={form.testTypes || ""} onChange={(event) => update("testTypes", event.target.value)} placeholder="Functional\nRegression\nUI\nAPI" /></Field><Field label="Mục tiêu coverage · mỗi dòng một loại"><Textarea rows={4} value={form.coverageTargets} onChange={(event) => update("coverageTargets", event.target.value)} placeholder="Business rule\nProduct risk\nState\nPositive và negative" /></Field><Field label="Yêu cầu môi trường (không phải Environment Profile)"><Textarea rows={4} value={form.environmentRequirements} onChange={(event) => update("environmentRequirements", event.target.value)} placeholder="Trình duyệt cần hỗ trợ, dependency, dữ liệu và điều kiện tích hợp cần có" /></Field><label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" checked={form.scheduleRequired} onChange={(event) => update("scheduleRequired", event.target.checked)} />Lập lịch và nguồn lực trong Test Plan này</label>{form.scheduleRequired && <><Field label="Ước tính QA (giờ)"><Input type="number" min="0" value={form.estimatedEffortHours || ""} onChange={(event) => update("estimatedEffortHours", event.target.value)} /></Field><Field label="Ngày bắt đầu dự kiến"><Input type="date" value={form.startDate || ""} onChange={(event) => update("startDate", event.target.value)} /></Field><Field label="Ngày kết thúc dự kiến"><Input type="date" min={form.startDate || undefined} value={form.endDate || ""} onChange={(event) => update("endDate", event.target.value)} /></Field></>}</div>}
    {!hasAvailableTestBasis ? <div className="mt-5 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/20 dark:text-amber-100">Chưa có test basis được xác nhận. Hãy Baseline Requirement, xác nhận User Story hoặc duyệt Use Case trước.</div> : <>
      <section aria-labelledby="test-plan-basis-heading" className="mt-5 rounded-xl border border-indigo-200 bg-indigo-50/60 p-4 dark:border-indigo-900 dark:bg-indigo-950/25">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <h3 id="test-plan-basis-heading" className="text-base font-semibold text-indigo-950 dark:text-indigo-100">Phạm vi Test Basis</h3>
          <p className="rounded-full bg-indigo-100 px-3 py-1 text-sm font-bold tabular-nums text-indigo-800 dark:bg-indigo-900/60 dark:text-indigo-200">
            {selectedRequirements.length + selectedStories.length + selectedUseCases.length}/{approvedRequirements.length + approvedStories.length + approvedUseCases.length} tài liệu đã chọn
          </p>
        </div>
        <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">Chọn tài liệu dùng để thiết kế Test Case. Kiểm tra và gửi duyệt bản nháp trước khi phân nhóm trong tab Tổ chức Test Suite.</p>
        <div className="mt-3 grid gap-2">
          <TestBasisScopeGroup
            kind="requirements"
            items={approvedRequirements}
            selectedIds={selectedRequirements.map((item) => item._id)}
            onToggle={(id) => toggleBasis("requirements", id)}
            onSelectAll={() => selectAllBasis("requirements")}
            onClear={() => clearBasis("requirements", approvedRequirements)}
          />
          <TestBasisScopeGroup
            kind="stories"
            items={approvedStories}
            selectedIds={selectedStories.map((item) => item._id)}
            onToggle={(id) => toggleBasis("stories", id)}
            onSelectAll={() => selectAllBasis("stories")}
            onClear={() => clearBasis("stories", approvedStories)}
          />
          <TestBasisScopeGroup
            kind="useCases"
            items={approvedUseCases}
            selectedIds={selectedUseCases.map((item) => item._id)}
            onToggle={(id) => toggleBasis("useCases", id)}
            onSelectAll={() => selectAllBasis("useCases")}
            onClear={() => clearBasis("useCases", approvedUseCases)}
          />
        </div>
      </section>
      {!hasTestBasis && <div className="mt-4 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-900 dark:bg-amber-950/20 dark:text-amber-100">Hãy chọn ít nhất một Requirement, User Story hoặc Use Case để tạo Test Plan.</div>}
      <section aria-labelledby="test-plan-actions-heading" className="mt-4 rounded-xl border border-violet-200 bg-violet-50 p-4 dark:border-slate-700 dark:bg-slate-900/60">
        <h3 id="test-plan-actions-heading" className="text-base font-semibold">Cách tạo Test Plan</h3>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">AI sẽ xử lý theo nhóm chức năng. Bản nháp sẽ hiển thị số nguồn đã truy vết và các mục còn chờ QA.</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button type="button" onClick={() => suggest.mutate()} disabled={suggest.isPending || !hasTestBasis}>
            <Sparkles aria-hidden="true" className="h-4 w-4" />
            {suggest.isPending ? `Đang xử lý ${sourceCount} nguồn…` : hasTestBasis ? `AI tạo từ ${sourceCount} nguồn` : "AI tạo từ Test Basis"}
          </Button>
          <Button
            type="button"
            variant="outline"
            aria-expanded={screen === "import"}
            className={screen === "import" ? "border-violet-500 bg-violet-50 text-violet-800 dark:bg-violet-950/40 dark:text-violet-200" : undefined}
            onClick={() => { generationRequest.current?.abort(); setGenerationError(""); setScreen("import"); }}
          >
            <FileUp aria-hidden="true" className="h-4 w-4" />
            Nhập tài liệu có sẵn
          </Button>
          <Button
            type="button"
            variant="outline"
            aria-haspopup="dialog"
            onClick={() => {
              generationRequest.current?.abort();
              setGenerationError("");
              setPlanOrigin("Manual");
              setImportReport(null);
              setImportSource(null);
              setImportNeedsDraftSave(false);
              setScreen("full");
            }}
          >
            <FileCheck2 aria-hidden="true" className="h-4 w-4" />
            Tự soạn / chỉnh sửa
          </Button>
        </div>
      </section>
      {screen === "import" && <div className="mt-4 rounded-xl border border-violet-200 bg-violet-50/40 p-4 dark:border-violet-900 dark:bg-violet-950/20"><div><p className="text-sm font-semibold">Cách áp dụng tài liệu</p><p className="mt-1 text-xs text-slate-500">Hệ thống chỉ tạo bản nháp để đối chiếu, không kế thừa trạng thái duyệt và không ghi đè âm thầm.</p></div><div className="mt-3 grid gap-2 sm:grid-cols-3">{[["new", "Tạo Test Plan mới"], ["merge", "Hợp nhất vào bản nháp"], ["replace", "Thay thế bản nháp"]].map(([value, label]) => <button type="button" key={value} onClick={() => setImportMode(value)} className={`rounded-lg border px-3 py-2 text-left text-xs font-semibold ${importMode === value ? "border-violet-400 bg-white text-violet-700 ring-1 ring-violet-200 dark:bg-slate-900" : "border-slate-200 bg-white/60 text-slate-600 dark:border-slate-700 dark:bg-slate-900/50"}`}>{label}</button>)}</div><div className="mt-4 grid gap-3 lg:grid-cols-2"><div className="rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-900"><p className="text-xs font-semibold">Từ Thư viện Test Plan</p><div className="mt-2 flex gap-2"><Select value={libraryPlanId} onChange={(event) => setLibraryPlanId(event.target.value)}><option value="">Chọn Test Plan đã lưu…</option>{items.map((item) => <option key={item._id} value={item._id}>{item.name} · {item.approvalStatus}</option>)}</Select><Button variant="outline" disabled={!libraryPlanId} onClick={importFromLibrary}>Sử dụng</Button></div></div><div className="rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-900"><p className="text-xs font-semibold">Tải tài liệu lên</p><p className="mt-1 text-[11px] text-slate-500">Tối đa 10 MB · PDF, DOC, DOCX hoặc XLSX.</p><Button className="mt-2" variant="outline" disabled={importDocument.isPending} onClick={() => planImportInputRef.current?.click()}><FileUp className="h-4 w-4" />{importDocument.isPending ? "Đang trích xuất…" : "Chọn tài liệu"}</Button><input ref={planImportInputRef} className="hidden" type="file" accept=".pdf,.doc,.docx,.xlsx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={(event) => { const file = event.target.files?.[0]; if (file) importDocument.mutate({ file, supplement: false, mode: importMode }); event.target.value = ""; }} /></div></div></div>}
      {screen !== "supplement" && screen !== "preview" && screen !== "full" && importProgress}
      {suggest.isPending && <div role="status" className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-violet-200 bg-violet-50 p-4 text-sm dark:border-violet-900 dark:bg-violet-950/30"><p>Đang chờ AI tạo bản nháp. Bạn có thể hủy để tự soạn; kết quả sẽ hiển thị ở phần tóm tắt khi hoàn tất.</p><Button variant="outline" onClick={() => generationRequest.current?.abort()}>Hủy tạo AI</Button></div>}{generationError && <div role="alert" className="mt-4 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800 dark:border-red-900 dark:bg-red-950/20 dark:text-red-200"><p>{generationError}</p><p className="mt-1">Bấm nút tạo bằng AI để thử lại hoặc chọn Tự soạn / chỉnh sửa. Nội dung đang nhập vẫn được giữ.</p></div>}{screen === "edit" && !suggest.isPending && <div className="mt-5 rounded-xl border border-slate-200 p-4 dark:border-slate-700"><div className="grid gap-4 md:grid-cols-2"><Field label="Tên Feature Test Plan"><Input value={form.name} onChange={(e) => update("name", e.target.value)} placeholder="Feature Test Plan · Nộp bài tập lớn" /></Field><Field label="Môi trường"><Input value={form.environment} onChange={(e) => update("environment", e.target.value)} placeholder="Staging · Chrome" /></Field><Field label="Mục tiêu · mỗi dòng một mục"><Textarea rows={3} value={form.objectives} onChange={(e) => update("objectives", e.target.value)} /></Field><Field label="Phạm vi kiểm thử"><Textarea rows={3} value={form.scope} onChange={(e) => update("scope", e.target.value)} /></Field></div><details className="mt-4"><summary className="cursor-pointer text-xs font-semibold text-violet-700 dark:text-violet-300">Mở nội dung chi tiết khi cần</summary><div className="mt-4 grid gap-4 md:grid-cols-2"><Field label="Hạng mục kiểm thử"><Textarea rows={3} value={form.testItems} onChange={(e) => update("testItems", e.target.value)} /></Field><Field label="Ngoài phạm vi"><Textarea rows={3} value={form.outOfScope} onChange={(e) => update("outOfScope", e.target.value)} /></Field><Field label="Chiến lược"><Textarea rows={3} value={form.strategy} onChange={(e) => update("strategy", e.target.value)} /></Field><Field label="Dữ liệu kiểm thử"><Textarea rows={3} value={form.data} onChange={(e) => update("data", e.target.value)} /></Field><Field label="Tiêu chí bắt đầu"><Textarea rows={3} value={form.entryCriteria} onChange={(e) => update("entryCriteria", e.target.value)} /></Field><Field label="Tiêu chí kết thúc"><Textarea rows={3} value={form.exitCriteria} onChange={(e) => update("exitCriteria", e.target.value)} /></Field><Field label="Rủi ro | giảm thiểu | phụ trách"><Textarea rows={3} value={form.risks} onChange={(e) => update("risks", e.target.value)} /></Field><Field label="Deliverables"><Textarea rows={3} value={form.deliverables} onChange={(e) => update("deliverables", e.target.value)} /></Field></div></details><div className="mt-4 flex justify-end"><Button disabled={!form.name || !form.scope} onClick={() => setScreen("preview")}>Xem bản tóm tắt</Button></div></div>}
      </>}
    {screen === "preview" && <div className="mt-5">
      <section ref={reviewSectionRef} tabIndex={-1} aria-labelledby="plan-submit-heading" className="scroll-mt-24 rounded-xl border border-indigo-200 bg-indigo-50 p-4 outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 dark:border-indigo-900 dark:bg-indigo-950/35 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h3 id="plan-submit-heading" className="text-lg font-bold text-indigo-950 dark:text-indigo-100">Gửi QA duyệt Test Plan</h3>
            <p className="mt-1 break-words text-sm text-indigo-900 dark:text-indigo-200">{preview.name || "Test Plan chưa đặt tên"}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" onClick={() => setScreen("full")}>Chỉnh sửa</Button>
            <Button type="button" variant="outline" disabled={create.isPending || importDocument.isPending || !form.name.trim() || generationScopeChanged} onClick={() => create.mutate(false)}>Lưu bản nháp</Button>
            <Button type="button" disabled={create.isPending || importDocument.isPending || reviewBlockers.length > 0} onClick={() => create.mutate(true)}>Gửi QA duyệt</Button>
          </div>
        </div>
        {reviewBlockers.length > 0 && <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-amber-900 dark:text-amber-200">{reviewBlockers.map((message) => <li key={message}>{message}</li>)}</ul>}
        {create.isPending && <p role="status" className="mt-3 text-sm">Đang lưu Test Plan…</p>}
        {create.isError && <p role="alert" className="mt-3 text-sm text-rose-800 dark:text-rose-200">{create.error.message}</p>}
        {importSource && <p className="mt-2 text-xs text-indigo-800 dark:text-indigo-300">Tài liệu đã nhập · {importSource.fileName || (importSource.sourceType === "Library" ? "Thư viện Test Plan" : "Tài liệu tải lên")}</p>}
      </section>
      <div className="mt-4">{summary(preview)}</div>{generationReport && <TestPlanGenerationReport reportRef={reportRef} report={generationReport} sourceDocuments={sourceDocuments} missing={missingRequiredFields} scopeChanged={generationScopeChanged} onDecision={(kind, index, change) => setGenerationReport((current) => ({ ...current, [kind]: current[kind].map((entry, position) => position === index ? { ...entry, ...change } : entry) }))} />}<TestPlanMissingFields feedback={importProgress || supplementFeedback} missing={missingRequiredFields} form={form} update={update} importing={importDocument.isPending} onUpload={() => supplementPlanInputRef.current?.click()} onEdit={() => setScreen("full")} />
      {Boolean(importReport?.missingFields?.length || importReport?.conflicts?.length) && <div className="mt-4 grid gap-3 md:grid-cols-2"><div className={`rounded-lg border p-3 text-xs ${importReport.missingFields?.length ? "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-900 dark:bg-amber-950/20 dark:text-amber-100" : "border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/20 dark:text-emerald-100"}`}><p className="font-semibold">Kết quả trích xuất tài liệu</p><p className="mt-1">{importReport.missingFields?.length ? `Tài liệu chưa cung cấp: ${importReport.missingFields.map((item) => item.label).join(", ")}` : "Tài liệu đã cung cấp đủ các trường cốt lõi có thể trích xuất."}</p></div><div className={`rounded-lg border p-3 text-xs ${importReport.conflicts?.length ? "border-rose-300 bg-rose-50 text-rose-900 dark:border-rose-900 dark:bg-rose-950/20 dark:text-rose-100" : "border-sky-300 bg-sky-50 text-sky-900 dark:border-sky-900 dark:bg-sky-950/20 dark:text-sky-100"}`}><p className="font-semibold">Đối chiếu và xung đột</p>{importReport.conflicts?.length ? <ul className="mt-1 list-disc space-y-1 pl-4">{importReport.conflicts.map((item) => <li key={item}>{item}</li>)}</ul> : <p className="mt-1">Chưa phát hiện xung đột rõ ràng; QA vẫn cần rà soát với Test Basis.</p>}</div></div>}
      <details className="mt-4 rounded-lg border border-indigo-200 bg-indigo-50 p-3 dark:border-slate-700 dark:bg-slate-950/30"><summary className="cursor-pointer text-xs font-semibold">Bản in A4 / file xuất <span className="ml-2 font-normal text-emerald-700">Cập nhật tức thời theo dữ liệu đang nhập</span></summary><TestPlanDocument plan={preview} project={activeProject} isDraft onEdit={() => setScreen("full")} /></details>
    </div>}
    {!!items.length && <div className="mt-7 border-t border-slate-200 pt-5 dark:border-slate-700"><div className="flex flex-wrap items-start justify-between gap-3"><div><p className="font-semibold">Test Plan đã lưu</p><p className="mt-1 text-xs text-slate-500">Hiển thị 5 mục cập nhật gần nhất; quản lý toàn bộ trong Thư viện tài liệu.</p></div><Button asChild><Link to={planLibraryUrl}>Mở Thư viện Test Plan <ArrowRight className="h-4 w-4" /></Link></Button></div><div className="mt-4 grid gap-3 sm:grid-cols-3"><div className="rounded-xl border border-slate-200 p-4 dark:border-slate-700"><p className="text-2xl font-bold">{items.length}</p><p className="mt-1 text-xs text-slate-500">Tổng Test Plan</p></div><div className="rounded-xl border border-amber-300 bg-amber-50/60 p-4 dark:border-amber-900 dark:bg-amber-950/20"><p className="text-2xl font-bold text-amber-700 dark:text-amber-300">{pendingPlanCount}</p><p className="mt-1 text-xs text-amber-700 dark:text-amber-300">Đang chờ duyệt</p></div><div className="rounded-xl border border-emerald-300 bg-emerald-50/60 p-4 dark:border-emerald-900 dark:bg-emerald-950/20"><p className="text-2xl font-bold text-emerald-700 dark:text-emerald-300">{approvedPlanCount}</p><p className="mt-1 text-xs text-emerald-700 dark:text-emerald-300">Đã duyệt</p></div></div><div className="mt-3 space-y-3">{recentPlans.map((item) => (
      <div key={item._id} className="rounded-xl border border-indigo-200 bg-indigo-50/50 dark:border-indigo-900 dark:bg-slate-900">
        <details className="p-4">
          <summary className="cursor-pointer list-none"><div className="flex flex-wrap items-center justify-between gap-2"><div><Badge tone={statusTone[item.approvalStatus] || "slate"}>{item.approvalStatus}</Badge><p className="mt-2 text-sm font-semibold">{item.name}</p></div><span className="text-xs font-semibold text-violet-700 dark:text-violet-300">Xem chi tiết</span></div><div className="mt-3">{summary(item)}</div></summary>
          <div className="mt-4 border-t pt-4 dark:border-slate-700"><TestPlanDocument plan={item} project={activeProject} approving={approve.isPending} onEdit={() => editSavedPlan(item)} onSupplement={() => supplementSavedPlan(item)} onApprove={() => { const reviewNote = window.prompt("Ghi chú duyệt; nếu tự duyệt hãy nêu lý do Project không có QA khác (tối thiểu 10 ký tự):"); if (reviewNote?.trim()) approve.mutate({ id: item._id, reviewNote: reviewNote.trim() }); }} /></div>
        </details>
        {["Draft", "Rejected"].includes(item.approvalStatus) && (
          <div className="flex justify-end border-t border-indigo-100 bg-indigo-50/60 px-4 py-3 dark:border-indigo-900 dark:bg-indigo-950/30">
            <Button type="button" disabled={create.isPending || importDocument.isPending || suggest.isPending} onClick={() => reviewSavedPlan(item)}>
              <ClipboardCheck aria-hidden="true" className="h-4 w-4" />
              Mở bước gửi duyệt
            </Button>
          </div>
        )}
      </div>
    ))}</div></div>}
  </Card>;
}

function AgileHandoffStep({ project, plan, cases, setActiveStep }) {
  const cycles = useQuery({
    queryKey: ["cycles", project],
    queryFn: () => agileApi.cycles(project),
    enabled: Boolean(project),
  });
  const approvedCases = cases.filter((item) => item.status === "Approved");
  const activeCycle = (cycles.data || []).find(
    (item) => item.status === "Active",
  );
  const boardCycle =
    activeCycle ||
    (cycles.data || []).find((item) =>
      ["Planning", "Planned"].includes(item.status),
    ) ||
    (cycles.data || [])[0];
  const boardLink = `/board?project=${project}${boardCycle?._id ? `&cycle=${boardCycle._id}` : ""}`;
  if (!plan)
    return (
      <Blocked
        title="Cần hoàn tất tài liệu trước"
        description="Chỉ chuyển sang lập Sprint sau khi Test Plan được duyệt. Điều này giữ Backlog không lẫn tài liệu nháp."
        onClick={() => setActiveStep("plan")}
      />
    );
  if (!approvedCases.length)
    return (
      <Blocked
        title="Cần Test Case được QA duyệt"
        description="Feature Test Plan đã duyệt nhưng chưa có Test Case sẵn sàng. Hãy sinh và gửi duyệt ít nhất một Test Case trước khi lập Backlog hoặc Cycle."
        onClick={() => setActiveStep("review")}
      />
    );
  return (
    <Card className="p-5">
      <SectionTitle
        title="Bàn giao sang Agile / Scrum"
        description="Tài liệu đã hoàn tất. Từ đây, lập kế hoạch theo tuần bằng cách đưa từng Test Case đã duyệt vào Cycle trên Test Board."
      />
      <div className="mt-5 grid gap-3 sm:grid-cols-3">
        <div className="rounded-xl bg-violet-50 p-4 dark:bg-violet-950/30">
          <p className="text-2xl font-bold text-violet-800 dark:text-violet-200">
            {approvedCases.length}
          </p>
          <p className="mt-1 text-xs font-semibold text-violet-700 dark:text-violet-300">
            Test Case đã duyệt
          </p>
        </div>
        <div className="rounded-xl bg-sky-50 p-4 dark:bg-sky-950/30">
          <p className="truncate text-sm font-bold text-sky-900 dark:text-sky-100">
            {activeCycle?.name || boardCycle?.name || "Chưa có Cycle"}
          </p>
          <p className="mt-1 text-xs font-semibold text-sky-700 dark:text-sky-300">
            {activeCycle
              ? "Cycle đang thực hiện"
              : boardCycle
                ? "Cycle đang lập kế hoạch"
                : "Cycle đang thực hiện"}
          </p>
        </div>
        <div className="rounded-xl bg-emerald-50 p-4 dark:bg-emerald-950/30">
          <p className="text-2xl font-bold text-emerald-800 dark:text-emerald-200">
            {cycles.data?.length || 0}
          </p>
          <p className="mt-1 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
            Cycle đã tạo
          </p>
        </div>
      </div>
      <ol className="mt-6 space-y-3 text-sm leading-6 text-slate-700 dark:text-slate-200">
        <li className="flex gap-3">
          <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-violet-100 text-xs font-bold text-violet-700 dark:bg-violet-950 dark:text-violet-300">
            1
          </span>
          <span>
            Tạo hoặc chọn <strong>Cycle tuần này</strong>.
          </span>
        </li>
        <li className="flex gap-3">
          <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-violet-100 text-xs font-bold text-violet-700 dark:bg-violet-950 dark:text-violet-300">
            2
          </span>
          <span>
            Mở <strong>Test Board</strong>; nếu case đã được xếp vào Cycle,
            Board sẽ tự mở đúng Cycle đó.
          </span>
        </li>
        <li className="flex gap-3">
          <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-violet-100 text-xs font-bold text-violet-700 dark:bg-violet-950 dark:text-violet-300">
            3
          </span>
          <span>
            Gán các case cần làm tuần này vào Cycle, phân công và kéo thẻ qua
            Todo → In Progress → In Review → Done.
          </span>
        </li>
      </ol>
      <div className="mt-6 flex flex-wrap justify-end gap-2 border-t border-slate-200 pt-4 dark:border-slate-700">
        <Button variant="outline" asChild>
          <Link to={`/cycles?project=${project}`}>Lập Cycle / Sprint</Link>
        </Button>
        <Button asChild>
          <Link to={boardLink}>
            Mở Test Board ({approvedCases.length} case)
          </Link>
        </Button>
        <Button variant="outline" onClick={() => setActiveStep("runtime")}>
          Tiếp tục chuẩn bị chạy <ArrowRight className="h-4 w-4" />
        </Button>
      </div>
    </Card>
  );
}
