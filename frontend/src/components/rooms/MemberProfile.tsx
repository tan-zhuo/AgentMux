import { useContext, type ReactNode } from 'react'
import { useT } from '../../store/useI18n'
import { MemberProfile, type MemberRef } from './memberContext'

export function ProfileButton({ kind = 'workspace', person, children, className = 'rw-headshot', title }: {
  kind?: MemberRef['kind']
  person: Pick<MemberRef, 'name' | 'id'>
  children: ReactNode
  className?: string
  title?: string
}) {
  const open = useContext(MemberProfile)
  const t = useT()
  if (!open) return children
  const { id, name } = person
  return <button type="button" className={className} data-profile={kind} title={title || name}
    aria-label={t('room.aiProfile') + ' · ' + name} aria-haspopup="dialog"
    onClick={event => {
      event.stopPropagation()
      open({ kind, id, name, origin:event.currentTarget.getBoundingClientRect() })
    }}>{children}</button>
}
