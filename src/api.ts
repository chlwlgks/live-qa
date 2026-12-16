import { createClient } from '@supabase/supabase-js'
import { useCallback, useEffect, useRef, useState } from 'react'

export type Mode = 'audience' | 'admin' | 'stage'
export type Settings = {
  title: string
  moderated: boolean
  voting: boolean
  opened: boolean
}
export type Room = Settings & {
  code: string
  instance: string
  selected: number | null
  created: string
  listMode: boolean
  listSort: 'votes' | 'latest'
  listPage: number
  rotateFrom: string | null
}
export type Summary = Room & { visitors: number; count: number; pending: number }
export type Question = {
  id: number
  body: string
  created: string
  votes: number
  mine: boolean
  voted: boolean
  answered: boolean
  state: 'pending' | 'hidden' | 'published'
}
export type Snapshot = {
  rev: number
  full: boolean
  room: Room
  questions: Question[]
  visitors: number
  authors: number
  voters: number
}
type Args = Record<string, unknown>
const url = import.meta.env.VITE_SUPABASE_URL
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY
export const configured = !!url && key?.startsWith('sb_publishable_')
const baseOptions = { detectSessionInUrl: false, autoRefreshToken: false, persistSession: false }
const guest = configured
  ? createClient(url, key, { auth: { ...baseOptions, storageKey: 'liveqa-public' } })
  : null
let adminClient: ReturnType<typeof createClient> | undefined
export function auth() {
  if (!configured) throw Error('CONFIG')
  if (!adminClient)
    adminClient = createClient(url, key, {
      auth: {
        storageKey: 'liveqa-admin-' + new URL(url).hostname,
        storage: sessionStorage,
        detectSessionInUrl: false,
      },
    })
  return adminClient
}
export const loginEmail = 'admin@live-qa.example.com'

const tokens: Record<string, string> = {}
function device(code: string) {
  const name = 'liveqa:v1:' + code
  if (!tokens[name]) {
    try {
      tokens[name] = localStorage.getItem(name) || ''
    } catch {
      /* private browser */
    }
    if (!/^[a-f0-9]{64}$/.test(tokens[name])) {
      tokens[name] = Array.from(crypto.getRandomValues(new Uint8Array(32)), (n) =>
        n.toString(16).padStart(2, '0'),
      ).join('')
      try {
        localStorage.setItem(name, tokens[name])
      } catch {
        /* valid until reload */
      }
    }
  }
  return tokens[name]
}

const messages: Record<string, string> = {
  CONFIG: '서버 연결 설정이 필요합니다.',
  ADMIN_REQUIRED: '관리자 로그인이 필요합니다.',
  ROOM_NOT_FOUND: '질문방을 찾을 수 없습니다. 참여 코드를 확인해 주세요.',
  VOTING_OFF: '이 질문방에서는 공감을 받지 않습니다.',
  CLOSED: '지금은 공개된 질문만 볼 수 있어요.',
  DUPLICATE: '최근 2분 안에 같거나 비슷한 질문을 이미 등록했어요.',
  INVALID_ROOM: '질문방 이름을 확인해 주세요.',
  SLOW_DOWN: '잠시 후 다시 공감해 주세요.',
  QUESTION_NOT_FOUND: '더 이상 표시할 수 없는 질문입니다.',
  INVALID_QUESTION: '질문은 공백을 제외하고 한 글자 이상, 전체 300자까지 입력해 주세요.',
  INVALID_DEVICE: '참여 정보가 달라졌습니다. 질문방에 다시 들어와 주세요.',
  BAD_REQUEST: '요청을 처리할 수 없습니다. 현재 상태를 확인해 주세요.',
  RETRY: '다시 시도해 주세요.',
  TOO_MANY: '요청이 많습니다. 잠시 후 다시 시도해 주세요.',
}
export function explain(e: unknown) {
  const msg = e instanceof Error ? e.message : ''
  return messages[msg] || '서버에 연결할 수 없습니다. 네트워크를 확인해 주세요.'
}
async function rpc<T>(name: string, args: Args = {}, admin = false): Promise<T> {
  const client = admin ? auth() : guest
  if (!client) throw Error('CONFIG')
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 12000)
  try {
    const { data, error, status } = await client.rpc(name, args).abortSignal(controller.signal)
    if (error)
      throw Error(
        status === 429
          ? 'TOO_MANY'
          : admin && (status === 401 || status === 403)
            ? 'ADMIN_REQUIRED'
            : error.message,
      )
    return data as T
  } finally {
    clearTimeout(timer)
  }
}
export const rooms = () => rpc<Summary[]>('qa_rooms', {}, true)
export const manage = (action: string, room: Room | null, data: Args = {}) =>
  rpc<{ code: string }>(
    'qa_manage',
    { p_code: room?.code ?? null, p_action: action, p_data: { ...data, instance: room?.instance } },
    true,
  )
