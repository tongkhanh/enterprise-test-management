import { useEffect, useId, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ClipboardCheck, Database, Layers, Monitor, ShieldCheck } from 'lucide-react'
import { automationLabApi } from '@/api/client'
import { Badge, Button, Input, Select } from '@/components/ui'
import { toast } from 'sonner'

const loginFields = [
  ['loginPath', 'Trang đăng nhập', '/login'],
  ['usernameSelector', 'Ô tài khoản', 'input[name=email]'],
  ['passwordSelector', 'Ô mật khẩu', 'input[type=password]'],
  ['submitSelector', 'Nút đăng nhập', 'button[type=submit]'],
  ['successPath', 'Trang sau khi đăng nhập', '/dashboard'],
  ['successSelector', 'Dấu hiệu đã vào đúng trang', 'main h1'],
]

function LoginProfiles({ environment, profile, onChange, openSecrets }) {
  const controlsId = useId()
  const [role, setRole] = useState('')
  const [draft, setDraft] = useState({})
  const [verified, setVerified] = useState(false)
  const secrets = useQuery({ queryKey: ['environment-secrets', environment._id], queryFn: () => automationLabApi.environmentSecrets(environment._id) })
  const stored = environment.loginProfiles?.find((item) => item.role === role && item.systemProfile === profile._id)
  const values = { ...stored, ...draft }
  const inspect = useMutation({
    mutationFn: () => automationLabApi.inspectLoginPage(environment._id, values.loginPath),
    onError: (error) => toast.error(error.message),
  })
  const save = useMutation({
    mutationFn: () => automationLabApi.saveLoginProfile(environment._id, { ...values, systemProfile: profile._id, role }),
    onSuccess: () => { setVerified(false); onChange(); toast.success('Đã lưu hồ sơ đăng nhập') },
    onError: (error) => toast.error(error.message),
  })
  const check = useMutation({
    mutationFn: () => automationLabApi.checkLoginProfile(environment._id, { systemProfile: profile._id, role }),
    onSuccess: () => { setVerified(true); toast.success('Đăng nhập và xác nhận trang đích thành công') },
    onError: (error) => { setVerified(false); toast.error(error.message) },
  })
  return <section className="mt-3 rounded-lg border border-sky-200 p-3 dark:border-sky-800">
    <h3 className="font-semibold">{profile.name || 'Hồ sơ đăng nhập của Environment'}</h3>
    <div className="mt-3 flex flex-wrap items-end gap-2">
      <label>Vai trò<Select value={role} onChange={(event) => { setRole(event.target.value); setDraft({}); setVerified(false) }}>
        <option value="">Chọn vai trò</option>{profile.roles?.map(({ name }) => <option key={name}>{name}</option>)}
      </Select></label>
      <Button variant="outline" size="sm" onClick={openSecrets}>Mở nơi lưu secret</Button>
    </div>
    {role && <form className="mt-3 space-y-2" onSubmit={(event) => { event.preventDefault(); save.mutate() }}>
      <p className="text-xs text-slate-500">Lưu tài khoản thử nghiệm thành hai secret. Chọn các control trên trang bằng selector, rồi kiểm tra đăng nhập một lần cho vai trò này.</p>
      <div className="grid gap-2 md:grid-cols-3">
        {loginFields.map(([key, label, example]) => <label key={key}>{label}<Input required list={['usernameSelector', 'passwordSelector', 'submitSelector'].includes(key) ? controlsId : undefined} placeholder={example} value={values[key] || ''} onChange={(event) => setDraft({ ...draft, [key]: event.target.value })} /></label>)}
        <datalist id={controlsId}>{(inspect.data || []).map((control, index) => <option key={index} value={control.selector}>{control.label}</option>)}</datalist>
        {[[ 'usernameSecret', 'Secret tài khoản' ], [ 'passwordSecret', 'Secret mật khẩu' ]].map(([key, label]) => <label key={key}>{label}<Select required value={values[key] || ''} onChange={(event) => setDraft({ ...draft, [key]: event.target.value })}>
          <option value="">Chọn secret</option>{(secrets.data || []).map(({ name }) => <option key={name}>{name}</option>)}
        </Select></label>)}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="outline" size="sm" disabled={!values.loginPath || inspect.isPending} onClick={() => inspect.mutate()}>{inspect.isPending ? 'Đang đọc trang…' : 'Tìm ô nhập và nút đăng nhập'}</Button>
        <Button type="submit" size="sm" disabled={save.isPending || check.isPending}>Lưu hồ sơ</Button>
        <Button type="button" variant="outline" size="sm" disabled={!stored || check.isPending || save.isPending || Object.keys(draft).some((key) => draft[key] !== stored[key])} onClick={() => check.mutate()}>Kiểm tra đăng nhập</Button>
        {verified && <span className="text-emerald-700">Đã xác nhận đăng nhập</span>}
      </div>
    </form>}
  </section>
}

