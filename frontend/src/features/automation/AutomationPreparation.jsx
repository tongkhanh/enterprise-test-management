import { useState } from 'react'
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
        {loginFields.map(([key, label, example]) => <label key={key}>{label}<Input required list={['usernameSelector', 'passwordSelector', 'submitSelector'].includes(key) ? 'login-controls' : undefined} placeholder={example} value={values[key] || ''} onChange={(event) => setDraft({ ...draft, [key]: event.target.value })} /></label>)}
        <datalist id="login-controls">{(inspect.data || []).map((control, index) => <option key={index} value={control.selector}>{control.label}</option>)}</datalist>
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
  ['goto', 'Mở trang'], ['click', 'Bấm phần tử'], ['fill', 'Nhập dữ liệu'],
  ['select', 'Chọn giá trị'], ['check', 'Đánh dấu'], ['uncheck', 'Bỏ đánh dấu'], ['press', 'Nhấn phím'],
  ['assertText', 'Kiểm tra nội dung'], ['assertVisible', 'Kiểm tra hiển thị'],
  ['assertUrl', 'Kiểm tra URL'], ['assertCount', 'Kiểm tra số lượng'],
]

function BrowserSteps({ testCase, steps, onChange }) {
  const update = (index, fields) => onChange(steps.map((step, position) => position === index ? { ...step, ...fields } : step))
  return <details className="space-y-2 rounded-lg border p-3">
    <summary className="cursor-pointer font-semibold">{testCase.title}</summary>
    <ol className="list-decimal space-y-1 pl-5 text-xs text-slate-500">
      {(testCase.testSteps || []).map((step) => <li key={step.stepNumber}>{step.action} → {step.expectedResult}</li>)}
    </ol>
    {steps.map((step, index) => {
      const isUrl = step.action === 'goto' || step.action === 'assertUrl'
      const needsValue = ['goto', 'assertUrl', 'fill', 'select', 'press', 'assertCount', 'assertText'].includes(step.action)
      return <div key={step.id} className="grid items-end gap-2 rounded border p-2 sm:grid-cols-2 xl:grid-cols-[1fr_1fr_1fr_1fr_auto]">
        <label>Bước Test Case<Select value={step.sourceStep} onChange={(event) => update(index, { sourceStep: event.target.value })}>
          {(testCase.testSteps || []).map((item) => <option key={item.stepNumber} value={item.stepNumber}>Bước {item.stepNumber}</option>)}
        </Select></label>
        <label>Lệnh<Select value={step.action} onChange={(event) => update(index, { action: event.target.value, selector: '', value: '' })}>
          {browserActions.map(([action, label]) => <option key={action} value={action}>{label}</option>)}
        </Select></label>
        {!isUrl && <label>CSS selector<Input value={step.selector} placeholder="#save hoặc [data-testid=save]" onChange={(event) => update(index, { selector: event.target.value })} /></label>}
        {needsValue && <label>{isUrl ? 'Đường dẫn' : 'Giá trị'}<Input value={step.value} placeholder={isUrl ? '/profile' : step.action === 'fill' ? '$email hoặc $secret:TEST_PASSWORD' : undefined} onChange={(event) => update(index, { value: event.target.value })} /></label>}
        <Button type="button" variant="outline" size="sm" onClick={() => onChange(steps.filter((_, position) => position !== index))}>Xóa lệnh</Button>
      </div>
    })}
    <Button type="button" variant="outline" size="sm" disabled={steps.length >= 50 || !testCase.testSteps?.length} onClick={() => onChange([...steps, { id: crypto.randomUUID(), sourceStep: steps.at(-1)?.sourceStep || testCase.testSteps[0].stepNumber, action: 'click', selector: '', value: '' }])}>Thêm lệnh</Button>
  </details>
}

