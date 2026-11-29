import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from '@/api/client';
import { useAuthStore } from '@/store/authStore';
import { Button, Select } from '@/components/ui';

const statusStyle = {
  Passed: 'border-emerald-400 bg-emerald-50 text-emerald-800',
  Failed: 'border-rose-400 bg-rose-50 text-rose-800',
  Error: 'border-orange-400 bg-orange-50 text-orange-800',
  Cancelled: 'border-slate-400 bg-slate-100 text-slate-700',
  Running: 'border-sky-400 bg-sky-50 text-sky-800',
  Preparing: 'border-violet-400 bg-violet-50 text-violet-800',
  Queued: 'border-amber-400 bg-amber-50 text-amber-800',
};

function failureDetails(log) {
  const lines = String(log || '').split(/\r?\n/).map((line) => line.replace(/[\u0000-\u001f\u007f-\u009f]/g, '').trim());
  return lines.filter((line) => /(?:Error: expect|Locator:|Expected:|Timeout:|Error: element)/.test(line)).slice(0, 4);
}

export default function AutomationLiveView({ executionId, runner, history = [], autoExpand = false }) {
  const [selection, setSelection] = useState(''); const [attempt, setAttempt] = useState('');
  const [state, setState] = useState(null); const [frame, setFrame] = useState(''); const [error, setError] = useState(''); const [revision, setRevision] = useState(0);
  const [expanded, setExpanded] = useState(autoExpand); const [browserHeight, setBrowserHeight] = useState(480);
  const section = useRef(null);
  useEffect(() => { if (autoExpand) setExpanded(true); }, [autoExpand]);
  useEffect(() => {
    if (!expanded) return;
    const previous = document.activeElement; const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden'; section.current?.querySelector('button')?.focus();
    const keyboard = (event) => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setExpanded(false); }
      if (event.key === 'Tab') {
        const elements = [...section.current.querySelectorAll('button:not(:disabled),select:not(:disabled),input:not(:disabled)')].filter((item) => item.getClientRects().length);
        const first = elements[0]; const last = elements.at(-1);
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
      }
    };
    document.addEventListener('keydown', keyboard, true);
    return () => { document.body.style.overflow = overflow; document.removeEventListener('keydown', keyboard, true); requestAnimationFrame(() => { if (previous?.isConnected) previous.focus(); else section.current?.querySelector('[data-automation-expand]')?.focus(); }); };
  }, [expanded]);
  const selected = history.find((item) => item._id === selection) || runner;
  useEffect(() => {
    setState(null); setFrame(''); setError('');
    if (!selected?._id) return;
    const controller = new AbortController(); let alive = true;
    (async () => {
      const token = useAuthStore.getState().token || localStorage.getItem('etms_token');
      const params = new URLSearchParams({ run: selected._id }); if (attempt) params.set('attempt', attempt);
      const endpoint = executionId ? `/test-executions/${executionId}/automation-live` : `/automation-runs/${selected._id}/live`;
      const response = await fetch(`${api.defaults.baseURL}${endpoint}?${params}`, { headers: { Authorization: `Bearer ${token}` }, signal: controller.signal });
      if (!response.ok) throw new Error('Không tải được màn hình runner. Thử kết nối lại.');
      const reader = response.body.getReader(); const decoder = new TextDecoder(); let buffer = '';
      while (!controller.signal.aborted) {
        const value = await reader.read(); if (value.done) break;
        buffer += decoder.decode(value.value, { stream: true }); let end;
        while ((end = buffer.indexOf('\n\n')) >= 0) {
          const block = buffer.slice(0, end); buffer = buffer.slice(end + 2);
          const type = block.match(/^event: (.+)$/m)?.[1]; const raw = block.match(/^data: (.+)$/m)?.[1];
          if (!raw || !alive) continue; const data = JSON.parse(raw);
          if (type === 'state') setState(data);
          if (type === 'frame') setFrame(`data:image/jpeg;base64,${data.data}`);
        }
      }
    })().catch((value) => { if (alive && !controller.signal.aborted) setError(value.message); });
    return () => { alive = false; controller.abort(); };
  }, [executionId, selected?._id, attempt, revision]);
  const progress = state?.progress;
  const supportsLive = selected?.engine === 'Playwright' && !['firefox', 'webkit'].includes(selected?.matrix?.browser);
  const currentStatus = state?.status || runner?.status || 'Chưa chạy';
  const failure = ['Failed', 'Error'].includes(currentStatus) ? failureDetails(selected?.result?.errorLogs) : [];
  const content = <section ref={section} aria-label="Theo dõi Automation chỉ xem" className="flex h-full min-h-0 min-w-0 max-w-full flex-col overflow-hidden bg-slate-900 text-slate-100">
    <header className="shrink-0 space-y-3 border-b border-slate-700 bg-slate-950/70 p-4">
      {!supportsLive && <p role="status" className="rounded-lg bg-amber-950 p-3 text-sm text-amber-200">Engine/browser này đang hỗ trợ theo dõi trạng thái và kết quả. Truyền hình trực tiếp hiện chỉ có với Playwright Chromium; chưa có màn hình trực tiếp cho cấu hình này.</p>}
      <div className="rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 font-mono text-sm break-all" aria-label="URL browser hiện tại">{progress?.url || 'Đang chờ URL từ browser…'}</div>
      <div className="flex flex-wrap items-center justify-between gap-2"><div><strong className="text-base text-white">Automation · Trình duyệt runner</strong><p className="mt-1 text-xs text-slate-300">Browser chạy trong container. Khi lượt chạy kết thúc, đây là ảnh cuối; tải lại màn hình không chạy lại script.</p></div><Button data-automation-expand variant="outline" size="sm" aria-expanded={expanded} onClick={() => setExpanded((value) => !value)}>{expanded ? 'Thu gọn màn hình' : 'Toàn màn hình'}</Button></div>
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] gap-2">
        <Select aria-label="Lịch sử Automation" className="col-span-2 min-w-0 max-w-full truncate border-slate-500 bg-white text-slate-900 sm:col-span-1 dark:bg-slate-800 dark:text-white" value={selection} onChange={(event) => { setSelection(event.target.value); setAttempt(''); }}><option value="">Lượt hiện tại · {runner?.status || 'Chưa chạy'}</option>{history.filter((item) => item._id !== runner?._id).map((item) => <option value={item._id} key={item._id}>{new Date(item.createdAt).toLocaleString()} · {item.status}</option>)}</Select>
        <div className="col-span-2 flex min-w-0 flex-wrap gap-2 sm:col-span-1"><Select aria-label="Automation attempt" className="min-w-0 flex-1 basis-32 truncate border-slate-500 bg-white text-slate-900 dark:bg-slate-800 dark:text-white" value={attempt} onChange={(event) => setAttempt(event.target.value)}><option value="">Attempt mới nhất</option>{Array.from({ length: selected?.attempt || 0 }, (_, index) => <option value={index + 1} key={index}>Attempt {index + 1}</option>)}</Select><Button variant="outline" size="sm" onClick={() => setRevision((value) => value + 1)}>Tải lại màn hình</Button></div>
      </div>
      {!expanded && <label className="flex flex-wrap items-center gap-3 text-xs text-slate-400">Chiều cao trình duyệt<input aria-label="Chiều cao trình duyệt Automation" type="range" min="280" max="900" step="20" value={browserHeight} onChange={(event) => setBrowserHeight(Number(event.target.value))} /><span>{browserHeight}px</span></label>}
    </header>
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 overflow-x-hidden overflow-y-auto p-3">
      <div className="min-w-0 shrink-0 break-words rounded-xl border border-slate-700 bg-slate-800/80 p-3">
        <div className="flex flex-wrap items-center gap-2"><span role="status" className={`rounded-full border px-3 py-1 text-xs font-bold ${statusStyle[currentStatus] || 'border-slate-500 bg-slate-100 text-slate-700'}`}>{currentStatus}</span><span className="text-sm font-semibold text-white">Attempt {state?.attempt || runner?.attempt || '—'}</span><span className="text-sm text-slate-200">{progress?.activity || 'Chờ runner khởi tạo'}</span></div>
        {progress?.currentAction && <div className="mt-3 rounded-lg border border-sky-500/60 bg-sky-950 p-3 text-xs"><span className="font-semibold text-white">Thao tác: {progress.currentAction.action}</span><span className="ml-2 rounded bg-sky-400/20 px-2 py-0.5 font-semibold text-sky-200">{progress.currentAction.status}</span>{progress.currentAction.locator && <code className="mt-2 block break-all rounded bg-black/30 p-2 text-sky-100">Locator: {progress.currentAction.locator}</code>}</div>}
        {state?.percent !== undefined && <div className="mt-3 h-2 overflow-hidden rounded-full bg-slate-700"><div className="h-full rounded-full bg-violet-500 transition-all" style={{ width: `${Math.max(0, Math.min(100, state.percent))}%` }} /></div>}
        <p className="mt-2 break-all text-xs text-slate-300">{progress?.url || ''}{state?.startedAt && ` · Bắt đầu ${new Date(state.startedAt).toLocaleTimeString()}`}{state?.completedAt && ` · Kết thúc ${new Date(state.completedAt).toLocaleTimeString()}`}</p>
        {error && <p className="mt-2 text-amber-300">{error}</p>}
      </div>
      {!!failure.length && <div className="min-w-0 shrink-0 rounded-xl border border-rose-400/60 bg-rose-50 p-3 text-xs text-rose-950"><strong>Nguyên nhân assertion</strong><ul className="mt-2 space-y-1">{failure.map((line, index) => <li key={index} className="break-words font-mono">{line}</li>)}</ul></div>}
      <div className={expanded ? 'grid min-h-0 min-w-0 flex-1 grid-cols-1 gap-3 lg:grid-cols-[minmax(0,3fr)_minmax(16rem,1fr)]' : 'min-w-0 space-y-3'}>
        <div aria-label="Khung hình trình duyệt Automation" className={`flex min-w-0 items-center justify-center overflow-hidden rounded border border-slate-700 bg-black ${expanded ? 'h-full min-h-60' : ''}`} style={expanded ? undefined : { height: browserHeight }}>
          {frame ? <img src={frame} alt="Màn hình trình duyệt do Automation runner điều khiển" className="block h-full w-full min-w-0 max-w-full object-contain" /> : <p className="p-6 text-center text-sm text-slate-400">{!runner ? 'Chạy script đã duyệt để bắt đầu.' : currentStatus === 'Queued' || currentStatus === 'Preparing' ? 'Đang khởi tạo Chromium trong Docker…' : currentStatus === 'Running' ? 'Chromium đang kết nối; hình ảnh sẽ xuất hiện tại đây.' : 'Lượt chạy này không có hình browser. Bấm “Chạy lại & mở browser” để tạo lượt Playwright có live view.'}</p>}
        </div>
        <div className={`grid min-w-0 gap-3 ${expanded ? 'min-h-0 content-start overflow-y-auto' : 'lg:grid-cols-2'}`}>
          <div className="min-w-0 rounded-xl border border-slate-600 bg-slate-800 p-3"><h3 className="mb-2 text-sm font-bold text-white">Tiến trình runner</h3><ol className="max-h-48 space-y-1 overflow-x-hidden overflow-y-auto break-words text-xs text-slate-200">{progress?.events?.map((item, index) => <li className="rounded bg-slate-900/70 px-2 py-1.5" key={index}><span className="mr-2 font-mono text-sky-300">{new Date(item.at).toLocaleTimeString()}</span>{item.activity}</li>)}</ol></div>
          <div className="min-w-0 rounded-xl border border-slate-600 bg-slate-800 p-3"><h3 className="mb-2 text-sm font-bold text-white">Assertions</h3><ul className="max-h-48 space-y-1 overflow-x-hidden overflow-y-auto break-words text-xs">{progress?.assertions?.map((item) => <li key={item.number} className={`rounded border-l-4 px-2 py-2 font-semibold ${item.status === 'Passed' ? 'border-emerald-400 bg-emerald-950/50 text-emerald-200' : 'border-rose-400 bg-rose-950/50 text-rose-200'}`}>#{item.number} · {item.status}<span className="ml-2 font-normal text-slate-300">{item.duration} ms</span></li>)}</ul></div>
        </div>
      </div>
      <details className="min-w-0 shrink-0 break-words text-xs text-slate-400"><summary>Giải thích trạng thái kết quả</summary><p className="mt-2">Failed: assertion không khớp, cần QA xác nhận nguyên nhân. Error: lỗi script/dữ liệu/môi trường. Retest tạo lượt mới và giữ lịch sử; evidence vẫn nằm trong Test Run.</p></details>
    </div>
  </section>;
  return expanded ? createPortal(<div role="dialog" aria-modal="true" aria-label="Màn hình Automation mở rộng" className="fixed inset-0 z-[120] min-w-0 bg-slate-950">{content}</div>, document.body) : content;
}
