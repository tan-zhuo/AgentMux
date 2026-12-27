import { confirmLeavingEditors } from '../lib/unsaved'
import { Window } from '@wailsio/runtime'
import clsx from 'clsx'
import { useEffect, useState } from 'react'
import { isDesktop } from '../lib/api'
import { useAppStore } from '../store/useAppStore'
import { useT } from '../store/useI18n'
import './desktop/resources.css'

type Light = 'close' | 'minimise' | 'zoom'

const lightColor: Record<Light, { fill: string; ring: string; glyph: string }> = {
  close: { fill: '#ff5f57', ring: '#e0443e', glyph: '#4d0000' },
  minimise: { fill: '#febc2e', ring: '#dea123', glyph: '#985712' },
  zoom: { fill: '#28c840', ring: '#1aab29', glyph: '#0a5c14' },
}

/**
 * macOS-style traffic lights for a frameless window.
 *
 * The glyphs only appear while the pointer is over the cluster, matching macOS
 * where the buttons read as plain dots until you go for them, and the whole
 * cluster desaturates when the window loses focus.
 */
function TrafficLight({
  kind,
  label,
  focused,
  hovered,
  maximised,
  onClick,
}: {
  kind: Light
  label: string
  focused: boolean
  hovered: boolean
  maximised: boolean
  onClick: () => void
}) {
  const c = lightColor[kind]
  const inactive = !focused

  return (
    // Deliberately no tooltip, native or ours: macOS shows none on these, and
    // the dots are their own explanation.
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className="no-drag-region relative block h-3 w-3 rounded-capsule transition-[background-color,box-shadow] duration-[var(--duration-base)] ease-[var(--ease-out)]"
      style={{
        // The lit colours are macOS's and stay fixed across themes — that is
        // what makes them recognisable. Only the unfocused grey follows the theme.
        backgroundColor: inactive ? 'var(--d-muted)' : c.fill,
        boxShadow: inactive ? 'none' : `inset 0 0 0 0.5px ${c.ring}`,
      }}
    >
      <svg
        viewBox="0 0 12 12"
        className={clsx(
          'absolute inset-0 h-3 w-3 transition-opacity duration-[var(--duration-quick)]',
          hovered && !inactive ? 'opacity-100' : 'opacity-0',
        )}
        aria-hidden
      >
        {kind === 'close' && (
          <path
            d="M4 4 L8 8 M8 4 L4 8"
            stroke={c.glyph}
            strokeWidth={1.4}
            strokeLinecap="round"
            fill="none"
          />
        )}
        {kind === 'minimise' && (
          <path
            d="M3.3 6 H8.7"
            stroke={c.glyph}
            strokeWidth={1.4}
            strokeLinecap="round"
            fill="none"
          />
        )}
        {kind === 'zoom' &&
          (maximised ? (
            // Restore: triangles folded back toward the centre.
            <g fill={c.glyph}>
              <path d="M3.2 8.8 H6.4 L3.2 5.6 Z" />
              <path d="M8.8 3.2 H5.6 L8.8 6.4 Z" />
            </g>
          ) : (
            // Zoom: triangles pushing out to opposite corners. They must not
            // meet in the middle or the pair reads as one filled blob.
            <g fill={c.glyph}>
              <path d="M3.1 3.1 H6.3 L3.1 6.3 Z" />
              <path d="M8.9 8.9 H5.7 L8.9 5.7 Z" />
            </g>
          ))}
      </svg>
    </button>
  )
}

/**
 * The window's own title bar. The window is frameless so that these controls
 * replace the platform ones; everything outside the buttons drags the window.
 */
export function TitleBar() {
  const t = useT()
  const overview = useAppStore((s) => s.overview)
  const tabs = useAppStore((s) => s.tabs)
  const activeTabId = useAppStore((s) => s.activeTabId)
  const [focused, setFocused] = useState(true)
  const [hovered, setHovered] = useState(false)
  const [maximised, setMaximised] = useState(false)

  useEffect(() => {
    const on = () => setFocused(true)
    const off = () => setFocused(false)
    window.addEventListener('focus', on)
    window.addEventListener('blur', off)
    return () => {
      window.removeEventListener('focus', on)
      window.removeEventListener('blur', off)
    }
  }, [])

  const syncMaximised = () => {
    if (!isDesktop) return
    void Window.IsMaximised()
      .then(setMaximised)
      .catch(() => {})
  }

  useEffect(() => {
    if (!isDesktop) return
    syncMaximised()
    window.addEventListener('resize', syncMaximised)
    return () => window.removeEventListener('resize', syncMaximised)
  }, [])

  if (!isDesktop) return null
  const active = tabs.find((t) => t.id === activeTabId)

  return (
    <header className="drag-region dr-title">
      <div
        className="no-drag-region dr-controls"
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
      >
        <TrafficLight
          kind="close"
          label={t('window.close')}
          focused={focused}
          hovered={hovered}
          maximised={maximised}
          onClick={async () => { if (await confirmLeavingEditors()) await Window.Close() }}
        />
        <TrafficLight
          kind="minimise"
          label={t('window.minimise')}
          focused={focused}
          hovered={hovered}
          maximised={maximised}
          onClick={() => void Window.Minimise()}
        />
        <TrafficLight
          kind="zoom"
          label={maximised ? t('window.restore') : t('window.zoom')}
          focused={focused}
          hovered={hovered}
          maximised={maximised}
          onClick={() => {
            void Window.ToggleMaximise().then(syncMaximised)
          }}
        />
      </div>
      {!overview && active && (
        <span>{active.title}</span>
      )}
    </header>
  )
}
