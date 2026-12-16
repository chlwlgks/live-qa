import { useCallback, useEffect, useState, type ReactNode } from 'react'
import {
  ArrowRight,
  Check,
  ChevronRight,
  Copy,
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
import { Back, Header, Loading, Modal, RoomCode, Share, Status, date } from './shared'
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
          <section className="login">
            <div className="login-icon">
              <LockKeyhole />
            </div>
            <h1>관리자 로그인</h1>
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
  const [create, setCreate] = useState<'new' | Room | null>(null),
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
          <h1>내 질문방</h1>
          <button className="primary" onClick={() => setCreate('new')}>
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
                <RoomCode code={room.code} />
                <div className="row">
                  <button className="soft small" onClick={() => setCreate(room)}>
                    <Copy />
                    복제
                  </button>
                  <Share room={room} />
                </div>
              </div>
            </article>
          ))}
        </div>
        {create && (
          <Editor source={create === 'new' ? undefined : create} close={() => setCreate(null)} />
        )}
      </main>
    </>
  )
}

const defaults: Settings = {
  title: '',
  moderated: false,
  voting: true,
  opened: true,
}
const titleLimit = 60

function copyTitle(title: string) {
  const suffix = ' (복사본)'
  const prefix = title.slice(0, titleLimit - suffix.length).replace(/[\uD800-\uDBFF]$/, '')
  return prefix.trimEnd() + suffix
}

export function Editor({
  room, source, close, saved,
}: {
  room?: Room
  source?: Room
  close: () => void
  saved?: () => void
}) {
  const [includeQuestions, setIncludeQuestions] = useState(true)
  const [values, set] = useState<Settings>(() => {
    const { title, moderated, voting, opened } = room ?? source ?? defaults
    return { title: source ? copyTitle(title) : title, moderated, voting, opened }
  })
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false)
  async function submit() {
    if (busy || !values.title.trim()) return
    setBusy(true)
    try {
      const result = source && includeQuestions
        ? await manage('duplicate', source, values)
        : await manage(room ? 'edit' : 'create', room ?? null, values)
      if (!room) location.hash = '/admin/' + result.code
      else saved?.()
      close()
    } catch (e) {
      setError(explain(e))
    } finally {
      setBusy(false)
    }
  }
  function toggle(id: 'moderated' | 'voting' | 'opened' | 'includeQuestions', title: string, hint: string) {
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
          checked={id === 'includeQuestions' ? includeQuestions : values[id]}
          onChange={(e) => {
            if (id === 'includeQuestions') setIncludeQuestions(e.target.checked)
            else set({ ...values, [id]: e.target.checked })
          }}
        />
      </label>
    )
  }
  return (
    <Modal title={room ? '질문방 설정' : source ? '질문방 복제' : '새 질문방'} close={close}>
      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        {source && (
          <p className="hint">새 참여 코드가 발급되며 참여 기기 수와 공감 수는 0부터 시작합니다.</p>
        )}
        <label>
          질문방 이름
          <input
            className="field"
            placeholder="강의나 모임 이름"
            autoFocus
            required
            maxLength={titleLimit}
            value={values.title}
            onChange={(e) => set({ ...values, title: e.target.value })}
          />
        </label>
        <div className="toggles">
          {source && toggle('includeQuestions', '기존 질문 복제', '승인 대기·숨김 질문과 답변 완료 상태도 그대로 복사합니다.')}
          {!room && toggle('opened', '바로 질문 받기', '끄면 나중에 관리 화면에서 ‘질문 받기’를 눌러 시작할 수 있어요.')}
          {toggle('moderated', '질문 사전 승인', '새 질문은 관리자가 승인한 후 공개됩니다.')}
          {toggle('voting', '공감 투표', room ? '끄면 기존 투표 수는 보관되고 화면에서 숨겨집니다.' : '참여자가 질문에 공감할 수 있습니다.')}
        </div>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <button className="primary wide" disabled={busy || !values.title.trim()}>
          {room ? <Check /> : source ? <Copy /> : <Plus />}
          {room ? '저장하기' : source ? '복제하기' : '질문방 만들기'}
        </button>
      </form>
    </Modal>
  )
}