export default function AutomationPreparation({ project, environment, selected, value, onChange, checks, onCheck, checking, openSecrets, refreshEnvironment }) {
  const queryClient = useQueryClient()
  const profiles = useQuery({ queryKey: ['automation-system-profiles', project], queryFn: () => automationLabApi.preparationProfiles(project), enabled: Boolean(project) })
  const [createOpen, setCreateOpen] = useState(false)
  const [name, setName] = useState('')
  const [rolesText, setRolesText] = useState('')
  const profile = (profiles.data || []).find((item) => item._id === value.systemProfile)
  const create = useMutation({
    mutationFn: () => automationLabApi.createPreparationProfile({ project, name: name.trim(), roles: [...new Set(rolesText.split(',').map((role) => role.trim()).filter((role) => role && role.toLowerCase() !== 'guest'))].map((role) => ({ name: role })) }),
    onSuccess: (result) => {
      queryClient.invalidateQueries({ queryKey: ['automation-system-profiles', project] })
      onChange({ ...value, systemProfile: result._id })
      setCreateOpen(false)
    },
    onError: (error) => toast.error(error.message),
  })
  const assign = (id, update) => onChange({ ...value, cases: { ...value.cases, [id]: { ...value.cases[id], ...update } } })
  return <section className="mt-4 space-y-3 rounded-lg border bg-white/60 p-3 text-sm dark:bg-slate-950/30" aria-label="Chuẩn bị đầu vào">
    <p>Chọn môi trường và Test Case đã duyệt. Script dùng các bước, dữ liệu mẫu và kết quả mong đợi có trong Test Case.</p>
    <details className="rounded-lg border p-3">
      <summary className="cursor-pointer font-semibold">Trang bắt đầu và phiên đăng nhập</summary>
      <p className="my-2 text-xs text-slate-500">Chỉnh trang bắt đầu khi luồng mở ở đường dẫn riêng. Chọn hồ sơ đăng nhập khi phiên đăng nhập là điều kiện tiên quyết. Với case kiểm thử chính màn hình đăng nhập, chọn Khách.</p>
      <div className="my-3 flex flex-wrap items-end gap-2">
        <label>System Profile<Select value={value.systemProfile} onChange={(event) => onChange({ systemProfile: event.target.value, cases: Object.fromEntries(Object.entries(value.cases).map(([id, item]) => [id, { ...item, role: undefined }])) })}>
          <option value="">Kế thừa từ Test Case nếu có</option>{(profiles.data || []).filter((item) => item.status !== 'Archived').map(({ _id, name: label }) => <option key={_id} value={_id}>{label}</option>)}
        </Select></label>
        <Button size="sm" variant="outline" onClick={() => setCreateOpen(!createOpen)}>Tạo hồ sơ hệ thống</Button>
      </div>
      {createOpen && <form className="mb-3 grid items-end gap-2 sm:grid-cols-3" onSubmit={(event) => { event.preventDefault(); create.mutate() }}>
        <label>Tên hệ thống<Input required value={name} onChange={(event) => setName(event.target.value)} /></label>
        <label>Vai trò, cách nhau bằng dấu phẩy<Input placeholder="Admin, Customer" value={rolesText} onChange={(event) => setRolesText(event.target.value)} /></label>
        <Button size="sm" type="submit" disabled={create.isPending || !name.trim()}>Lưu</Button>
      </form>}
      {profile && environment && <LoginProfiles key={environment._id + ':' + profile._id} profile={profile} environment={environment} onChange={refreshEnvironment} openSecrets={openSecrets} />}
      <div className="mt-3 max-h-72 space-y-2 overflow-auto">
        {selected.map((item) => {
          const caseProfile = profile || (profiles.data || []).find((entry) => entry._id === (item.e2e?.systemProfile?._id || item.e2e?.systemProfile))
          return <div key={item._id} className="grid items-end gap-2 rounded-lg border p-2 sm:grid-cols-3">
            <strong className="self-center">{item.title}</strong>
            <label>Trang bắt đầu<Input value={value.cases[item._id]?.entryPath || ''} placeholder={item.e2e?.routeCoverage?.[0] || 'URL của môi trường'} onChange={(event) => assign(item._id, { entryPath: event.target.value })} /></label>
            <label>Phiên đăng nhập<Select value={value.cases[item._id]?.role || ''} onChange={(event) => assign(item._id, { role: event.target.value })}>
              <option value="">Theo Test Case</option><option value="guest">Khách</option>
              {(caseProfile?.roles || []).map(({ name: roleName }) => <option key={roleName}>{roleName}</option>)}
            </Select></label>
          </div>
        })}
      </div>
    </details>
    {selected.length > 0 && <details className="space-y-2 rounded-lg border p-3">
      <summary className="cursor-pointer font-semibold">Khai báo lệnh khi không thể tự nhận diện phần tử</summary>
      <p className="text-xs text-slate-500">Chỉ dùng khi cần chỉ định locator hoặc thao tác. Nếu thêm lệnh cho một case, ánh xạ toàn bộ các bước theo thứ tự và kết thúc bằng một kiểm tra kết quả.</p>
      <div className="max-h-96 space-y-2 overflow-auto">
        {selected.map((item) => <BrowserSteps key={item._id} testCase={item} steps={value.cases[item._id]?.steps || []} onChange={(steps) => assign(item._id, { steps })} />)}
      </div>
    </details>}
    <Button size="sm" variant="outline" disabled={!environment || !selected.length || checking} onClick={onCheck}>{checking ? 'Đang kiểm tra…' : 'Kiểm tra đầu vào'}</Button>
    {selected.filter(({ _id }) => checks[_id]).map(({ _id, title }) => <p key={_id} className={checks[_id].ok ? 'text-emerald-700' : 'text-rose-700'}><strong>{title}</strong> · {checks[_id].ok ? 'Đủ đầu vào' : checks[_id].error}</p>)}
  </section>
}
