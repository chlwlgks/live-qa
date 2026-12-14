import { lazy, Suspense, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Home } from './Home'
import { Audience } from './Audience'
import { Loading } from './shared'
import './style.css'

const Admin = lazy(() => import('./Admin').then((m) => ({ default: m.Admin })))
const Stage = lazy(() => import('./Stage').then((m) => ({ default: m.Stage })))

function App() {
  const [hash, setHash] = useState(location.hash)
  useEffect(() => {
    // CSS stops automatically, but an in-flight Web Animation keeps playing.
    const reduced = matchMedia('(prefers-reduced-motion: reduce)')
    function stopMotion() {
      if (reduced.matches) document.getAnimations?.().forEach((motion) => motion.cancel())
    }
    reduced.addEventListener('change', stopMotion)
    return () => reduced.removeEventListener('change', stopMotion)
  }, [])
  useEffect(() => {
    function change() {
      setHash(location.hash)
      window.scrollTo(0, 0)
    }
    window.addEventListener('hashchange', change)
    return () => window.removeEventListener('hashchange', change)
  }, [])
  const [, view, code] = hash.match(/^#\/(admin|room|screen)(?:\/(\d{6}))?\/?$/) || []
  useEffect(() => {
    const prefix =
      view === 'admin' ? '관리자' : view === 'screen' ? '발표 화면' : view === 'room' ? '질문방' : ''
    document.title = prefix ? prefix + ' · 실시간 Q&A' : '실시간 Q&A'
  }, [view])
  return (
    <Suspense fallback={<Loading />}>
      {view === 'admin' ? (
        <Admin code={code} />
      ) : view === 'room' && code ? (
        <Audience code={code} key={code} />
      ) : view === 'screen' && code ? (
        <Stage code={code} key={code} />
      ) : (
        <Home />
      )}
    </Suspense>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
