import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, Table2 } from "lucide-react";
import { testCaseApi } from "@/api/client";
import { Button } from "@/components/ui";

const rowsPerPage = 15;
const rowNumberWidth = 48;

function WorksheetCell({ value, label }) {
  const [expanded, setExpanded] = useState(false);
  const long = value.length > 140 || value.split("\n").length > 3;
  if (!value) return <span className="text-slate-400">—</span>;
  return (
    <>
      <div className={`whitespace-pre-wrap break-words leading-relaxed ${expanded ? "max-h-40 overflow-auto pr-2" : long ? "line-clamp-3" : ""}`}>{value}</div>
      {long && <button type="button" aria-expanded={expanded} aria-label={`${expanded ? "Thu gọn" : "Xem hết"} ô ${label}`}
        onClick={() => setExpanded((current) => !current)} className="mt-1 inline-flex items-center gap-1 font-semibold text-emerald-800 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-500 dark:text-emerald-300">
        {expanded ? "Thu gọn" : "Xem hết"} <ChevronDown aria-hidden="true" className={`h-3 w-3 ${expanded ? "rotate-180" : ""}`} />
      </button>}
    </>
  );
}

export function useTestCaseWorkbook(profileId, caseIds, enabled) {
  return useQuery({
    queryKey: ["test-case-workbook", profileId, caseIds || null],
    enabled,
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }) => {
      const [response, excel] = await Promise.all([
        testCaseApi.exportMany(caseIds, { systemProfileId: profileId, signal }),
        import("exceljs/dist/exceljs.min.js"),
      ]);
      signal.throwIfAborted();
      const workbook = new excel.default.Workbook();
      await workbook.xlsx.load(await response.data.arrayBuffer());
      const sheets = workbook.worksheets.filter((sheet) => sheet.state === "visible");
      if (!sheets.length) throw new Error("File Excel chưa có trang tính để hiển thị.");
      return { response, sheets };
    },
  });
}

