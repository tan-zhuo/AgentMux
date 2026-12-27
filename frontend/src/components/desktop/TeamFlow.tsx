import { Fragment } from 'react'
import { ArrowDown } from 'lucide-react'
import type { TeamMode } from '../../lib/team'
import { useT } from '../../store/useI18n'
import { CliMark } from './CliMark'
import { defaultLinks, isCustomOrder, orderRows } from './order'

const modes = [
  ['review', 'reviewMode', 'team.reviewHint'],
  ['parallel', 'parallel', 'flow.parallel'],
  ['pipeline', 'pipeline', 'team.pipelineHint'],
] as const

interface Props {
  mode: TeamMode
  members: { cli: string; name: string; role: string }[]
  dependencies?: number[][]
  choose?: (mode: TeamMode) => void
}

export function TeamFlow({ mode, members, dependencies, choose }: Props) {
  const t = useT()
  const custom = dependencies && isCustomOrder(mode, dependencies)
  const links = dependencies ?? defaultLinks(mode, members.length)
  const rows = orderRows(links)
  const current = modes.find(([key]) => key === mode)!
  return (
    <>
      <h2>{t('team.desktopOrder')}</h2>
      {choose ? <div className="dt-modes" role="group" aria-label={t('team.mode')}>
        {modes.map(([key, label, hint]) => (
          <button key={key} aria-pressed={mode === key} onClick={() => choose(key)}
            title={t(hint)}>{t(`team.${label}`)}</button>
        ))}
      </div> : <p className="dt-readmode">{t(custom ? 'team.desktopCustom' : `team.${current[1]}`)}</p>}
      <div className="dt-flow">
        {rows.map((row, depth) => <Fragment key={depth}>
          {depth > 0 && (!custom && rows[depth - 1].length === 2 ?
            <svg className="dt-join" viewBox="0 0 320 48" preserveAspectRatio="none" aria-hidden>
              <path d="M77 0 V14Q77 21 84 21H236Q243 21 243 14V0M160 21V47 M155 41L160 47 165 41" fill="none" stroke="currentColor" strokeWidth="1.6" />
            </svg> : <ArrowDown className="dt-down" size={17} aria-hidden />)}
          <div className="dt-nodes">
            {row.map((i) => {
              const m = members[i]
              const name = m.cli || m.name || '#' + (i + 1)
              const detail = custom
                ? links[i].length ? t('team.depends') + ' ' + links[i].map((n) => '#' + n).join(', ') : t('team.independent')
                : m.role || m.name || t('team.select')
              return <div className="dt-node" key={i} title={`#${i + 1} · ${m.name} · ${detail}`}>
                <div>{m.cli && <CliMark cli={m.cli} />}<span>{custom && '#' + (i + 1) + ' '}{name}</span></div>
                <small>{detail}</small>
              </div>
            })}
          </div>
        </Fragment>)}
      </div>
      {!custom && <p>{t(current[2])}</p>}
    </>
  )
}
