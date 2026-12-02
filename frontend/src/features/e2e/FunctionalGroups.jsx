import { useId, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ArrowRight, Check, Layers3, Pencil, Search } from "lucide-react";
import { Button, Dialog, Input, Select, Textarea } from "@/components/ui";
import { e2eApi, testCaseApi } from "@/api/client";

const typeLabels = { Requirement: "Requirement", UseCase: "Use Case", UserStory: "User Story", TestCase: "Test Case" };
const fold = (name) => String(name || "").toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/g, "d").trim();
const idOf = (value) => String(value?._id || value || "");
export const documentGroup = (item) => item?.functionalGroup || "Chưa phân nhóm";
export const matchesFunctionalGroup = (item, group) => !group || [documentGroup(item), ...(item?.relatedFunctionalGroups || [])].some((name) => fold(name) === fold(group));

export function testBasisGroup(kind, item, requirements, useCases) {
  if (item.functionalGroup) return documentGroup(item);
  if (kind === "requirement") return item.scope?.name || item.title || "Chưa phân nhóm";
  if (kind === "usecase") return item.scope || item.name || "Chưa phân nhóm";
  const linkedUseCaseId = item.e2e?.useCase || item.e2e?.useCases?.[0];
  const linkedUseCase = useCases.find((entry) => idOf(entry) === idOf(linkedUseCaseId));
  const linkedRequirementId = item.parentRequirements?.[0] || item.e2e?.requirements?.[0];
  const linkedRequirement = requirements.find((entry) => idOf(entry) === idOf(linkedRequirementId));
  return linkedUseCase?.scope || linkedUseCase?.name || linkedRequirement?.scope?.name || item.labels?.[0] || item.title || "Chưa phân nhóm";
}

export function inheritedGroupLabels(references, lookup) {
  return [...new Set(references.flatMap((value) => {
    const item = lookup.get(idOf(value));
    return item ? [item.functionalGroup, ...(item.relatedFunctionalGroups || [])].filter(Boolean) : [];
  }))];
}

export function useFunctionalGroups(project) {
  return useQuery({
    queryKey: ["functional-groups", project],
    queryFn: () => e2eApi.functionalGroups(project),
    enabled: Boolean(project),
    staleTime: 0,
  });
}

export function FunctionalGroupInput({ groups = [], value, onChange, label = "Nhóm chức năng", className, autoFocus }) {
  const selectId = useId();
  const [custom, setCustom] = useState(false);
  const options = [...new Set([...groups, value].filter(Boolean))];
  return <div className="space-y-1.5 text-sm">
    <label htmlFor={selectId} className="block text-xs font-semibold">{label}</label>
    <Select id={selectId} className={className} autoFocus={autoFocus}
      value={custom ? "custom" : value ? `group:${value}` : ""}
      onChange={(event) => {
        const choice = event.target.value;
        setCustom(choice === "custom");
        if (choice !== "custom") onChange(choice.slice("group:".length));
      }}>
      <option value="">Chưa phân nhóm</option>
      {options.map((group) => <option key={group} value={`group:${group}`}>{group}</option>)}
      <option value="custom">Nhập tên nhóm mới…</option>
    </Select>
    {custom && <label className="block text-xs font-semibold">
      Tên nhóm mới
      <Input className={className} maxLength={120} value={value || ""} autoFocus
        placeholder="Nhập tên nhóm mới" onChange={(event) => onChange(event.target.value)} />
    </label>}
  </div>;
}

export function ProjectFunctionalGroupInput({ project, ...props }) {
  const { data } = useFunctionalGroups(project);
  return <FunctionalGroupInput groups={data?.groups} {...props} />;
}

export function FunctionalGroupFilter({ groups = [], value, onChange, className = "w-full sm:w-56" }) {
  return <Select aria-label="Nhóm chức năng" className={className} value={value} onChange={(event) => onChange(event.target.value)}>
    <option value="">Tất cả nhóm chức năng</option>
    {groups.map((group) => <option key={group}>{group}</option>)}
    <option>Chưa phân nhóm</option>
  </Select>;
}

