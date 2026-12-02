import { useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { FileUp } from "lucide-react";
import { toast } from "sonner";
import { e2eApi, requirementApi } from "@/api/client";
import { Button, Dialog } from "@/components/ui";

function FieldValue({ value }) {
  if (Array.isArray(value) && value.length) return <ul className="list-disc space-y-1 pl-5">{value.map((entry, index) => <li key={index}>{entry}</li>)}</ul>;
  return <p>{typeof value === "number" ? value : value || "Chưa có nội dung"}</p>;
}

export function BatchRequirementFileRevision({ profileId, documentType }) {
  return <BatchFileRevision profileId={profileId} label={documentType}
    submit={(file, selection) => e2eApi.batchRequirementSourceRevision(profileId, documentType, file, selection)} />;
}

export function BatchUserStoryFileRevision({ profileId }) {
  return <BatchFileRevision profileId={profileId} label="User Story"
    submit={(file, selection) => requirementApi.batchStorySourceRevision(profileId, file, selection)} />;
}

function BatchFileRevision({ profileId, label, submit }) {
  const isStory = label === "User Story";
  const input = useRef(null);
  const queryClient = useQueryClient();
  const [file, setFile] = useState(null);
  const [draft, setDraft] = useState(null);
  const [chosen, setChosen] = useState({});
  const blankFields = (items) => Object.fromEntries(items.map((item) => [item.id, item.changes.filter(({ fillsBlank }) => fillsBlank).map(({ field }) => field)]));
  const selection = (draft?.items || []).filter(({ id }) => chosen[id]?.length).map(({ id, token }) => ({ id, token, fields: chosen[id] }));
  const preview = useMutation({
    mutationFn: (document) => submit(document),
    onSuccess: (result) => { setDraft(result); setChosen(blankFields(result.items)); },
  });
  const commit = useMutation({
    mutationFn: () => submit(file, selection),
    onSuccess: ({ updated }) => {
      toast.success(`Đã tạo revision cho ${updated} mục.`);
      setFile(null);
      setDraft(null);
      const affected = isStory ? ["e2e-stories", "document-library-stories", "approval-user-stories", "stories"] : ["e2e-requirements"];
      affected.forEach((key) => queryClient.invalidateQueries({ queryKey: [key] }));
      queryClient.invalidateQueries({ queryKey: ["system-profiles"] });
      queryClient.invalidateQueries({ queryKey: ["functional-groups"] });
    },
  });
  return <>
    <Button type="button" disabled={!profileId} onClick={() => input.current?.click()}><FileUp className="h-4 w-4" />{isStory ? "Bổ sung User Story từ file" : "Cập nhật hàng loạt từ file"}</Button>
    <input ref={input} hidden type="file" accept=".pdf,.doc,.docx" onChange={(event) => {
      const picked = event.target.files?.[0];
      event.target.value = "";
      if (!picked) return;
      commit.reset();
      setDraft(null);
      setChosen({});
      setFile(picked);
      preview.mutate(picked);
    }} />
    <Dialog open={Boolean(file)} onOpenChange={(open) => { if (!open && !commit.isPending) setFile(null); }}
      className="max-w-4xl" title={`Đối chiếu ${label} từ file`}
      description={`ETMS chọn sẵn các trường còn trống. Mở từng mục để kiểm tra hoặc chọn thêm thay đổi. ${isStory ? "Story được cập nhật trở về bản nháp để gửi duyệt lại." : "Bản đã Baseline cần được duyệt lại sau khi tạo revision."}`}>
      <p className="break-words text-sm font-semibold text-indigo-900 dark:text-indigo-200">{file?.name}</p>
      {preview.isPending && <p role="status" className="mt-3 text-sm">Đang đối chiếu các mã {label}…</p>}
      {(preview.error || commit.error) && <p role="alert" className="mt-3 rounded-lg bg-rose-50 p-3 text-sm text-rose-800 dark:bg-rose-950 dark:text-rose-200">{(preview.error || commit.error).message}</p>}
      {draft && <>
        <div className="my-3 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-indigo-100 p-3 text-sm text-indigo-950 dark:bg-indigo-950 dark:text-indigo-100">
          <p>{draft.matched}/{draft.total} mã khớp · {draft.items.length} mục có thay đổi</p>
          <div className="flex gap-2">
            <Button type="button" size="sm" variant="outline" disabled={commit.isPending} onClick={() => setChosen(blankFields(draft.items))}>Chọn trường trống</Button>
            <Button type="button" size="sm" variant="ghost" disabled={commit.isPending} onClick={() => setChosen({})}>Bỏ chọn tất cả</Button>
          </div>
        </div>
        {!draft.items.length && <p className="text-sm">Không tìm thấy thay đổi ở các mã đã có trong đợt này.</p>}
        <div className="max-h-[45vh] space-y-2 overflow-auto">
          {draft.items.map((item) => <details key={item.id} className="rounded-lg border border-indigo-200 p-3 dark:border-indigo-800">
            <summary className="cursor-pointer text-sm font-semibold">{item.code} · {item.title}<span className="ml-2 text-xs font-medium text-indigo-700 dark:text-indigo-300">{chosen[item.id]?.length || 0}/{item.changes.length} trường được chọn</span></summary>
            <div className="mt-2 space-y-2">
              {item.changes.map(({ field, label, before, after, fillsBlank }) => <label key={field} className="block rounded-lg bg-indigo-50 p-2.5 dark:bg-indigo-950/60">
                <span className="flex items-start gap-2 text-sm font-semibold">
                  <input type="checkbox" disabled={commit.isPending} checked={chosen[item.id]?.includes(field) || false} className="mt-0.5 h-4 w-4 accent-violet-600"
                    onChange={(event) => {
                      const checked = event.target.checked;
                      setChosen((current) => {
                        const fields = current[item.id] || [];
                        return { ...current, [item.id]: checked ? [...fields, field] : fields.filter((entry) => entry !== field) };
                      });
                    }} />
                  {label}{fillsBlank && <span className="text-xs text-indigo-700 dark:text-indigo-300">· Bổ sung trường trống</span>}
                </span>
                <div className="mt-2 grid gap-2 whitespace-pre-wrap break-words text-sm sm:grid-cols-2">
                  <div className="min-w-0 rounded bg-slate-100 p-2 dark:bg-slate-800"><strong className="text-xs">Đang lưu</strong><FieldValue value={before} /></div>
                  <div className="min-w-0 rounded bg-indigo-100 p-2 dark:bg-indigo-900"><strong className="text-xs">Trong file mới</strong><FieldValue value={after} /></div>
                </div>
              </label>)}
            </div>
          </details>)}
        </div>
      </>}
      <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
        <Button type="button" variant="outline" disabled={commit.isPending} onClick={() => setFile(null)}>Đóng</Button>
        <Button type="button" disabled={!selection.length || selection.length > 500 || commit.isPending} onClick={() => commit.mutate()}>
          {commit.isPending ? "Đang lưu…" : `Tạo revision cho ${selection.length} mục`}
        </Button>
      </div>
    </Dialog>
  </>;
}

export default function RequirementFileRevision({ item, onSaved }) {
  const [file, setFile] = useState(null);
  const [draft, setDraft] = useState(null);
  const [fields, setFields] = useState([]);
  const input = useRef(null);
  const queryClient = useQueryClient();
  const preview = useMutation({
    mutationFn: (document) => e2eApi.requirementSourceRevision(item._id, document),
    onSuccess: (result) => {
      setDraft(result);
      setFields(result.changes.filter((change) => change.fillsBlank).map(({ field }) => field));
    },
  });
  const commit = useMutation({
    mutationFn: () => e2eApi.requirementSourceRevision(item._id, file, { token: draft.token, fields }),
    onSuccess: (saved) => {
      toast.success(`Đã lưu revision ${saved.revision}${saved.status === "Changed" ? " · Cần Baseline lại" : ""}.`);
      onSaved(saved);
      setFile(null);
      setDraft(null);
      queryClient.invalidateQueries({ queryKey: ["e2e-requirements"] });
      queryClient.invalidateQueries({ queryKey: ["system-profiles"] });
      queryClient.invalidateQueries({ queryKey: ["functional-groups"] });
    },
  });
  return <>
    <Button size="sm" variant="outline" disabled={item.status === "Retired"} onClick={() => input.current?.click()}><FileUp className="h-4 w-4" />Tải file mới</Button>
    <input ref={input} hidden type="file" accept=".pdf,.doc,.docx" onChange={(event) => {
      const picked = event.target.files?.[0];
      event.target.value = "";
      if (!picked) return;
      commit.reset();
      setDraft(null);
      setFields([]);
      setFile(picked);
      preview.mutate(picked);
    }} />
    <Dialog open={Boolean(file)} onOpenChange={(open) => { if (!open && !commit.isPending) setFile(null); }}
      className="max-w-3xl" title={`Đối chiếu ${item.requirementId} với file mới`}
      description="Chọn các trường cần đưa vào revision mới. ETMS gợi ý sẵn những trường hiện còn trống.">
      <p className="break-words text-sm font-semibold text-violet-800 dark:text-violet-200">{file?.name}</p>
      {preview.isPending && <p role="status" className="mt-3 text-sm">Đang đọc và đối chiếu tài liệu…</p>}
      {(preview.error || commit.error) && <p role="alert" className="mt-3 rounded-lg bg-rose-50 p-3 text-sm text-rose-800 dark:bg-rose-950 dark:text-rose-200">{(preview.error || commit.error).message}</p>}
      {draft && <>
        <p className="mt-2 text-xs text-slate-600 dark:text-slate-300">Revision hiện tại {draft.revision} · {draft.score}% theo checklist ETMS</p>
        {!draft.changes.length && <p className="mt-3 rounded-lg bg-slate-100 p-3 text-sm dark:bg-slate-800">Tệp chưa có trường nào khác với bản đang lưu.</p>}
        <div className="mt-3 max-h-[42vh] space-y-2 overflow-auto">
          {draft.changes.map((change) => <label key={change.field} className="block rounded-xl border border-indigo-200 bg-indigo-50/70 p-3 dark:border-indigo-800 dark:bg-indigo-950/35">
            <span className="flex items-start gap-2 text-sm font-semibold">
              <input type="checkbox" checked={fields.includes(change.field)} disabled={commit.isPending} className="mt-0.5 h-4 w-4 accent-violet-600" onChange={(event) => {
                const checked = event.target.checked;
                setFields((current) => checked ? [...current, change.field] : current.filter((field) => field !== change.field));
              }} />
              {change.label}{change.fillsBlank && <span className="text-xs font-medium text-indigo-700 dark:text-indigo-300">· Bổ sung trường trống</span>}
            </span>
            <div className="mt-2 grid gap-2 whitespace-pre-wrap break-words text-sm sm:grid-cols-2">
              <div className="min-w-0 rounded-lg bg-slate-100 p-2 dark:bg-slate-800"><p className="mb-1 text-xs font-semibold">Đang lưu</p><FieldValue value={change.before} /></div>
              <div className="min-w-0 rounded-lg bg-indigo-100 p-2 dark:bg-indigo-900/65"><p className="mb-1 text-xs font-semibold">Trong file mới</p><FieldValue value={change.after} /></div>
            </div>
          </label>)}
        </div>
      </>}
      <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
        <Button variant="outline" disabled={commit.isPending} onClick={() => setFile(null)}>Đóng</Button>
        <Button disabled={!draft || !fields.length || commit.isPending} onClick={() => commit.mutate()}>{commit.isPending ? "Đang lưu…" : `Tạo revision mới${fields.length ? ` · ${fields.length} trường` : ""}`}</Button>
      </div>
    </Dialog>
  </>;
}