const browserActions = [
  ['session', 'Đổi phiên theo vai trò'], ['goto', 'Mở trang'], ['click', 'Bấm phần tử'], ['fill', 'Nhập dữ liệu'],
  ['select', 'Chọn giá trị'], ['check', 'Đánh dấu'], ['uncheck', 'Bỏ đánh dấu'], ['press', 'Nhấn phím'],
  ['assertText', 'Kiểm tra nội dung'], ['assertVisible', 'Kiểm tra hiển thị'],
  ['assertUrl', 'Kiểm tra URL'], ['assertCount', 'Kiểm tra số lượng'],
]

function BrowserSteps({ testCase, steps, onChange, roles, fields, secrets, observedControls }) {
  const update = (index, fields) => onChange(steps.map((step, position) => position === index ? { ...step, ...fields } : step))
  return <div className="space-y-2">
    <datalist id={`observed-controls-${testCase._id}`}>{observedControls.map((control) => <option key={control.selector} value={control.selector}>{control.label}</option>)}</datalist>
    {testCase.testSteps?.length > 0 && <details className="rounded-lg border border-cyan-200 bg-cyan-100/60 dark:border-cyan-800 dark:bg-cyan-950/50">
      <summary className="cursor-pointer px-3 py-2 text-sm font-semibold text-cyan-950 dark:text-cyan-100">Bước trong Test Case · {testCase.testSteps.length}</summary>
      <ol className="list-decimal space-y-2 border-t border-cyan-200 py-3 pl-8 pr-3 text-sm leading-5 text-slate-700 dark:border-cyan-800 dark:text-slate-200">
        {testCase.testSteps.map((step) => <li key={step.stepNumber}>
          <span className="font-semibold">{step.action}</span>
          {step.expectedResult && <span className="block text-cyan-900 dark:text-cyan-200">Mong đợi · {step.expectedResult}</span>}
        </li>)}
      </ol>
    </details>}
    {steps.map((step, index) => {
      const isSession = step.action === 'session'
      const acceptsInput = ['fill', 'select'].includes(step.action)
      const isUrl = step.action === 'goto' || step.action === 'assertUrl'
      const needsValue = ['goto', 'assertUrl', 'fill', 'select', 'press', 'assertCount', 'assertText'].includes(step.action)
      return <div key={step.id} className="grid items-end gap-2 rounded-lg border border-cyan-200 bg-cyan-50 p-3 sm:grid-cols-2 2xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_auto] dark:border-cyan-800 dark:bg-cyan-950/50">
        <label>Bước Test Case<Select value={step.sourceStep} onChange={(event) => update(index, { sourceStep: event.target.value })}>
          {(testCase.testSteps || []).map((item) => <option key={item.stepNumber} value={item.stepNumber}>Bước {item.stepNumber}</option>)}
        </Select></label>
        <label>Lệnh<Select value={step.action} onChange={(event) => update(index, { action: event.target.value, selector: '', value: '', inputState: undefined })}>
          {browserActions.map(([action, label]) => <option key={action} value={action}>{label}</option>)}
        </Select></label>
        {!isUrl && !isSession && <label>Phần tử trên màn hình (CSS)<Input list={`observed-controls-${testCase._id}`} value={step.selector} placeholder="#save hoặc [data-testid=save]" onChange={(event) => update(index, { selector: event.target.value })} /></label>}
        {isSession && <label>Phiên mới<Select value={step.value} onChange={(event) => update(index, { value: event.target.value })}><option value="">Chọn vai trò</option><option value="guest">Khách</option>{roles.map(({ name }) => <option key={name}>{name}</option>)}</Select></label>}
        {acceptsInput && <label>Dữ liệu dùng ở lệnh<Select value={step.inputState === 'empty' ? '__empty__' : step.value} onChange={(event) => update(index, { value: event.target.value === '__empty__' ? '' : event.target.value, inputState: event.target.value === '__empty__' ? 'empty' : undefined })}>
          <option value="">Chưa cung cấp</option>{step.action === 'fill' && <option value="__empty__">Để trống khi chạy</option>}
          {fields.filter((field) => field.name && field.state !== 'skip').map(({ name }) => <option key={name} value={'$' + name}>{name}</option>)}
          {secrets.map(({ name }) => <option key={name} value={'$secret:' + name}>Secret · {name}</option>)}
        </Select></label>}
        {needsValue && !acceptsInput && <label>{isUrl ? 'Đường dẫn' : 'Giá trị mong đợi'}<Input value={step.value} placeholder={isUrl ? '/profile' : step.action === 'fill' ? '$email hoặc $secret:TEST_PASSWORD' : undefined} onChange={(event) => update(index, { value: event.target.value })} /></label>}
        <Button type="button" variant="outline" size="sm" onClick={() => onChange(steps.filter((_, position) => position !== index))}>Xóa lệnh</Button>
      </div>
    })}
    {!steps.length && Boolean(testCase.testSteps?.length) && <p className="text-sm text-cyan-950 dark:text-cyan-100">Bấm Thêm lệnh để nhập CSS cho thao tác trên màn hình.</p>}
    <Button type="button" variant="outline" size="sm" disabled={steps.length >= 50 || !testCase.testSteps?.length} onClick={() => onChange([...steps, { id: crypto.randomUUID(), sourceStep: steps.at(-1)?.sourceStep || testCase.testSteps[0].stepNumber, action: 'click', selector: '', value: '' }])}>Thêm lệnh</Button>
  </div>
}

