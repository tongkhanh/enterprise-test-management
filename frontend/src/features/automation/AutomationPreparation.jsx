import { useEffect, useId, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { automationLabApi } from '@/api/client'
import { Button, Input, Select } from '@/components/ui'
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
  return <details className="rounded-lg border p-3">
    <summary className="cursor-pointer font-semibold">Hồ sơ đăng nhập của Environment</summary>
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
  </details>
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
    <ol className="list-decimal space-y-1 pl-5 text-xs text-slate-500">
      {(testCase.testSteps || []).map((step) => <li key={step.stepNumber}>{step.action} → {step.expectedResult}</li>)}
    </ol>
    {steps.map((step, index) => {
      const isSession = step.action === 'session'
      const acceptsInput = ['fill', 'select'].includes(step.action)
      const isUrl = step.action === 'goto' || step.action === 'assertUrl'
      const needsValue = ['goto', 'assertUrl', 'fill', 'select', 'press', 'assertCount', 'assertText'].includes(step.action)
      return <div key={step.id} className="grid items-end gap-2 rounded border p-2 sm:grid-cols-2 xl:grid-cols-[1fr_1fr_1fr_1fr_auto]">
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
    <Button type="button" variant="outline" size="sm" disabled={steps.length >= 50 || !testCase.testSteps?.length} onClick={() => onChange([...steps, { id: crypto.randomUUID(), sourceStep: steps.at(-1)?.sourceStep || testCase.testSteps[0].stepNumber, action: 'click', selector: '', value: '' }])}>Thêm lệnh</Button>
  </div>
}

const inputStates = [
  ['missing', 'Chưa cung cấp'], ['value', 'Giá trị đã xác nhận'], ['empty', 'Để trống khi chạy'],
  ['skip', 'Không áp dụng'], ['secret', 'Secret của môi trường'],
];

function InputRows({ fields, onChange, secrets, shared }) {
  const setField = (index, next) => onChange(fields.map((field, position) => index === position ? { ...field, ...next } : field));
  return <div className="space-y-2">
    {fields.map((field, index) => <div key={field.id || index} className="grid items-end gap-2 rounded-lg border p-2 sm:grid-cols-[1fr_1fr_1fr_auto]">
      <label>Tên biến<Input value={field.name} onChange={(event) => setField(index, { name: event.target.value })} placeholder="email hoặc voucher" /></label>
      <label>Trạng thái<Select value={field.state} onChange={(event) => setField(index, { state: event.target.value, value: '' })}>
        {inputStates.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </Select></label>
      {field.state === 'secret' ? <label>Secret<Select value={field.value || ''} onChange={(event) => setField(index, { value: event.target.value })}>
        <option value="">Chọn secret</option>{secrets.map(({ name }) => <option key={name}>{name}</option>)}
      </Select></label> : field.state === 'value' ? <label>Giá trị<Input value={field.value || ''} onChange={(event) => setField(index, { value: event.target.value })} /></label> : <span className="pb-2 text-xs text-slate-500">{shared ? 'Nguồn · Suite' : 'Nguồn · Riêng case'}</span>}
      <Button type="button" variant="outline" size="sm" onClick={() => onChange(fields.filter((_, position) => position !== index))}>Xóa</Button>
    </div>)}
    <Button type="button" variant="outline" size="sm" onClick={() => onChange([...fields, { id: crypto.randomUUID(), name: '', state: 'missing', value: '' }])}>Thêm trường</Button>
  </div>
}

export default function AutomationPreparation({ project, suite, environment, selected, value, onChange, checks, onCheck, onObserve, checking, openSecrets, refreshEnvironment }) {
  const queryClient = useQueryClient()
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
  return <section className="space-y-3 border-t border-slate-200 p-3 text-sm dark:border-slate-800" aria-label="Chuẩn bị đầu vào">
    <div className="space-y-2 rounded-xl border border-violet-200 bg-violet-50/70 p-3 dark:border-violet-900 dark:bg-violet-950/30">
      <h3 className="font-bold">Dữ liệu dùng chung</h3>
      <p className="text-xs text-slate-500">Gán giá trị một lần cho các case đã chọn. Dùng secret cho tài khoản, mật khẩu và khóa.</p>
      {suite && environment ? <>
        <InputRows fields={shared} onChange={(fields) => onChange({ ...value, shared: fields })} secrets={environmentSecrets} shared />
        <Button size="sm" disabled={loadingShared || saveShared.isPending} onClick={() => saveShared.mutate()}>Lưu cho Suite trên môi trường này</Button>
      </> : <p className="text-xs text-slate-500">Chọn Suite và môi trường để gán dữ liệu.</p>}
    </div>
    <details className="rounded-lg border p-3">
      <summary className="cursor-pointer font-semibold">Quản lý hồ sơ đăng nhập dùng lại trên môi trường</summary>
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
    </details>
    {selected.length > 0 && <div className="space-y-2">
      <h3 className="font-bold">Thiết lập theo từng Test Case</h3>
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
        return <details key={item._id} open={selected.length === 1 ? true : undefined} className="space-y-3 rounded-xl border p-3">
          <summary className="cursor-pointer font-semibold">{item.title} {checks[item._id] && <span className={checks[item._id].ok ? 'text-emerald-700' : 'text-rose-700'}>· {checks[item._id].ok ? 'Đã kiểm tra' : 'Cần bổ sung'}</span>}</summary>
          <fieldset className="space-y-2 rounded-lg border p-3">
            <legend className="px-1 font-bold">Tài khoản và vai trò</legend>
            <label>Phiên ban đầu<Select value={current.role || ''} onChange={(event) => assign(item._id, { role: event.target.value })}>
              <option value="">Theo vai trò trong Test Case</option><option value="guest">Khách · chưa đăng nhập</option>
              {roles.map(({ name }) => <option key={name}>{name}</option>)}
            </Select></label>
            {current.role && current.role !== 'guest' && <p className="text-xs text-slate-500">{environment?.loginProfiles?.some((entry) => entry.role === current.role && String(entry.systemProfile) === String(caseProfile?._id)) ? 'Tài khoản lấy từ hồ sơ đã lưu của môi trường.' : 'Vai trò này chưa có hồ sơ đăng nhập trên môi trường.'}</p>}
            <p className="text-xs text-slate-500">Chọn Khách khi kiểm thử chính form đăng nhập. Chọn secret cho lệnh nhập tài khoản, mật khẩu, rồi thêm lệnh bấm và xác minh màn hình đích.</p>
            {(current.steps || []).filter((step) => step.action === 'session').map((step) => <p key={step.id} className="text-xs">Bước {step.sourceStep} · Phiên mới · {step.value || 'Chưa chọn vai trò'}</p>)}
            <Button type="button" variant="outline" size="sm" disabled={current.steps?.length >= 50 || !item.testSteps?.length} onClick={() => assign(item._id, { steps: [...(current.steps || []), { id: crypto.randomUUID(), sourceStep: current.steps?.at(-1)?.sourceStep || item.testSteps[0].stepNumber, action: 'session', selector: '', value: '' }] })}>Thêm chặng đổi vai trò</Button>
          </fieldset>
          <fieldset className="space-y-2 rounded-lg border p-3">
          <legend className="px-1 font-bold">Dữ liệu nhập và điều kiện trước khi chạy</legend>
          {descriptions.length > 0 && <p className="text-xs text-slate-500">Test Data · {descriptions.join(' · ')}</p>}
          {item.preconditions && <p className="whitespace-pre-line text-xs text-slate-500">Điều kiện tiên quyết · {item.preconditions}</p>}
          {fields.length > 0 && <ul className="flex flex-wrap gap-2">{fields.map((field) => <li key={field.name} className="rounded border px-2 py-1 text-xs">{field.name} · {field.from} · {inputStates.find(([id]) => id === field.state)?.[1]}</li>)}</ul>}
          <InputRows fields={current.inputs || []} onChange={(inputs) => assign(item._id, { inputs })} secrets={environmentSecrets} />
          <Button size="sm" variant="outline" disabled={!environment || !suite || saveCase.isPending} onClick={() => saveCase.mutate({ id: item._id, fields: current.inputs || [] })}>Lưu ngoại lệ</Button>
          <div className="grid gap-2 sm:grid-cols-2">
            <label>Chuẩn bị trước khi chạy<Input value={setup.note || ''} onChange={(event) => assign(item._id, { setup: { ...setup, note: event.target.value, confirmed: false } })} placeholder="Ví dụ: tạo đơn đang chờ duyệt" /></label>
            <label>Phần tử xác nhận điều kiện (CSS)<Input value={setup.selector || ''} onChange={(event) => assign(item._id, { setup: { ...setup, selector: event.target.value } })} placeholder="[data-testid=order-status]" /></label>
            {setup.selector && <label>Nội dung mong đợi (tùy chọn)<Input value={setup.expected || ''} onChange={(event) => assign(item._id, { setup: { ...setup, expected: event.target.value } })} /></label>}
            {setup.note && <label className="flex items-center gap-2"><input type="checkbox" checked={Boolean(setup.confirmed)} onChange={(event) => assign(item._id, { setup: { ...setup, confirmed: event.target.checked } })} />Đã chuẩn bị trên môi trường</label>}
          </div>
          </fieldset>
          <fieldset className="space-y-2 rounded-lg border p-3">
          <legend className="px-1 font-bold">Màn hình và bước chuyển</legend>
          <label>Trang bắt đầu (tùy chọn)<Input value={current.entryPath || ''} placeholder={item.e2e?.routeCoverage?.[0] || 'URL của môi trường'} onChange={(event) => assign(item._id, { entryPath: event.target.value })} /></label>
          <p className="text-xs text-slate-500">Sau lệnh bấm, thêm kiểm tra phần tử hoặc nội dung ở màn hình đích. Dùng kiểm tra URL khi địa chỉ là kết quả cần xác minh.</p>
          <div className="flex flex-wrap items-end gap-2">
            <label>Ảnh màn hình bổ sung<Input type="file" accept="image/png,image/jpeg,image/webp" onChange={(event) => {
              const file = event.target.files?.[0];
              if (!file) return;
              if (file.size > 1_048_576) { toast.error('Ảnh tối đa 1 MB.'); return; }
              const reader = new FileReader();
              reader.onload = () => assign(item._id, { image: reader.result });
              reader.readAsDataURL(file);
            }} /></label>
            {current.image && <><img src={current.image} alt="Giao diện tham chiếu" className="h-20 rounded border object-contain" /><Button type="button" variant="outline" size="sm" onClick={() => assign(item._id, { image: undefined })}>Bỏ ảnh</Button></>}
          </div>
          <BrowserSteps testCase={item} steps={current.steps || []} onChange={(steps) => assign(item._id, { steps })} roles={roles} fields={fields} secrets={environmentSecrets} observedControls={controls} />
          <Button type="button" variant="outline" size="sm" disabled={!environment || observe.isPending} onClick={() => observe.mutate(item._id)}>{observe.isPending && observe.variables === item._id ? 'Đang quan sát…' : 'Thực hiện các lệnh đã nhập và đọc màn hình'}</Button>
          <p className="text-xs text-slate-500">Lệnh được thực hiện trên môi trường đã chọn. Dùng kết quả để chọn phần tử cho lệnh tiếp theo.</p>
          {screens.map((screen, index) => <details key={index} className="text-xs text-emerald-700">
            <summary className="cursor-pointer">{screen.afterCommand ? `Sau lệnh ${screen.afterCommand}` : 'Mở phiên'} · {screen.role} · {screen.path} · {screen.controls.length} phần tử</summary>
            <ul className="mt-1 max-h-32 space-y-1 overflow-auto pl-3">{screen.controls.map((control, position) => <li key={position}>{control.label} <code>{control.selector}</code></li>)}</ul>
          </details>)}
          </fieldset>
        </details>
      })}
    </div>}
    <Button size="sm" variant="outline" disabled={!environment || !selected.length || checking} onClick={onCheck}>{checking ? 'Đang kiểm tra…' : 'Kiểm tra đầu vào'}</Button>
    {selected.filter(({ _id }) => checks[_id]).map(({ _id, title }) => <p key={_id} className={checks[_id].ok ? 'text-emerald-700' : 'text-rose-700'}><strong>{title}</strong> · {checks[_id].ok ? 'Đủ đầu vào' : checks[_id].error}</p>)}
  </section>
}