function WorksheetGrid({ sheet }) {
  const [page, setPage] = useState(0);
  const viewport = useRef(null);
  const columns = Array.from({ length: sheet.getRow(1).cellCount }, (_, index) => {
    const number = index + 1;
    const label = sheet.getCell(1, number).text;
    const width = label === "Use Case ID" ? 245 : Math.max(100, Math.min(340, sheet.getColumn(number).width * 7 || 150));
    return { number, label, width };
  });
  const hasCaseId = columns[0]?.label === "Test Case ID";
  const tableWidth = rowNumberWidth + columns.reduce((sum, column) => sum + column.width, 0);
  const rowCount = Math.max(0, sheet.rowCount - 1);
  const pageCount = Math.max(1, Math.ceil(rowCount / rowsPerPage));
  const pageIndex = Math.min(page, pageCount - 1);
  const first = pageIndex * rowsPerPage + 1;
  const last = Math.min(first + rowsPerPage - 1, rowCount);
  const rows = Array.from({ length: Math.max(0, last - first + 1) }, (_, index) => sheet.getRow(first + index + 1));
  useEffect(() => {
    if (viewport.current) viewport.current.scrollTop = 0;
  }, [pageIndex]);

  return (
    <div className="min-w-0">
      <div ref={viewport} role="region" aria-label={`Trang tính ${sheet.name}`} tabIndex={0}
        className="max-h-[58vh] overflow-auto overscroll-contain focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-emerald-500">
        <table style={{ width: tableWidth }} className="table-fixed border-separate border-spacing-0 text-left text-xs">
          <colgroup><col style={{ width: rowNumberWidth }} />{columns.map(({ number, width }) => <col key={number} style={{ width }} />)}</colgroup>
          <thead className="sticky top-0 z-20">
            <tr>
              <th scope="col" className="sticky left-0 z-20 border-b border-r border-slate-200 bg-slate-100 px-2 py-2.5 text-right text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300">Dòng</th>
              {columns.map(({ number, label }) => (
                <th scope="col" key={number}
                  className={`border-b border-r border-slate-200 bg-slate-100 px-3 py-2.5 font-semibold text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 ${hasCaseId && number === 1 ? "sticky left-12 z-10" : ""}`}>
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.number} className="bg-white even:bg-slate-50 dark:bg-slate-950 dark:even:bg-slate-900">
                <th scope="row" className="sticky left-0 z-10 border-b border-r border-slate-200 bg-slate-100 px-2 py-2.5 text-right align-top font-medium tabular-nums text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">{row.number}</th>
                {columns.map(({ number, label }) => (
                  <td key={number} className={`border-b border-r border-slate-200 px-3 py-2.5 align-top dark:border-slate-800 ${hasCaseId && number === 1 ? "sticky left-12 z-10 bg-white font-semibold text-slate-900 dark:bg-slate-950 dark:text-slate-100" : ""}`}>
                    <WorksheetCell value={row.getCell(number).text} label={label} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        {!rowCount && <p className="p-4 text-sm text-slate-600 dark:text-slate-300">Trang tính này chưa có dữ liệu.</p>}
      </div>
      {rowCount > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-3 py-2 dark:border-slate-800 dark:bg-slate-900">
          <p aria-live="polite" className="text-xs text-slate-600 dark:text-slate-300">{first}–{last} / {rowCount} dòng dữ liệu{pageCount > 1 && ` · Trang ${pageIndex + 1}/${pageCount}`}</p>
          {pageCount > 1 && <nav aria-label="Phân trang Excel" className="flex items-center gap-2">
            <Button type="button" size="sm" variant="outline" disabled={!pageIndex} onClick={() => setPage(pageIndex - 1)}>Trước</Button>
            <Button type="button" size="sm" variant="outline" disabled={pageIndex + 1 >= pageCount} onClick={() => setPage(pageIndex + 1)}>Tiếp</Button>
          </nav>}
        </div>
      )}
    </div>
  );
}

function WorkbookSheets({ sheets, initialSheetIndex }) {
  const [activeName, setActiveName] = useState(() => (sheets[initialSheetIndex] || sheets[0]).name);
  const active = sheets.find((sheet) => sheet.name === activeName) || sheets[0];
  return (
    <div className="min-w-0 overflow-hidden rounded-xl border border-slate-200 dark:border-slate-700">
      <nav aria-label="Các trang tính Excel" className="flex items-center gap-1 overflow-x-auto border-b border-slate-200 bg-white p-2 dark:border-slate-800 dark:bg-slate-950">
        <Table2 aria-hidden="true" className="mx-2 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
        {sheets.map((sheet) => (
          <button type="button" key={sheet.name} aria-pressed={active.name === sheet.name} onClick={() => setActiveName(sheet.name)}
            className="shrink-0 rounded-md px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 aria-pressed:bg-emerald-100 aria-pressed:font-semibold aria-pressed:text-emerald-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:aria-pressed:bg-emerald-950 dark:aria-pressed:text-emerald-200">
            {sheet.name}
          </button>
        ))}
      </nav>
      <WorksheetGrid key={active.name} sheet={active} />
    </div>
  );
}

export function TestCaseWorkbookView({ workbook, initialSheetIndex = 0 }) {
  return (
    <section aria-label="Bảng tính Excel" className="mt-4 min-w-0">
      {workbook.isPending && <p role="status" className="rounded-lg bg-emerald-50 p-4 text-sm text-emerald-950 dark:bg-emerald-950/35 dark:text-emerald-100">Đang chuẩn bị bảng tính Excel…</p>}
      {workbook.isError && (
        <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-4 text-sm text-rose-900 dark:border-rose-900 dark:bg-rose-950/35 dark:text-rose-100">
          <p>{workbook.error.message || "Không thể hiển thị bảng tính Excel."}</p>
          <Button type="button" variant="outline" size="sm" className="mt-2" disabled={workbook.isFetching} onClick={() => workbook.refetch()}>Thử lại</Button>
        </div>
      )}
      {workbook.data && <WorkbookSheets sheets={workbook.data.sheets} initialSheetIndex={initialSheetIndex} />}
    </section>
  );
}