const inputStates = [
  ['missing', 'Chưa cung cấp'], ['value', 'Giá trị đã xác nhận'], ['empty', 'Để trống khi chạy'],
  ['skip', 'Không áp dụng'], ['secret', 'Secret của môi trường'],
];

function InputRows({ fields, onChange, secrets, shared, children }) {
  const setField = (index, next) => onChange(fields.map((field, position) => index === position ? { ...field, ...next } : field));
  return <div className="space-y-2">
    {fields.map((field, index) => <div key={field.id || index} className="grid min-w-0 items-end gap-2 rounded-lg border border-current/15 bg-white/50 p-3 sm:grid-cols-2 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_auto] dark:bg-slate-950/30">
      <label>Tên biến<Input value={field.name} onChange={(event) => setField(index, { name: event.target.value })} placeholder="email hoặc voucher" /></label>
      <label>Trạng thái<Select value={field.state} onChange={(event) => setField(index, { state: event.target.value, value: '' })}>
        {inputStates.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </Select></label>
      {field.state === 'secret' ? <label>Secret<Select value={field.value || ''} onChange={(event) => setField(index, { value: event.target.value })}>
        <option value="">Chọn secret</option>{secrets.map(({ name }) => <option key={name}>{name}</option>)}
      </Select></label> : field.state === 'value' ? <label>Giá trị<Input value={field.value || ''} onChange={(event) => setField(index, { value: event.target.value })} /></label> : <span className="pb-2 text-xs text-slate-500">{shared ? 'Nguồn · Suite' : 'Nguồn · Riêng case'}</span>}
      <Button type="button" variant="outline" size="sm" onClick={() => onChange(fields.filter((_, position) => position !== index))}>Xóa</Button>
    </div>)}
    <div className="flex flex-wrap items-center gap-2">
      <Button type="button" variant="outline" size="sm" onClick={() => onChange([...fields, { id: crypto.randomUUID(), name: '', state: 'missing', value: '' }])}>Thêm trường</Button>
      {children}
    </div>
  </div>
}

const preparationSections = [
  { id: 'commands', label: 'Lệnh & CSS', icon: Monitor },
  { id: 'roles', label: 'Tài khoản và vai trò', icon: ShieldCheck },
  { id: 'inputs', label: 'Dữ liệu riêng', icon: Database },
  { id: 'shared', label: 'Dữ liệu dùng chung', icon: Layers },
  { id: 'login', label: 'Hồ sơ đăng nhập', icon: ShieldCheck },
]

export default function AutomationPreparation({ project, suite, environment, selected, value, onChange, checks, onCheck, onObserve, checking, openSecrets, refreshEnvironment }) {
  const queryClient = useQueryClient()
  const [section, setSection] = useState('commands')
  const [focusedCase, setFocusedCase] = useState('')
  const activeCase = selected.find((item) => item._id === focusedCase) || selected[0]
  const caseSection = section !== 'shared' && section !== 'login'
  const profiles = useQuery({ queryKey: ['automation-system-profiles', project], queryFn: () => automationLabApi.preparationProfiles(project), enabled: Boolean(project) })
  const { data: saved, isPending: loadingShared } = useQuery({
    queryKey: ['automation-suite-inputs', suite, environment?._id],
    queryFn: () => automationLabApi.suiteInputs(suite, environment._id),
    enabled: Boolean(suite && environment?._id),
  });
  const { data: environmentSecrets = [] } = useQuery({
    queryKey: ['environment-secrets', environment?._id],
    queryFn: () => automationLabApi.environmentSecrets(environment._id),
    enabled: Boolean(environment?._id),
  });
  const saveShared = useMutation({
    mutationFn: () => automationLabApi.saveSuiteInputs(suite, environment._id, value.shared || []),
    onSuccess: (fields) => {
      queryClient.setQueryData(['automation-suite-inputs', suite, environment._id], (current) => ({ ...current, shared: fields }));
      toast.success('Đã lưu dữ liệu dùng chung cho Suite và môi trường.');
    },
    onError: (error) => toast.error(error.message),
  });
  const saveCase = useMutation({
    mutationFn: ({ id, fields }) => automationLabApi.saveSuiteCaseInputs(suite, environment._id, id, fields),
    onSuccess: (fields, { id }) => {
      queryClient.setQueryData(['automation-suite-inputs', suite, environment._id], (current) => ({
        ...current, cases: { ...current?.cases, [id]: fields },
      }));
      toast.success('Đã lưu ngoại lệ của Test Case.');
    },
    onError: (error) => toast.error(error.message),
  });
  useEffect(() => {
    if (!saved || value.shared) return;
    onChange((current) => {
      const cases = { ...current.cases };
      for (const [id, inputs] of Object.entries(saved.cases || {})) cases[id] = { inputs, ...cases[id] };
      return { ...current, shared: current.shared || saved.shared || [], cases };
    });
  }, [saved, value.shared, onChange]);
  const shared = value.shared || saved?.shared || [];
  const [createOpen, setCreateOpen] = useState(false)
  const [name, setName] = useState('')
  const [rolesText, setRolesText] = useState('')
  const profile = (profiles.data || []).find((item) => item._id === value.systemProfile)
  const profileFor = (item) => profile || (profiles.data || []).find((entry) => entry._id === (item.e2e?.systemProfile?._id || item.e2e?.systemProfile))
  const loginProfiles = [...new Map(selected.map(profileFor).filter(Boolean).map((item) => [item._id, item])).values()]
  const [observations, setObservations] = useState({});
  const observe = useMutation({
    mutationFn: (id) => onObserve(id),
    onSuccess: (screens, id) => setObservations((current) => ({ ...current, [id]: screens })),
    onMutate: (id) => setObservations((current) => ({ ...current, [id]: [] })),
    onError: (error) => toast.error(error.message),
  });
  const create = useMutation({
    mutationFn: () => automationLabApi.createPreparationProfile({ project, name: name.trim(), roles: [...new Set(rolesText.split(',').map((role) => role.trim()).filter((role) => role && role.toLowerCase() !== 'guest'))].map((role) => ({ name: role })) }),
    onSuccess: (result) => {
      queryClient.invalidateQueries({ queryKey: ['automation-system-profiles', project] })
      onChange({ ...value, systemProfile: result._id })
      setCreateOpen(false)
    },
    onError: (error) => toast.error(error.message),
  })
  const assign = (id, update) => onChange((current) => ({
    ...current, cases: { ...current.cases, [id]: { ...current.cases[id], ...update } },
  }));
  return <section className="space-y-3 border-t border-indigo-200 bg-indigo-50/60 p-3 text-sm sm:p-4 dark:border-indigo-900 dark:bg-slate-950/45" aria-label="Chuẩn bị đầu vào">
    <nav aria-label="Nhóm thiết lập đầu vào" className="flex flex-wrap gap-1 rounded-xl border border-indigo-200 bg-indigo-100/70 p-1.5 dark:border-indigo-800 dark:bg-indigo-950/50">
      {preparationSections.map(({ id, label, icon: Icon }) => <button key={id} type="button" aria-pressed={section === id} onClick={() => setSection(id)}
        className={`inline-flex min-h-10 items-center gap-2 rounded-lg px-3 py-2 text-left text-sm font-semibold ${section === id ? 'bg-indigo-700 text-white' : 'text-indigo-950 hover:bg-indigo-200 dark:text-indigo-100 dark:hover:bg-indigo-900'}`}>
        <Icon aria-hidden="true" className="h-4 w-4 shrink-0" />{label}
      </button>)}
    </nav>
    <div hidden={section !== 'shared'} className="space-y-3 rounded-xl border border-violet-200 bg-violet-100/80 p-4 text-violet-950 dark:border-violet-800 dark:bg-violet-950/55 dark:text-violet-100">
      <h3 className="flex items-center gap-2 text-base font-bold"><Layers aria-hidden="true" className="h-4 w-4 text-violet-700 dark:text-violet-300" />Dữ liệu dùng chung</h3>
      <p className="text-sm text-violet-900 dark:text-violet-200">Gán giá trị một lần cho các case đã chọn. Dùng secret cho tài khoản, mật khẩu và khóa.</p>
      {suite && environment ? <>
        <InputRows fields={shared} onChange={(fields) => onChange({ ...value, shared: fields })} secrets={environmentSecrets} shared />
        <Button size="sm" disabled={loadingShared || saveShared.isPending} onClick={() => saveShared.mutate()}>Lưu cho Suite trên môi trường này</Button>
      </> : <p className="text-xs text-slate-500">Chọn Suite và môi trường để gán dữ liệu.</p>}
    </div>
    <section hidden={section !== 'login'} className="rounded-xl border border-sky-200 bg-sky-50 p-3 text-sky-950 dark:border-sky-800 dark:bg-sky-950/30 dark:text-sky-100">
      <h3 className="font-bold">Hồ sơ đăng nhập dùng lại trên môi trường</h3>
      <p className="my-2 text-xs text-slate-500">Lưu secret và hồ sơ đăng nhập theo vai trò để dùng chung cho các Test Case.</p>
      <div className="my-3 flex flex-wrap items-end gap-2">
        <label>System Profile<Select value={value.systemProfile} onChange={(event) => onChange({ ...value, systemProfile: event.target.value, cases: Object.fromEntries(Object.entries(value.cases).map(([id, item]) => [id, { ...item, role: undefined }])) })}>
          <option value="">Kế thừa từ Test Case nếu có</option>{(profiles.data || []).filter((item) => item.status !== 'Archived').map(({ _id, name: label }) => <option key={_id} value={_id}>{label}</option>)}
        </Select></label>
        <Button size="sm" variant="outline" onClick={() => setCreateOpen(!createOpen)}>Tạo hồ sơ hệ thống</Button>
      </div>
      {createOpen && <form className="mb-3 grid items-end gap-2 sm:grid-cols-3" onSubmit={(event) => { event.preventDefault(); create.mutate() }}>
        <label>Tên hệ thống<Input required value={name} onChange={(event) => setName(event.target.value)} /></label>
        <label>Vai trò, cách nhau bằng dấu phẩy<Input placeholder="Admin, Customer" value={rolesText} onChange={(event) => setRolesText(event.target.value)} /></label>
        <Button size="sm" type="submit" disabled={create.isPending || !name.trim()}>Lưu</Button>
      </form>}
      {environment && loginProfiles.map((entry) => <LoginProfiles key={environment._id + ':' + entry._id} profile={entry} environment={environment} onChange={refreshEnvironment} openSecrets={openSecrets} />)}
    </section>
    <div hidden={!caseSection}>
      <div className="grid items-start gap-3 lg:grid-cols-[minmax(10rem,1fr)_minmax(0,3fr)]">
      <aside className="rounded-xl border border-indigo-200 bg-indigo-100/60 p-2 dark:border-indigo-800 dark:bg-indigo-950/50">
        <h3 className="flex items-center justify-between gap-2 px-2 pb-2 text-sm font-bold text-indigo-950 dark:text-indigo-100">Test Case <Badge tone="blue">{selected.length} đã chọn</Badge></h3>
        <ul className="max-h-52 space-y-1 overflow-auto">
          {selected.map((item) => {
            const check = checks[item._id]
            return <li key={item._id}>
              <button type="button" aria-pressed={activeCase?._id === item._id} onClick={() => setFocusedCase(item._id)}
                className={`block w-full break-words rounded-lg border px-2.5 py-2 text-left text-sm font-semibold ${activeCase?._id === item._id ? 'border-indigo-400 bg-indigo-200 text-indigo-950 dark:border-indigo-600 dark:bg-indigo-900 dark:text-indigo-50' : 'border-transparent text-indigo-900 hover:bg-indigo-100 dark:text-indigo-100 dark:hover:bg-indigo-900/60'}`}>
                {item.title}
                {check && <span className={`block text-xs ${check.ok ? 'text-emerald-800 dark:text-emerald-300' : 'text-amber-900 dark:text-amber-200'}`}>{check.ok ? 'Đủ đầu vào' : 'Cần bổ sung'}</span>}
              </button>
            </li>
          })}
        </ul>
      </aside>
      <div className="min-w-0">
      {selected.map((item) => {
        const current = value.cases[item._id] || {};
        const caseProfile = profileFor(item);
        const roles = caseProfile?.roles || [];
        const effective = new Map(shared.filter((field) => field.name).map((field) => [field.name, { ...field, from: 'Suite' }]));
        for (const field of current.inputs || []) if (field.name) effective.set(field.name, { ...field, from: 'Riêng case' });
        const fields = [...effective.values()];
        const descriptions = [...new Set((item.testSteps || []).map((step) => step.testData).filter(Boolean))];
        const setup = current.setup || {};
        const screens = observations[item._id] || [];
        const controls = [...new Map((screens.at(-1)?.controls || []).map((control) => [control.selector, control])).values()];
        const check = checks[item._id];
        return <section key={item._id} hidden={activeCase?._id !== item._id} className="overflow-hidden rounded-xl border border-indigo-200 bg-slate-50/60 dark:border-indigo-800 dark:bg-slate-900/60">
          <header className="flex flex-wrap items-center gap-2 bg-indigo-100 px-4 py-3 text-indigo-950 dark:bg-indigo-950/75 dark:text-indigo-100">
            <span className="min-w-0 flex-1 break-words text-base font-bold">{item.title}</span>
            <Badge tone={check ? (check.ok ? 'green' : 'amber') : 'slate'}>{check ? (check.ok ? 'Đủ đầu vào' : 'Cần bổ sung') : 'Chưa kiểm tra đầu vào'}</Badge>
          </header>
          <div className="p-3">
          <fieldset hidden={section !== 'roles'} className="min-w-0 space-y-3 rounded-xl border border-sky-200 bg-sky-50 p-3 text-sky-950 dark:border-sky-800 dark:bg-sky-950/30 dark:text-sky-100">
            <legend className="rounded-md bg-sky-100 px-2 py-1 font-bold dark:bg-sky-900"><span className="flex items-center gap-1.5"><ShieldCheck aria-hidden="true" className="h-4 w-4" />Tài khoản và vai trò</span></legend>
            <div className="flex flex-wrap items-end gap-2">
              <label className="min-w-0 flex-[1_1_14rem]">Phiên ban đầu<Select value={current.role || ''} onChange={(event) => assign(item._id, { role: event.target.value })}>
                <option value="">Theo vai trò trong Test Case</option><option value="guest">Khách · chưa đăng nhập</option>
                {roles.map(({ name }) => <option key={name}>{name}</option>)}
              </Select></label>
              <Button type="button" variant="outline" size="sm" className="h-10" disabled={current.steps?.length >= 50 || !item.testSteps?.length} onClick={() => assign(item._id, { steps: [...(current.steps || []), { id: crypto.randomUUID(), sourceStep: current.steps?.at(-1)?.sourceStep || item.testSteps[0].stepNumber, action: 'session', selector: '', value: '' }] })}>Thêm chặng đổi vai trò</Button>
            </div>
            {current.role && current.role !== 'guest' && <p className="text-xs text-slate-500">{environment?.loginProfiles?.some((entry) => entry.role === current.role && String(entry.systemProfile) === String(caseProfile?._id)) ? 'Tài khoản lấy từ hồ sơ đã lưu của môi trường.' : 'Vai trò này chưa có hồ sơ đăng nhập trên môi trường.'}</p>}
            <p className="text-xs text-slate-500">Chọn Khách khi kiểm thử chính form đăng nhập. Chọn secret cho lệnh nhập tài khoản, mật khẩu, rồi thêm lệnh bấm và xác minh màn hình đích.</p>
            {(current.steps || []).filter((step) => step.action === 'session').map((step) => <p key={step.id} className="text-xs">Bước {step.sourceStep} · Phiên mới · {step.value || 'Chưa chọn vai trò'}</p>)}
          </fieldset>
          <fieldset hidden={section !== 'inputs'} className="min-w-0 space-y-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-amber-950 dark:border-amber-800 dark:bg-amber-950/25 dark:text-amber-100">
          <legend className="rounded-md bg-amber-100 px-2 py-1 font-bold dark:bg-amber-900"><span className="flex items-center gap-1.5"><Database aria-hidden="true" className="h-4 w-4 shrink-0" />Dữ liệu nhập và điều kiện trước khi chạy</span></legend>
          <div className={descriptions.length > 0 || item.preconditions ? 'grid items-start gap-3 lg:grid-cols-2' : undefined}>
            {(descriptions.length > 0 || item.preconditions) && <div className="space-y-2 rounded-lg border-l-4 border-amber-400 bg-amber-100/80 px-3 py-2 text-sm leading-5 dark:bg-amber-950/60">
              {descriptions.length > 0 && <p className="break-words"><strong className="block">Dữ liệu trong Test Case</strong>{descriptions.join(' · ')}</p>}
              {item.preconditions && <p className="whitespace-pre-line break-words"><strong className="block">Điều kiện tiên quyết</strong>{item.preconditions}</p>}
            </div>}
            <div className="grid min-w-0 items-end gap-2 sm:grid-cols-2">
              <label>Chuẩn bị trước khi chạy<Input value={setup.note || ''} onChange={(event) => assign(item._id, { setup: { ...setup, note: event.target.value, confirmed: false } })} placeholder="Ví dụ: tạo đơn đang chờ duyệt" /></label>
              <label>Phần tử xác nhận điều kiện (CSS)<Input value={setup.selector || ''} onChange={(event) => assign(item._id, { setup: { ...setup, selector: event.target.value } })} placeholder="[data-testid=order-status]" /></label>
              {setup.selector && <label>Nội dung mong đợi (tùy chọn)<Input value={setup.expected || ''} onChange={(event) => assign(item._id, { setup: { ...setup, expected: event.target.value } })} /></label>}
              {setup.note && <label className="flex items-center gap-2"><input type="checkbox" checked={Boolean(setup.confirmed)} onChange={(event) => assign(item._id, { setup: { ...setup, confirmed: event.target.checked } })} />Đã chuẩn bị trên môi trường</label>}
            </div>
          </div>
          {fields.length > 0 && <ul className="flex flex-wrap gap-2">{fields.map((field) => <li key={field.name} className="max-w-full break-words rounded-md bg-amber-100 px-2 py-1 text-xs dark:bg-amber-900"><strong>{field.name}</strong> · {field.from} · {inputStates.find(([id]) => id === field.state)?.[1]}</li>)}</ul>}
          <InputRows fields={current.inputs || []} onChange={(inputs) => assign(item._id, { inputs })} secrets={environmentSecrets}>
            <Button size="sm" variant="outline" disabled={!environment || !suite || saveCase.isPending} onClick={() => saveCase.mutate({ id: item._id, fields: current.inputs || [] })}>Lưu ngoại lệ</Button>
          </InputRows>
          </fieldset>
          <fieldset hidden={section !== 'commands'} className="min-w-0 space-y-3 rounded-xl border border-cyan-200 bg-cyan-50/70 p-3 text-cyan-950 dark:border-cyan-800 dark:bg-cyan-950/25 dark:text-cyan-100">
          <legend className="rounded-md bg-cyan-100 px-2 py-1 font-bold dark:bg-cyan-900"><span className="flex items-center gap-1.5"><Monitor aria-hidden="true" className="h-4 w-4" />Màn hình và bước chuyển</span></legend>
          <div className="grid items-end gap-3 lg:grid-cols-2">
            <label className="min-w-0">Trang bắt đầu (tùy chọn)<Input value={current.entryPath || ''} placeholder={item.e2e?.routeCoverage?.[0] || 'URL của môi trường'} onChange={(event) => assign(item._id, { entryPath: event.target.value })} /></label>
            <label className="min-w-0">Ảnh màn hình bổ sung<Input type="file" accept="image/png,image/jpeg,image/webp" onChange={(event) => {
              const file = event.target.files?.[0];
              if (!file) return;
              if (file.size > 1_048_576) { toast.error('Ảnh tối đa 1 MB.'); return; }
              const reader = new FileReader();
              reader.onload = () => assign(item._id, { image: reader.result });
              reader.readAsDataURL(file);
            }} /></label>
          </div>
          <p className="text-xs text-slate-500">Sau lệnh bấm, thêm kiểm tra phần tử hoặc nội dung ở màn hình đích. Dùng kiểm tra URL khi địa chỉ là kết quả cần xác minh.</p>
          {current.image && <div className="flex flex-wrap items-end gap-2">
            <img src={current.image} alt="Giao diện tham chiếu" className="h-20 max-w-full rounded border object-contain" />
            <Button type="button" variant="outline" size="sm" onClick={() => assign(item._id, { image: undefined })}>Bỏ ảnh</Button>
          </div>}
          <BrowserSteps testCase={item} steps={current.steps || []} onChange={(steps) => assign(item._id, { steps })} roles={roles} fields={fields} secrets={environmentSecrets} observedControls={controls} />
          <Button type="button" variant="outline" size="sm" disabled={!environment || observe.isPending} onClick={() => observe.mutate(item._id)}>{observe.isPending && observe.variables === item._id ? 'Đang quan sát…' : 'Thực hiện các lệnh đã nhập và đọc màn hình'}</Button>
          <p className="text-xs text-slate-500">Lệnh được thực hiện trên môi trường đã chọn. Dùng kết quả để chọn phần tử cho lệnh tiếp theo.</p>
          {screens.map((screen, index) => <details key={index} className="text-xs text-emerald-700">
            <summary className="cursor-pointer">{screen.afterCommand ? `Sau lệnh ${screen.afterCommand}` : 'Mở phiên'} · {screen.role} · {screen.path} · {screen.controls.length} phần tử</summary>
            <ul className="mt-1 max-h-32 space-y-1 overflow-auto pl-3">{screen.controls.map((control, position) => <li key={position}>{control.label} <code>{control.selector}</code></li>)}</ul>
          </details>)}
          </fieldset>
          </div>
        </section>
      })}
      </div>
      </div>
    </div>
    <div className="space-y-3 rounded-xl border border-indigo-200 bg-indigo-100 p-3 dark:border-indigo-800 dark:bg-indigo-950/65">
      <Button disabled={!environment || !selected.length || checking} onClick={onCheck}><ClipboardCheck aria-hidden="true" className="h-4 w-4" />{checking ? 'Đang kiểm tra…' : 'Kiểm tra đầu vào'}</Button>
      <div role="status" className="space-y-2 empty:hidden">
        {selected.filter(({ _id }) => checks[_id]).map(({ _id, title }) => <p key={_id} className={checks[_id].ok
          ? 'break-words rounded-lg border-l-4 border-emerald-500 bg-emerald-50 p-3 text-emerald-950 dark:bg-emerald-950/50 dark:text-emerald-100'
          : 'break-words rounded-lg border-l-4 border-amber-500 bg-amber-50 p-3 text-amber-950 dark:bg-amber-950/50 dark:text-amber-100'}>
          <strong>{title}</strong> · {checks[_id].ok ? 'Đủ đầu vào' : checks[_id].error}
        </p>)}
      </div>
    </div>
  </section>
}
