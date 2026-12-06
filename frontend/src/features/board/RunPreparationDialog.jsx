import { AlertTriangle, Bot, CheckCircle2, ClipboardList, Loader2, MonitorCog, PlayCircle, UserRound } from 'lucide-react'
import { Badge, Button, Dialog, Input, Select } from '@/components/ui'
import { cn } from '@/lib/utils'

export default function RunPreparationDialog({
  open, onOpenChange, suiteName, items, selectedIds, onSelectionChange, form, onFormChange,
  readyEnvironments, isAutomationReady, pending, onCreate,
}) {
  const selectedItems = items.filter((item) => selectedIds.includes(item._id))
  const count = selectedItems.length
  const automation = form.executionMode === 'Automation'
  const fromManual = Boolean(form.manualRunIds)
  const automationReady = selectedItems.filter(isAutomationReady)
  const manualReadyCount = selectedItems.filter((item) => item.executionReadiness?.manualSupported !== false).length
  const blocked = selectedItems.filter((item) => automation ? !isAutomationReady(item) : item.executionReadiness?.manualSupported === false)
  const blocker = !count ? 'Chọn Test Case cho lượt chạy.'
    : count > 100 ? 'Một Test Run hỗ trợ tối đa 100 case. Hãy chọn một phần của Suite.'
      : !form.runName.trim() ? 'Nhập tên Test Run.'
        : !automation && blocked.length ? `${blocked.length} case chưa sẵn sàng cho Manual.`
          : automation && !readyEnvironments.some((environment) => environment._id === form.testEnvironment) ? 'Chọn môi trường Automation ở trạng thái Ready.' : ''
  const update = (field, value) => onFormChange({ ...form, [field]: value })
  const options = [
    { mode: 'Manual', ready: manualReadyCount, hint: 'case có thể chạy thủ công', icon: UserRound, color: 'border-sky-300 bg-sky-100/80 text-sky-950 dark:border-sky-900 dark:bg-sky-950/50 dark:text-sky-100', active: 'ring-sky-500' },
    { mode: 'Automation', ready: automationReady.length, hint: 'case có script sẵn sàng', icon: Bot, color: 'border-violet-300 bg-violet-100/80 text-violet-950 dark:border-violet-900 dark:bg-violet-950/50 dark:text-violet-100', active: 'ring-violet-500' },
  ]

  return <Dialog open={open} onOpenChange={onOpenChange} title={fromManual ? 'Tạo lượt Automation' : 'Chuẩn bị thực thi'}
    description={suiteName || 'Chọn phương thức và cấu hình lượt chạy.'}
    className="flex max-h-[92dvh] max-w-5xl flex-col overflow-hidden border-indigo-200 bg-indigo-50 p-0 dark:border-indigo-900 dark:bg-slate-950"
    headerClassName="shrink-0 bg-gradient-to-r from-[#302064] to-[#123451] px-5 py-4 pr-12 text-white sm:px-6 sm:pr-14"
    descriptionClassName="text-indigo-100 dark:text-indigo-100"
    closeClassName="right-3 top-3 text-indigo-100 hover:bg-white/15 hover:text-white dark:text-indigo-100 dark:hover:bg-white/15 sm:right-4 sm:top-4"
    bodyClassName="mt-0 flex min-h-0 flex-1 flex-col overflow-hidden">
    <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4 sm:px-6">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        <div className="rounded-xl border border-indigo-200 bg-indigo-100/80 p-3 dark:border-indigo-900 dark:bg-indigo-950/50">
          <p className="text-xs font-semibold text-indigo-800 dark:text-indigo-200">Test Case đã chọn</p>
          <p className="mt-1 text-2xl font-bold tabular-nums text-indigo-950 dark:text-indigo-100">{count}</p>
        </div>
        <div className={cn('rounded-xl border p-3', automationReady.length === count && count > 0 ? 'border-emerald-200 bg-emerald-100/75 text-emerald-950 dark:border-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-100' : 'border-amber-200 bg-amber-100/75 text-amber-950 dark:border-amber-900 dark:bg-amber-950/50 dark:text-amber-100')}>
          <p className="text-xs font-semibold">Automation sẵn sàng</p>
          <p className="mt-1 text-2xl font-bold tabular-nums">{automationReady.length}/{count}</p>
        </div>
        <div className="col-span-2 rounded-xl border border-sky-200 bg-sky-100/75 p-3 dark:border-sky-900 dark:bg-sky-950/50 sm:col-span-1">
          <p className="text-xs font-semibold text-sky-800 dark:text-sky-200">Phương thức đang chọn</p>
          <p className="mt-1 text-xl font-bold text-sky-950 dark:text-sky-100">{form.executionMode}</p>
        </div>
      </div>

      {fromManual ? <p className="text-sm text-slate-700 dark:text-slate-300">Các case được chọn sẽ về Todo và dùng lượt Automation mới. Bạn vẫn có thể mở lượt Manual và xem kết quả cũ trong Test Runs.</p> : <section aria-labelledby="board-run-mode">
        <h3 id="board-run-mode" className="text-sm font-bold text-indigo-950 dark:text-indigo-100">Phương thức của đợt chạy</h3>
        <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">Áp dụng cho tất cả Test Case đã chọn.</p>
        <div className="mt-2 grid gap-3 sm:grid-cols-2">
          {options.map(({ mode, ready, hint, icon: Icon, color, active }) => {
            const selected = form.executionMode === mode
            return <button key={mode} type="button" aria-pressed={selected} onClick={() => update('executionMode', mode)}
              className={cn('flex min-w-0 items-start gap-3 rounded-xl border p-3.5 text-left outline-none transition hover:shadow-sm focus-visible:ring-2', color, selected && 'ring-2 ring-offset-1 dark:ring-offset-slate-950', active)}>
              <Icon aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0" />
              <span className="min-w-0 flex-1"><strong className="block">{mode}</strong><span className="mt-1 block text-sm">{ready}/{count} {hint}</span></span>
              {selected && <CheckCircle2 aria-label="Đang chọn" className="h-5 w-5 shrink-0" />}
            </button>
          })}
        </div>
      </section>}

      {blocked.length > 0 && <div className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950 dark:border-amber-900 dark:bg-amber-950/35 dark:text-amber-100">
        <p className="flex items-center gap-2 font-semibold"><AlertTriangle aria-hidden="true" className="h-4 w-4" />
          {automation ? `${blocked.length} Test Case cần chuẩn bị script trước khi chạy` : `${blocked.length} Test Case chưa sẵn sàng cho Manual`}
        </p>
        <p className="mt-1">{automation ? 'Sau khi tạo Test Run, mở lượt chạy để sinh, chạy thử và duyệt script cho các case.' : 'Rà soát các case bên dưới hoặc chọn phương thức phù hợp.'}</p>
      </div>}

      <section className="rounded-xl border border-violet-200 bg-violet-100/60 p-3.5 dark:border-violet-900 dark:bg-violet-950/30">
        <h3 className="mb-3 flex items-center gap-2 text-sm font-bold text-violet-950 dark:text-violet-100"><ClipboardList aria-hidden="true" className="h-4 w-4" />Thông tin Test Run</h3>
        <div className="grid gap-3 sm:grid-cols-2">
          <label><span className="mb-1.5 block text-sm font-medium text-violet-900 dark:text-violet-200">Tên kế hoạch chạy</span><Input className="border-violet-200 bg-violet-50 dark:border-violet-900 dark:bg-slate-900" value={form.name ?? ''} onChange={(event) => update('name', event.target.value)} placeholder="Regression plan · Release 1.2" /></label>
          <label><span className="mb-1.5 block text-sm font-semibold text-violet-950 dark:text-violet-100">Tên Test Run <span aria-hidden="true" className="text-violet-700 dark:text-violet-300">*</span></span><Input aria-required="true" className="border-violet-400 bg-violet-50 dark:border-violet-700 dark:bg-slate-900" value={form.runName} onChange={(event) => update('runName', event.target.value)} placeholder="Regression · Build 1.2.0" /></label>
        </div>
      </section>

      {automation && count > 0 && <section className="rounded-xl border border-emerald-200 bg-emerald-50 p-3.5 dark:border-emerald-900 dark:bg-emerald-950/25">
        <h3 className="mb-3 flex items-center gap-2 text-sm font-bold text-emerald-950 dark:text-emerald-100"><MonitorCog aria-hidden="true" className="h-4 w-4" />Môi trường Automation</h3>
        <div className="grid gap-3 sm:grid-cols-2">
          <label><span className="label">Test Environment Ready *</span><Select aria-required="true" className="border-emerald-300 bg-emerald-50 dark:border-emerald-800" value={form.testEnvironment} onChange={(event) => update('testEnvironment', event.target.value)}><option value="">Chọn môi trường Automation</option>{readyEnvironments.map((item) => <option key={item._id} value={item._id}>{item.name} · {item.targetUrl}</option>)}</Select></label>
          <label><span className="label">Build / phiên bản</span><Input value={form.buildLabel} onChange={(event) => update('buildLabel', event.target.value)} placeholder="v1.2.0 · abc123" /></label>
          <label><span className="label">Trình duyệt</span><Input value={form.browser} onChange={(event) => update('browser', event.target.value)} placeholder="Chrome latest" /></label>
          <label><span className="label">Hệ điều hành / thiết bị</span><Input value={[form.operatingSystem, form.device].filter(Boolean).join(' · ')} onChange={(event) => onFormChange({ ...form, operatingSystem: event.target.value, device: '' })} placeholder="Windows 11 · Desktop 1440×900" /></label>
        </div>
        {!readyEnvironments.length && <p className="mt-3 text-sm font-medium text-amber-800 dark:text-amber-200">Chưa có Test Environment Ready. Hãy tạo hoặc provision trong Automation Workspace.</p>}
      </section>}

      {items.length > 0 && <section className="overflow-hidden rounded-xl border border-sky-200 bg-sky-50 dark:border-sky-900 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-2 bg-sky-100 px-4 py-2.5 dark:bg-sky-950/55">
          <h3 className="text-sm font-bold text-sky-950 dark:text-sky-100">Test Case trong lượt chạy</h3>
          <Button type="button" size="sm" variant="ghost" disabled={pending}
            onClick={() => onSelectionChange(count === items.length ? [] : items.map((item) => item._id))}>{count === items.length ? 'Bỏ chọn tất cả' : 'Chọn tất cả'}</Button>
        </div>
        <ul className="divide-y divide-sky-100 dark:divide-sky-900">
          {items.map((item) => {
            const ready = automation ? isAutomationReady(item) : item.executionReadiness?.manualSupported !== false
            const reason = automation ? item.executionReadiness?.automationReason : item.executionReadiness?.manualReason
            return <li key={item._id} className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 px-4 py-2.5">
              <label className="flex min-w-0 flex-1 items-start gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                <input className="mt-1 shrink-0 accent-violet-600" type="checkbox" checked={selectedIds.includes(item._id)} disabled={pending}
                  onChange={(event) => onSelectionChange(event.target.checked ? [...selectedIds, item._id] : selectedIds.filter((id) => id !== item._id))} />
                <span className="min-w-0 break-words">{item.testCase.title}
                  {!ready && reason && <span className="mt-1 block text-xs font-normal text-amber-800 dark:text-amber-200">{reason}</span>}
                </span>
              </label>
              <Badge tone={ready ? 'green' : 'amber'}>{ready ? `${form.executionMode} sẵn sàng` : `Chưa sẵn sàng cho ${form.executionMode}`}</Badge>
            </li>
          })}
        </ul>
      </section>}
    </div>

    <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-indigo-200 bg-indigo-100 px-4 py-3 dark:border-indigo-900 dark:bg-indigo-950/70 sm:px-6">
      <p id="board-run-create-status" className={cn('text-sm font-medium', blocker ? 'text-amber-900 dark:text-amber-200' : 'text-indigo-900 dark:text-indigo-100')}>
        {blocker || `Mở màn hình thực thi sau khi tạo · ${form.executionMode} · ${count} case`}
      </p>
      <div className="ml-auto flex gap-2">
        <Button type="button" variant="outline" disabled={pending} onClick={() => onOpenChange(false)}>Hủy</Button>
        <Button type="button" disabled={pending || Boolean(blocker)} aria-describedby="board-run-create-status" onClick={onCreate}>
          {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <PlayCircle className="h-4 w-4" />}Tạo Test Run
        </Button>
      </div>
    </div>
  </Dialog>
}