export function FunctionalDocumentList({ items, children, pageSize = 12, itemLabel = "tài liệu" }) {
  const groupFilterId = useId();
  const [group, setGroup] = useState("");
  const [page, setPage] = useState(0);
  const counts = new Map();
  for (const item of items) {
    const names = new Map([documentGroup(item), ...(item.relatedFunctionalGroups || [])].filter(Boolean).map((name) => [fold(name), name]));
    for (const [key, name] of names) {
      const entry = counts.get(key) || { name, count: 0 };
      entry.count += 1;
      counts.set(key, entry);
    }
  }
  const groups = [...counts.values()].sort((a, b) => a.name.localeCompare(b.name, "vi"));
  const active = counts.get(fold(group))?.name || "";
  const filtered = items.filter((item) => matchesFunctionalGroup(item, active));
  const pageCount = Math.ceil(filtered.length / pageSize);
  const pageIndex = Math.min(page, Math.max(0, pageCount - 1));
  return <div className="mt-4 space-y-3">
    <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex min-w-0 flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-3">
        <label htmlFor={groupFilterId} className="shrink-0 text-xs font-semibold text-slate-700 dark:text-slate-200">
          Nhóm chức năng
        </label>
        <Select id={groupFilterId} value={active} className="h-9 min-w-0 truncate sm:w-80"
          onChange={(event) => { setGroup(event.target.value); setPage(0); }}>
          <option value="">Tất cả nhóm ({items.length})</option>
          {groups.map(({ name, count }) => <option key={name} value={name}>{name} ({count})</option>)}
        </Select>
      </div>
      <p aria-live="polite" className="shrink-0 text-xs tabular-nums text-slate-600 dark:text-slate-300">
        {active ? `${filtered.length} / ${items.length} ${itemLabel}` : `${items.length} ${itemLabel}`}
      </p>
    </div>
    {children(filtered.slice(pageIndex * pageSize, (pageIndex + 1) * pageSize), filtered)}
    {pageCount > 1 && <nav aria-label={`Phân trang ${itemLabel}`} className="flex flex-wrap items-center justify-end gap-2 text-xs text-slate-500 dark:text-slate-300">
      <span aria-live="polite">{pageIndex * pageSize + 1}–{Math.min((pageIndex + 1) * pageSize, filtered.length)} / {filtered.length} · Trang {pageIndex + 1}/{pageCount}</span>
      <Button size="sm" variant="outline" disabled={!pageIndex} onClick={() => setPage(pageIndex - 1)}>Trước</Button>
      <Button size="sm" variant="outline" disabled={pageIndex + 1 >= pageCount} onClick={() => setPage(pageIndex + 1)}>Tiếp</Button>
    </nav>}
  </div>;
}

const reviewGroupColors = [
  "border-blue-200 bg-blue-100 text-blue-950 dark:border-blue-800 dark:bg-blue-950 dark:text-blue-100",
  "border-fuchsia-200 bg-fuchsia-100 text-fuchsia-950 dark:border-fuchsia-800 dark:bg-fuchsia-950 dark:text-fuchsia-100",
  "border-teal-200 bg-teal-100 text-teal-950 dark:border-teal-800 dark:bg-teal-950 dark:text-teal-100",
  "border-amber-200 bg-amber-100 text-amber-950 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100",
  "border-rose-200 bg-rose-100 text-rose-950 dark:border-rose-800 dark:bg-rose-950 dark:text-rose-100",
  "border-violet-200 bg-violet-100 text-violet-950 dark:border-violet-800 dark:bg-violet-950 dark:text-violet-100",
];