export const write = (room: Room, action: 'ask' | 'vote', data: Args) =>
  rpc<{ state?: string }>('qa_write', {
    p_code: room.code,
    p_instance: room.instance,
    p_token: device(room.code),
    p_action: action,
    p_data: data,
  })

function merge(prev: Snapshot | undefined, next: Partial<Snapshot>): Snapshot {
  if (!prev || next.full) return next as Snapshot
  if (!next.questions?.length) return { ...prev, ...next, questions: prev.questions }
  const byId = new Map(prev.questions.map((q) => [q.id, q]))
  next.questions.forEach((q) => byId.set(q.id, q))
  return { ...prev, ...next, questions: Array.from(byId.values()) }
}

// Guests never open a Realtime socket or create a Supabase Auth session.
// One in-flight request per screen. A concurrent user action schedules a fresh read.
export function useRoom(code: string, mode: Mode) {
  const [data, setData] = useState<Snapshot>()
  const [error, setError] = useState('')
  const [retrying, setRetrying] = useState(false)
  const run = useRef<() => void>(() => {})
  const reload = useCallback(() => run.current(), [])
  useEffect(() => {
    let current: Snapshot | undefined,
      stopped = false,
      busy = false,
      pending = false,
      fails = 0,
      linked = false
    let timer: number, trailing: number, signalTimer: number | undefined
    let channel: ReturnType<NonNullable<typeof guest>['channel']> | undefined
    function subscribe(room: Room) {
      if (!guest || mode === 'audience' || channel) return
      channel = guest
        .channel('qa-' + room.instance)
        .on('broadcast', { event: 'refresh' }, () => {
          if (signalTimer || stopped || document.hidden) return
          signalTimer = window.setTimeout(() => {
            signalTimer = undefined
            void load()
            clearTimeout(trailing)
            trailing = window.setTimeout(load, 950)
          }, 100)
        })
        .subscribe((state) => {
          linked = state === 'SUBSCRIBED'
        })
    }
    async function load() {
      if (stopped) return
      clearTimeout(timer)
      if (busy) {
        pending = true
        return
      }
      if (document.hidden && current) return
      busy = true
      try {
        const update = await rpc<Partial<Snapshot>>(
          'qa_sync',
          {
            p_code: code,
            p_mode: mode,
            p_token: mode === 'audience' ? device(code) : null,
            p_after: current?.rev || 0,
            p_instance: current?.room.instance ?? null,
          },
          mode === 'admin',
        )
        if (stopped) return
        fails = 0
        setRetrying(false)
        setError('')
        // Admin polls also return counts when the room revision is unchanged.
        const countsChanged =
          update.visitors !== undefined &&
          (update.visitors !== current?.visitors ||
            update.authors !== current?.authors ||
            update.voters !== current?.voters)
        if (update.room || countsChanged) {
          current = merge(current, update)
          setData(current)
          subscribe(current.room)
        }
      } catch (err) {
        if (stopped) return
        const reason = err instanceof Error ? err.message : ''
        if (['ROOM_NOT_FOUND', 'ADMIN_REQUIRED', 'CONFIG'].includes(reason)) {
          setData(undefined)
          setError(reason)
          stopped = true
          if (channel) void guest?.removeChannel(channel)
          return
        }
        ++fails
        setRetrying(true)
        if (!current) setError(reason || 'NETWORK')
      } finally {
        busy = false
        if (!stopped) {
          const interval = fails
            ? Math.min(30000, 2000 * 2 ** Math.min(4, fails))
            : mode === 'audience'
              ? 4300
              : linked
                ? 6500
                : 1700
          timer = window.setTimeout(
            load,
            pending ? 0 : interval + Math.random() * (mode === 'audience' ? 1400 : 450),
          )
          pending = false
        }
      }
    }
    run.current = load
    void load()
    document.addEventListener('visibilitychange', load)
    window.addEventListener('online', load)
    return () => {
      stopped = true
      clearTimeout(timer)
      clearTimeout(trailing)
      clearTimeout(signalTimer)
      if (channel) void guest?.removeChannel(channel)
      document.removeEventListener('visibilitychange', load)
      window.removeEventListener('online', load)
    }
  }, [code, mode])
  return { data, error, retrying, reload }
}
