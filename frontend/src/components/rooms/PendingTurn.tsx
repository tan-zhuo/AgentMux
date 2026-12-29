import { Clock3, Sparkles, Square } from 'lucide-react'
import { useFmt } from '../../store/useI18n'
import { Avatar, SelfAvatar } from './RoomParts'
import { useBossText } from './bossText'
import type { BossControl } from './useBoss'

// This is an in-memory preview. A successful turn replaces both rows with the
// persisted pair. Until then, never show a receipt or offer server actions.
export function PendingTurn({ boss, turn }: { boss:BossControl; turn:NonNullable<BossControl['pending']> }) {
  const bt = useBossText()
  const fmt = useFmt()
  const { person, draft, started, status } = turn
  const stopping = status === 'stopping'
  return <div className="rw-log mx-pending">
    <article className="rw-message rw-own rw-post">
      <SelfAvatar size={36}/>
      <div className="rw-message-content">
        <div className="rw-balloon-row">
          <div className="rw-balloon">
            {draft.quote && <div className="mx-quoted">{draft.quote.by} · {draft.quote.excerpt}</div>}
            <p className="line-clamp-6">{draft.text}</p>
          </div>
          <span className="mx-wait-icon" title={bt('notSaved')}><Clock3 size={14}/><span className="sr-only">{bt('notSaved')}</span></span>
        </div>
      </div>
    </article>
    <article className="rw-message rw-reply-message">
      {person ? <Avatar person={person}/> : <span className="ba-symbol"><Sparkles size={19}/></span>}
      <div className="rw-message-content">
        <div className="rw-sender"><strong>{person?.name || bt('title')}</strong><span className="rw-agent-mark">AI</span><time>{fmt.shortTime(started/1000)}</time></div>
        <div className="rw-balloon-row">
          <div className="rw-balloon">
            <span className="rw-typing" role="status"><i/><i/><i/><span>{bt(stopping?'stopping':'working')}</span></span>
          </div>
          <button className="mx-stop" disabled={stopping} onClick={() => void boss.stop()}>
            <Square size={11} fill="currentColor"/>{bt('stop')}
          </button>
        </div>
        {turn.stopError && <small role="alert">{turn.stopError}</small>}
      </div>
    </article>
  </div>
}