function ReviewGroupBadge({ name, proposed }) {
  const colorIndex = Array.from(fold(name)).reduce((hash, letter) => Math.imul(hash, 31) + letter.charCodeAt(0) | 0, 0);
  const colors = name ? reviewGroupColors[Math.abs(colorIndex) % reviewGroupColors.length] : "border-slate-300 bg-slate-200 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200";
  return <span className={`inline-flex max-w-full items-center gap-1.5 rounded-lg border px-2.5 py-1.5 font-semibold ${colors}`}>
    {proposed ? <span className="sr-only">Nhóm đề xuất </span> : <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-current" />}
    <span className="min-w-0 break-words">{name || "Chưa phân nhóm"}</span>
  </span>;
}

export function FunctionalGroupReview({ project, ids, onSaved }) {
  const [open, setOpen] = useState(Boolean(ids?.length));
  const [selected, setSelected] = useState([]);
  const [edits, setEdits] = useState({});
  const [editingId, setEditingId] = useState(null);
  const [bulkGroup, setBulkGroup] = useState("");
  const [search, setSearch] = useState("");
  const [type, setType] = useState("");
  const [group, setGroup] = useState("");
  const [page, setPage] = useState(0);
  const qc = useQueryClient();
  const { data, isPending, error } = useFunctionalGroups(open ? project : "");
  const visible = (data?.assignments || []).filter((row) =>
    (!ids?.length || ids.includes(row.id)) && (!type || type === row.type)
    && (!group || matchesFunctionalGroup(row, group))
    && (!search || fold([row.title, row.code, row.functionalGroup].join(" ")).includes(fold(search))));
  const pageCount = Math.max(1, Math.ceil(visible.length / 20));
  const pageIndex = Math.min(page, pageCount - 1);
  const pageRows = visible.slice(pageIndex * 20, pageIndex * 20 + 20);
  const selectedIds = new Set(selected);
  const targetGroup = (row) => (edits[row.id] ?? row.functionalGroup ?? "").trim();
  const hasGroupChange = (row) => targetGroup(row) !== (row.current || "");
  const pendingAssignments = (data?.assignments || [])
    .filter((row) => selectedIds.has(row.id) && hasGroupChange(row))
    .map((row) => ({ id: row.id, type: row.type, functionalGroup: targetGroup(row) }));
  const bulkGroupPending = selected.length > 0 && Boolean(bulkGroup.trim());
  const allVisibleSelected = visible.length > 0 && visible.every((row) => selectedIds.has(row.id));
  const toggleSelection = (id, checked) => setSelected((current) => checked ? [...new Set([...current, id])] : current.filter((itemId) => itemId !== id));
  const update = useMutation({
    mutationFn: () => e2eApi.updateFunctionalGroups(project, pendingAssignments),
    onSuccess: async (result) => {
      const changed = Object.values(result).reduce((sum, item) => sum + item.changed, 0);
      const skipped = Object.values(result).reduce((sum, item) => sum + item.skipped, 0);
      await qc.invalidateQueries({ queryKey: ["functional-groups", project] });
      for (const key of ["e2e-requirements", "use-cases", "e2e-stories", "e2e-cases", "document-library-stories", "document-library-cases"]) {
        qc.invalidateQueries({ queryKey: [key] });
      }
      if (skipped) toast.warning(`Đã lưu ${changed} mục. ${skipped} mục đã thay đổi trong lúc lưu.`);
      else if (changed) toast.success(`Đã lưu nhóm cho ${changed} tài liệu.`);
      else toast.info("Không có tài liệu nào được đổi nhóm. Nhóm đích trùng với nhóm đang dùng.");
      setEdits({}); setSelected([]); setEditingId(null); setBulkGroup(""); onSaved?.();
    },
    onError: (failure) => toast.error(failure.message),
  });
  return <>
    <Button type="button" variant="outline" className="border-violet-200 bg-violet-50 text-violet-800 hover:bg-violet-100 dark:border-violet-800 dark:bg-violet-950/40 dark:text-violet-200" disabled={!project} onClick={() => setOpen(true)}>
      <Layers3 aria-hidden="true" className="h-4 w-4" />{ids?.length ? "Rà soát nhóm tài liệu vừa nhập" : "Rà soát nhóm chức năng"}
    </Button>
    <Dialog open={open} onOpenChange={setOpen}
      title={<span className="flex items-center gap-2.5"><Layers3 aria-hidden="true" className="h-5 w-5 shrink-0 text-cyan-300" />Rà soát nhóm chức năng</span>}
      description="Kiểm tra nhóm của tài liệu và chọn những thay đổi cần lưu."
      className="max-w-5xl border-indigo-300 bg-indigo-50 p-0 dark:border-indigo-800 dark:bg-slate-950"
      headerClassName="bg-gradient-to-r from-indigo-950 via-indigo-900 to-violet-800 px-5 py-5 pr-14 text-white sm:px-6 sm:pr-16"
      descriptionClassName="mt-2 text-indigo-100 dark:text-indigo-100"
      closeClassName="bg-white/15 text-white hover:bg-white/25 hover:text-white dark:hover:bg-white/25"
      bodyClassName="mt-0 p-3 sm:p-5">
      <div className="space-y-3">
        <div className="grid gap-2 rounded-xl border border-indigo-400 bg-indigo-700 p-3 sm:grid-cols-[minmax(0,1.3fr)_minmax(0,0.8fr)_minmax(0,1fr)] dark:border-indigo-700 dark:bg-indigo-950">
          <div className="relative">
            <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-indigo-700 dark:text-indigo-300" />
            <Input className="border-indigo-200 bg-indigo-100 pl-9 text-indigo-950 placeholder:text-indigo-700 dark:border-indigo-700 dark:bg-indigo-900" aria-label="Tìm tài liệu" placeholder="Tìm mã hoặc tiêu đề" value={search} onChange={(event) => { setSearch(event.target.value); setPage(0); }} />
          </div>
          <Select className="min-w-0 border-indigo-200 bg-indigo-100 text-indigo-950 dark:border-indigo-700 dark:bg-indigo-900" aria-label="Loại tài liệu" value={type} onChange={(event) => { setType(event.target.value); setPage(0); }}>
            <option value="">Tất cả loại tài liệu</option>{Object.entries(typeLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </Select>
          <FunctionalGroupFilter className="min-w-0 border-indigo-200 bg-indigo-100 text-indigo-950 dark:border-indigo-700 dark:bg-indigo-900" groups={data?.groups} value={group} onChange={(value) => { setGroup(value); setPage(0); }} />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p aria-live="polite" className="flex items-center gap-2 text-sm font-medium text-indigo-900 dark:text-indigo-200"><strong className="rounded-lg bg-indigo-700 px-2.5 py-1 text-white tabular-nums">{visible.length}</strong> tài liệu khớp bộ lọc</p>
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="outline" size="sm" className="border-indigo-200 bg-indigo-100 text-indigo-800 hover:bg-indigo-200 dark:border-indigo-800 dark:bg-indigo-950 dark:text-indigo-200" disabled={!visible.length} onClick={() => {
              const visibleIds = new Set(visible.map((row) => row.id));
              setSelected((current) => allVisibleSelected ? current.filter((id) => !visibleIds.has(id)) : [...new Set([...current, ...visibleIds])]);
            }}>{allVisibleSelected ? "Bỏ chọn kết quả lọc" : `Chọn ${visible.length} kết quả lọc`}</Button>
            {selected.length > 0 && <Button type="button" variant="ghost" size="sm" onClick={() => setSelected([])}>Bỏ chọn tất cả</Button>}
          </div>
        </div>
        {selected.length > 0 && <div className="grid items-end gap-x-4 gap-y-3 rounded-xl border border-violet-300 bg-violet-200 p-3 text-violet-950 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] dark:border-violet-700 dark:bg-violet-950 dark:text-violet-100">
          <div className="sm:self-center">
            <p className="text-sm font-semibold text-violet-950 dark:text-violet-200">Đổi nhóm hàng loạt</p>
            <p className="mt-0.5 text-xs text-violet-800 dark:text-violet-300">Dùng cùng một nhóm cho {selected.length} tài liệu đã chọn.</p>
          </div>
          <FunctionalGroupInput className="border-violet-400 bg-violet-50 text-violet-950 placeholder:text-violet-700 dark:border-violet-700 dark:bg-violet-900" groups={data?.groups} label="Nhóm đích" value={bulkGroup} onChange={setBulkGroup} />
          <Button type="button" className="bg-violet-800 hover:bg-violet-900" disabled={!bulkGroup.trim() || update.isPending} onClick={() => {
            setEdits((current) => ({ ...current, ...Object.fromEntries(selected.map((id) => [id, bulkGroup.trim()])) }));
            setEditingId(null);
            setBulkGroup("");
          }}>Đổi nhóm trong bản xem trước</Button>
        </div>}
        {error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700 dark:bg-rose-950 dark:text-rose-200">{error.message}</p>}
        {isPending && open && <p className="text-sm text-slate-500">Đang lấy đề xuất phân nhóm…</p>}
        {pageRows.length > 0 && <ul aria-label="Tài liệu cần rà soát" className="max-h-[min(24rem,42vh)] divide-y divide-indigo-200 overflow-auto rounded-xl border border-indigo-200 bg-indigo-50 dark:divide-indigo-900 dark:border-indigo-900 dark:bg-slate-900">
          {pageRows.map((row) => {
            const checked = selectedIds.has(row.id);
            const target = targetGroup(row);
            const changed = hasGroupChange(row);
            return <li key={row.id} className={`grid items-center gap-x-4 gap-y-2 border-l-4 px-3 py-3 transition-colors sm:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)_auto] ${checked ? "border-l-violet-600 bg-violet-200 dark:border-l-violet-400 dark:bg-violet-950" : "border-l-transparent even:bg-indigo-100/60 hover:bg-indigo-100 dark:even:bg-indigo-950/30 dark:hover:bg-indigo-950"}`}>
              <label className="flex min-w-0 items-center gap-3 text-sm">
                <input type="checkbox" className="h-4 w-4 shrink-0 accent-violet-600" checked={checked} onChange={(event) => toggleSelection(row.id, event.target.checked)} />
                <span className="min-w-0">
                  <span className="block text-xs font-semibold text-indigo-700 dark:text-indigo-300">{[row.code, typeLabels[row.type]].filter(Boolean).join(" · ")}</span>
                  <strong className="mt-0.5 block break-words text-indigo-950 dark:text-indigo-50">{row.title}</strong>
                </span>
              </label>
              <div className="min-w-0 pl-7 sm:pl-0">
                <span className="block text-xs font-medium text-indigo-800 dark:text-indigo-300">{changed ? "Hiện tại → Nhóm đề xuất" : "Nhóm đang dùng"}</span>
                <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs">
                  <ReviewGroupBadge name={row.current} />
                  {changed && <><ArrowRight aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-violet-700 dark:text-violet-300" /><ReviewGroupBadge name={target} proposed /></>}
                </div>
                {row.relatedFunctionalGroups?.length > 0 && <p className="mt-1 break-words text-xs text-slate-500 dark:text-slate-400">Liên quan {row.relatedFunctionalGroups.join(", ")}</p>}
              </div>
              <Button type="button" variant="outline" size="sm" className="justify-self-start border-indigo-200 bg-indigo-100 text-indigo-800 hover:bg-indigo-200 dark:border-indigo-800 dark:bg-indigo-950 dark:text-indigo-200" aria-expanded={editingId === row.id} aria-label={editingId === row.id ? `Xong chỉnh nhóm cho ${row.title}` : `Đổi nhóm cho ${row.title}`} onClick={() => setEditingId(editingId === row.id ? null : row.id)}>
                {editingId === row.id ? <><Check aria-hidden="true" className="h-4 w-4" />Xong</> : <><Pencil aria-hidden="true" className="h-4 w-4" />Đổi nhóm</>}
              </Button>
              {editingId === row.id && <div className="pl-7 sm:col-start-2 sm:col-span-2 sm:pl-0">
                <FunctionalGroupInput className="border-indigo-300 bg-indigo-100 text-indigo-950 placeholder:text-indigo-700 dark:border-indigo-700 dark:bg-indigo-950" groups={data?.groups} label="Nhóm đích" autoFocus value={edits[row.id] ?? row.functionalGroup} onChange={(value) => {
                  setEdits((current) => ({ ...current, [row.id]: value }));
                  toggleSelection(row.id, true);
                }} />
              </div>}
            </li>;
          })}
        </ul>}
        {!error && !isPending && !visible.length && <p className="rounded-lg bg-slate-100 p-4 text-sm text-slate-600 dark:bg-slate-800 dark:text-slate-300">Không có tài liệu khớp bộ lọc.</p>}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-indigo-200 bg-indigo-100 px-3 py-2.5 text-indigo-950 dark:border-indigo-900 dark:bg-indigo-950 dark:text-indigo-100">
          {pageCount > 1 && <div className="flex items-center gap-2 text-xs">
            <Button type="button" variant="outline" size="sm" className="border-indigo-300 bg-indigo-100 text-indigo-900 hover:bg-indigo-200 dark:border-indigo-700 dark:bg-indigo-900 dark:text-indigo-100" disabled={!pageIndex} onClick={() => setPage(pageIndex - 1)}>Trước</Button>
            <span>Trang {pageIndex + 1} / {pageCount}</span>
            <Button type="button" variant="outline" size="sm" className="border-indigo-300 bg-indigo-100 text-indigo-900 hover:bg-indigo-200 dark:border-indigo-700 dark:bg-indigo-900 dark:text-indigo-100" disabled={pageIndex + 1 >= pageCount} onClick={() => setPage(pageIndex + 1)}>Tiếp</Button>
          </div>}
          <div className="ml-auto flex flex-wrap items-center justify-end gap-3">
            <div aria-live="polite" className="text-xs font-semibold text-indigo-800 dark:text-indigo-200">
              <p>Đã chọn {selected.length} tài liệu · {pendingAssignments.length} thay đổi nhóm</p>
              {bulkGroupPending && <p>Bấm “Đổi nhóm trong bản xem trước” để áp dụng nhóm đích trước khi lưu.</p>}
              {!bulkGroupPending && selected.length > 0 && !pendingAssignments.length && <p>Chọn hoặc nhập nhóm đích khác với nhóm đang dùng.</p>}
              {pendingAssignments.length > 500 && <p>Lưu tối đa 500 thay đổi mỗi lần.</p>}
            </div>
            <Button type="button" className="bg-indigo-700 hover:bg-indigo-800 disabled:bg-indigo-200 disabled:text-indigo-900 disabled:opacity-100 dark:disabled:bg-indigo-900 dark:disabled:text-indigo-100" disabled={!pendingAssignments.length || pendingAssignments.length > 500 || bulkGroupPending || update.isPending} onClick={() => update.mutate()}>{update.isPending ? "Đang lưu…" : "Lưu thay đổi nhóm"}</Button>
          </div>
        </div>
      </div>
    </Dialog>
  </>;
}

export function ManualGroupedTestCase({ project, profile, plan, suites, sources }) {
  const [open, setOpen] = useState(false);
  const blank = () => ({ title: "", testCaseId: "", functionalGroup: "", suite: "", suiteName: "", source: "", testSteps: [{ action: "", expectedResult: "", testData: "" }] });
  const [form, setForm] = useState(blank);
  const { data } = useFunctionalGroups(open ? project : "");
  const qc = useQueryClient();
  const source = sources.find((entry) => entry.item._id === form.source);
  const suggestSuite = (group) => {
    const matchingSuite = suites.find((suite) => group && fold(suite.name) === fold(group));
    return matchingSuite ? { suite: matchingSuite._id } : group ? { suite: "new", suiteName: group.slice(0, 200) } : {};
  };
  const save = useMutation({
    mutationFn: async () => {
      const name = form.suiteName.trim();
      const savedSuite = form.suite === "new" ? await e2eApi.ensureDesignSuite(profile, { name }) : null;
      return testCaseApi.create({
      title: form.title.trim(), testCaseId: form.testCaseId.trim(), functionalGroup: form.functionalGroup, testSuite: savedSuite?._id || form.suite,
      status: "Draft", type: "Manual", generatedFrom: "Manual",
      ...(source && { primaryTestBasis: { basisType: source.type, basisId: source.item._id, title: source.item.title || source.item.name } }),
      ...(source?.type === "UserStory" && { userStory: source.item._id, linkedUserStories: [source.item._id] }),
      e2e: {
        systemProfile: profile, testPlan: plan,
        ...(source?.type === "Requirement" && { requirements: [source.item._id] }),
        ...(source?.type === "UseCase" && { useCase: source.item._id }),
      },
      testSteps: form.testSteps.map((row, index) => ({ ...row, stepNumber: index + 1, automationAction: "manual" })),
      });
    },
    onSuccess: () => {
      setForm(blank()); setOpen(false);
      qc.invalidateQueries({ queryKey: ["e2e-cases"] });
      qc.invalidateQueries({ queryKey: ["e2e-suites"] });
      qc.invalidateQueries({ queryKey: ["functional-groups", project] });
      toast.success("Đã lưu Test Case nháp.");
    },
    onError: (error) => toast.error(error.message),
  });
  const setStep = (index, key, value) => setForm((current) => ({ ...current, testSteps: current.testSteps.map((row, position) => index === position ? { ...row, [key]: value } : row) }));
  return <>
    <Button type="button" variant="outline" onClick={() => setOpen(true)}>Tự nhập Test Case</Button>
    <Dialog open={open} onOpenChange={setOpen} title="Tạo Test Case nháp" className="document-workflow-dialog max-w-2xl">
      <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); save.mutate(); }}>
        <label className="block text-sm">Tiêu đề<Input required maxLength={500} value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} /></label>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="text-sm">Test Suite<Select required value={form.suite} onChange={(event) => setForm({ ...form, suite: event.target.value })}><option value="">Chọn Test Suite</option>{suites.map((suite) => <option key={suite._id} value={suite._id}>{suite.name}</option>)}<option value="new">Tạo hoặc dùng lại theo tên</option></Select></label>
          <label className="text-sm">Tài liệu nguồn<Select value={form.source} onChange={(event) => {
            const chosen = sources.find(({ item }) => item._id === event.target.value);
            setForm({ ...form, source: event.target.value, ...(!form.suite && suggestSuite(form.functionalGroup || chosen?.item.functionalGroup)) });
          }}><option value="">Tạo độc lập</option>{sources.map(({ item, type }) => <option key={item._id} value={item._id}>{typeLabels[type]} · {item.title || item.name}</option>)}</Select></label>
        </div>
        {form.suite === "new" && <label className="block text-sm">Tên Suite<Input required maxLength={200} value={form.suiteName} onChange={(event) => setForm({ ...form, suiteName: event.target.value })} /></label>}
        <label className="block text-sm">Mã Test Case (tùy chọn)<Input maxLength={80} value={form.testCaseId} onChange={(event) => setForm({ ...form, testCaseId: event.target.value })} /></label>
        <FunctionalGroupInput groups={data?.groups} value={form.functionalGroup} onChange={(functionalGroup) => setForm({ ...form, functionalGroup, ...(!form.suite && suggestSuite(functionalGroup)) })} />
        {source && !form.functionalGroup && <p className="text-xs text-slate-500">Kế thừa nhóm từ tài liệu nguồn nếu đã có.</p>}
        <div className="max-h-72 space-y-2 overflow-auto">{form.testSteps.map((row, index) => <fieldset key={index} className="space-y-2 rounded border p-2">
          <legend className="text-xs font-semibold">Bước {index + 1}</legend>
          <Textarea aria-label={`Thao tác bước ${index + 1}`} required value={row.action} onChange={(event) => setStep(index, "action", event.target.value)} placeholder="Thao tác" />
          <Textarea aria-label={`Kết quả mong đợi bước ${index + 1}`} required value={row.expectedResult} onChange={(event) => setStep(index, "expectedResult", event.target.value)} placeholder="Kết quả mong đợi" />
          <Input aria-label={`Test Data bước ${index + 1}`} value={row.testData} onChange={(event) => setStep(index, "testData", event.target.value)} placeholder="Mô tả Test Data" />
        </fieldset>)}</div>
        <div className="flex justify-between gap-2"><Button type="button" variant="outline" disabled={form.testSteps.length >= 50} onClick={() => setForm({ ...form, testSteps: [...form.testSteps, { action: "", expectedResult: "", testData: "" }] })}>Thêm bước</Button><Button disabled={save.isPending || !form.suite}>Lưu nháp</Button></div>
      </form>
    </Dialog>
  </>;
}
