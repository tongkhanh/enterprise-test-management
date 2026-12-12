import Editor from '@monaco-editor/react'
import { useEffect, useRef, useState } from 'react'

const languages = {
  Playwright: 'typescript',
  Selenium: 'javascript',
  Cypress: 'javascript',
  WebdriverIO: 'javascript',
  RobotFramework: 'plaintext',
}

export default function AutomationCodeEditor({ script, issues = [], onChange, onValidate, readOnly = false, stretch = false, wordWrapControl = false }) {
  const editorRef = useRef(null)
  const monacoRef = useRef(null)
  const [wrapLines, setWrapLines] = useState(true)
  const fillHeight = readOnly || stretch
  const applyMarkers = () => {
    const editor = editorRef.current; const monaco = monacoRef.current
    if (!editor || !monaco) return
    monaco.editor.setModelMarkers(editor.getModel(), 'etms-server', issues.filter((item) => item.level === 'error').map((item) => ({
      severity: monaco.MarkerSeverity.Error, message: item.message, code: item.code,
      startLineNumber: Math.max(1, item.line || 1), startColumn: Math.max(1, item.column || 1),
      endLineNumber: Math.max(1, item.line || 1), endColumn: Math.max(2, (item.column || 1) + 1),
    })))
  }
  useEffect(applyMarkers, [issues])
  const handleMount = (editor, monaco) => {
    editorRef.current = editor; monacoRef.current = monaco
    monaco.languages.typescript.typescriptDefaults.setDiagnosticsOptions({ noSemanticValidation: false, noSyntaxValidation: false })
    monaco.languages.typescript.typescriptDefaults.setCompilerOptions({ allowJs: true, checkJs: true, target: monaco.languages.typescript.ScriptTarget.ES2022, module: monaco.languages.typescript.ModuleKind.ESNext, moduleResolution: monaco.languages.typescript.ModuleResolutionKind.NodeJs, allowNonTsExtensions: true })
    if (!readOnly) editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => onValidate?.())
    applyMarkers()
    if (!readOnly) editor.focus()
  }

  return <div className={`overflow-hidden rounded-xl border border-slate-800 bg-slate-950 ${fillHeight ? 'grid h-full min-h-0 grid-rows-[auto_minmax(0,1fr)]' : ''}`}>
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-slate-900 px-3 py-2 text-[11px] text-slate-400">
      <span className="min-w-0 break-all">{script.filename} · {languages[script.engine]}</span>
      <div className="flex flex-wrap items-center gap-2">
        <span>{readOnly ? 'Đang ghi · Chỉ xem' : 'Ctrl+S: Validate · F1: Command Palette'}</span>
        {wordWrapControl && <button type="button" aria-pressed={wrapLines} onClick={() => setWrapLines((current) => !current)}
          className="rounded-md border border-slate-600 px-2 py-1 font-semibold text-slate-100 hover:bg-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-violet-400 aria-pressed:border-violet-400 aria-pressed:bg-violet-500/20">
          Xuống dòng tự động<span aria-hidden="true"> · {wrapLines ? 'Bật' : 'Tắt'}</span>
        </button>}
      </div>
    </div>
    <Editor
      height={fillHeight ? '100%' : '520px'}
      path={script.filename}
      language={languages[script.engine] || 'plaintext'}
      theme="vs-dark"
      value={script.code}
      onChange={readOnly ? undefined : (value) => onChange(value ?? '')}
      onMount={handleMount}
      options={{ readOnly, automaticLayout: true, minimap: { enabled: !readOnly }, fontSize: 13, lineHeight: 21, formatOnPaste: !readOnly, formatOnType: !readOnly, quickSuggestions: !readOnly, suggestOnTriggerCharacters: !readOnly, bracketPairColorization: { enabled: true }, guides: { bracketPairs: true }, scrollBeyondLastLine: false, tabSize: 2, wordWrap: wrapLines ? 'on' : 'off' }}
    />
  </div>
}
