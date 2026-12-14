import { useCallback, useEffect, useState, type ReactNode } from 'react'
import {
  ArrowRight,
  Check,
  ChevronRight,
  Eye,
  EyeOff,
  KeyRound,
  LockKeyhole,
  LogOut,
  MessageCircleQuestion,
  Plus,
  UsersRound,
} from 'lucide-react'
import {
  auth,
  configured,
  explain,
  loginEmail,
  manage,
  rooms,
  type Room,
  type Settings,
  type Summary,
} from './api'
import { Back, Header, Loading, Modal, Share, Status, date, niceCode, toast } from './shared'
import { Control } from './Control'

function Password({ change = false, done }: { change?: boolean; done: () => void }) {
  const [value, setValue] = useState(''),
    [confirm, setConfirm] = useState(''),
    [show, setShow] = useState(false)
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  async function submit() {
    if (busy) return
    if (change && (value.length < 12 || value !== confirm)) {
      setError('12자 이상으로 두 칸에 같은 비밀번호를 입력해 주세요.')
      return
    }
    setBusy(true)
    setError('')
    try {
      const { error } = change
        ? await auth().auth.updateUser({ password: value })
        : await auth().auth.signInWithPassword({ email: loginEmail, password: value })
      if (error) {
        setError(
          error.status === 429
            ? '로그인 요청이 많습니다. 잠시 후 시도해 주세요.'
            : change
              ? '기존과 다른 새 비밀번호를 사용해 주세요.'
              : '비밀번호를 확인해 주세요.',
        )
        return
      }
      if (change) toast('비밀번호를 변경했습니다.')
      done()
    } catch {
      setError('네트워크 연결을 확인해 주세요.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <form
      className="form"
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
    >
      <input type="email" autoComplete="username" value={loginEmail} hidden readOnly />
      <label>
        {change ? '새 비밀번호' : '관리자 비밀번호'}
        <span className="pass">
          <input
            aria-label={change ? '새 비밀번호' : '관리자 비밀번호'}
            type={show ? 'text' : 'password'}
            className="field"
            autoComplete={change ? 'new-password' : 'current-password'}
            required
            value={value}
            placeholder={change ? '12자 이상' : '비밀번호 입력'}
            onChange={(e) => setValue(e.target.value)}
          />
          <button
            type="button"
            aria-label={show ? '비밀번호 가리기' : '비밀번호 보기'}
            onClick={() => setShow(!show)}
          >
            {show ? <EyeOff /> : <Eye />}
          </button>
        </span>
      </label>
      {change && (
        <label>
          새 비밀번호 확인
          <input
            type="password"
            autoComplete="new-password"
            className="field"
            value={confirm}
            required
            onChange={(e) => setConfirm(e.target.value)}
          />
        </label>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <button className="primary wide" disabled={busy || !value}>
        {busy ? '확인 중' : change ? '비밀번호 변경' : '로그인'}
        <ArrowRight />
      </button>
    </form>
  )
}
export function Admin({ code }: { code?: string }) {
  const [signed, setSigned] = useState<boolean>(),
    [change, setChange] = useState(false)
  const [expired, setExpired] = useState(false)
  useEffect(() => {
    if (!configured) return
    const { data } = auth().auth.onAuthStateChange((_, session) => setSigned(!!session))
    return () => data.subscription.unsubscribe()
  }, [])
  const logout = useCallback(async () => {
    setSigned(false)
    await auth().auth.signOut({ scope: 'local' })
    location.hash = '/admin'
  }, [])
  const denied = useCallback(() => {
    setExpired(true)
    void logout()
  }, [logout])
  if (!configured || signed === undefined) return <Loading error={configured ? '' : 'CONFIG'} />
  if (!signed)
    return (
      <>
        <Header>
          <Back href="#/">참여하기</Back>
        </Header>
        <main className="page center">
          <section className="panel narrow login">
            <div className="login-icon">
              <LockKeyhole />
            </div>
            <h1>관리자 로그인</h1>
            <p className="muted">질문방을 만들고 실시간 질문을 관리하세요.</p>
            {expired && <p className="error">관리자 권한을 확인한 뒤 다시 로그인해 주세요.</p>}
            <Password
              done={() => {
                setExpired(false)
                setSigned(true)
              }}
            />
          </section>
        </main>
      </>
    )
  const head = (
    <Header>
      <button className="plain help" aria-label="비밀번호 변경" onClick={() => setChange(true)}>
        <KeyRound />
        <span>비밀번호 변경</span>
      </button>
      <button className="soft small" onClick={() => void logout()}>
        <LogOut />
        로그아웃
      </button>
    </Header>
  )
  return (
    <>
      {change && (
        <Modal title="비밀번호 변경" close={() => setChange(false)}>
          <Password change done={() => setChange(false)} />
        </Modal>
      )}
      {code ? (
        <Control code={code} head={head} denied={denied} key={code} />
      ) : (
        <RoomList head={head} denied={denied} />
      )}
    </>
  )
}

function RoomList({ head, denied }: { head: ReactNode; denied: () => void }) {
  const [list, setList] = useState<Summary[]>()
  const [create, setCreate] = useState(false),
    [error, setError] = useState('')
  useEffect(() => {
    let ended = false,
      t: number
    async function get() {
      clearTimeout(t)
      if (document.hidden) return
      try {
        const result = await rooms()
        if (!ended) {
          setList(result)
          setError('')
        }
      } catch (e) {
        if (ended) return
        if (e instanceof Error && e.message === 'ADMIN_REQUIRED') denied()
        else setError(explain(e))
      } finally {
        if (!ended) t = window.setTimeout(get, 12000)
      }
    }
    void get()
    document.addEventListener('visibilitychange', get)
    return () => {
      ended = true
      clearTimeout(t)
      document.removeEventListener('visibilitychange', get)
    }
  }, [denied])
  return (
    <>
      {head}
      <main className="shell dashboard">
        <div className="row spread dash-title">
          <div>
            <h1>내 질문방</h1>
            <p className="muted">질문방을 선택해 접수와 발표를 관리하세요.</p>
          </div>
          <button className="primary" onClick={() => setCreate(true)}>
            <Plus />
            질문방 만들기
          </button>
        </div>
        {error && <p className="error">{error}</p>}
        {!list && !error && <div className="spinner" />}
        {list?.length === 0 && (
          <section className="panel empty intro">
            <img src="./bubbles.svg" alt="" />
            <h2>첫 질문방을 만들어 보세요.</h2>
            <p>질문방마다 참여 코드와 QR 코드가 자동으로 생성됩니다.</p>
          </section>
        )}
        <div className="room-grid">
          {list?.map((room) => (
            <article key={room.instance} className="panel summary">
              <a href={'#/admin/' + room.code}>
                <div className="row spread">
                  <Status room={room} />
                  <small>{date(room.created)}</small>
                </div>
                <h2>
                  {room.title}
                  <ChevronRight />
                </h2>
                <div className="row counts">
                  <span>
                    <UsersRound />
                    참여 {room.visitors}
                  </span>
                  <span>
                    <MessageCircleQuestion />
                    질문 {room.count}
                  </span>
                  {!!room.pending && <span className="badge amber">승인 대기 {room.pending}</span>}
                </div>
              </a>
              <div className="row spread">
                <span>
                  참여 코드 <b>{niceCode(room.code)}</b>
                </span>
                <Share room={room} />
              </div>
            </article>
          ))}
        </div>
        {create && <Editor close={() => setCreate(false)} />}
      </main>
    </>
  )
}

const defaults: Settings = {
  title: '',
  note: '',
  moderated: false,
  voting: true,
  cooldown: 15,
  opened: true,
}
export function Editor({ room, close, saved }: { room?: Room; close: () => void; saved?: () => void }) {
  const [values, set] = useState<Settings>(
    room
      ? {
          title: room.title,
          note: room.note,
          moderated: room.moderated,
          voting: room.voting,
          cooldown: room.cooldown,
          opened: room.opened,
        }
      : defaults,
  )
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false)
  async function submit() {
    if (busy || !values.title.trim()) return
    setBusy(true)
    try {
      const result = await manage(room ? 'edit' : 'create', room || null, values)
      if (!room) location.hash = '/admin/' + result.code
      else {
        saved?.()
        toast('설정을 저장했습니다.')
      }
      close()
    } catch (e) {
      setError(explain(e))
    } finally {
      setBusy(false)
    }
  }
  function toggle(id: 'moderated' | 'voting' | 'opened', title: string, hint: string) {
    return (
      <label className="toggle">
        <span>
          {title}
          <small>{hint}</small>
        </span>
        <input
          type="checkbox"
          role="switch"
          aria-label={title}
          checked={values[id]}
          onChange={(e) => set({ ...values, [id]: e.target.checked })}
        />
      </label>
    )
  }
  return (
    <Modal title={room ? '질문방 설정' : '새 질문방'} close={close}>
      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        <label>
          질문방 이름
          <input
            className="field"
            placeholder="강의나 모임 이름"
            autoFocus
            required
            maxLength={60}
            value={values.title}
            onChange={(e) => set({ ...values, title: e.target.value })}
          />
        </label>
        <label>
          안내 문구 <span className="hint">선택</span>
          <textarea
            rows={2}
            maxLength={200}
            className="field"
            placeholder="참여자에게 전할 내용을 입력하세요."
            value={values.note}
            onChange={(e) => set({ ...values, note: e.target.value })}
          />
        </label>
        <div className="toggles">
          {!room && toggle('opened', '바로 접수 시작', '끄면 직접 접수를 시작할 수 있어요.')}
          {toggle('moderated', '질문 사전 승인', '새 질문은 관리자가 승인한 후 공개됩니다.')}
          {toggle('voting', '공감 투표', '끄면 기존 투표 수는 보관되고 화면에서 숨겨집니다.')}
          <label className="row spread">
            질문 등록 간격
            <select value={values.cooldown} onChange={(e) => set({ ...values, cooldown: +e.target.value })}>
              {[5, 15, 30, 60].map((s) => (
                <option value={s} key={s}>
                  {s}초
                </option>
              ))}
            </select>
          </label>
        </div>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <button className="primary wide" disabled={busy || !values.title.trim()}>
          {room ? <Check /> : <Plus />}
          {room ? '저장하기' : '질문방 만들기'}
        </button>
      </form>
    </Modal>
  )
}
