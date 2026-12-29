import { Window } from '@wailsio/runtime'
import { create } from 'zustand'
import { isShellDesktop, tree } from '../lib/api'
import { defaultThemeId, getTheme, hexToRgb, type Theme } from '../lib/themes'

const SETTING_KEY = 'theme'

/**
 * Writes a theme onto the document. Tailwind's utilities all dereference these
 * custom properties, so this one function re-colours every component.
 */
export function applyTheme(theme: Theme) {
  const root = document.documentElement
  for (const [token, value] of Object.entries(theme.colors)) {
    root.style.setProperty(`--color-${token}`, value)
  }
  // Drives native scrollbars, form controls and the webview's own default paint.
  root.style.colorScheme = theme.mode
  root.dataset.theme = theme.id
  // Light and dark differ in more than tokens — a cursor that is legible over a
  // dark terminal is not legible over a pale one — so the mode is addressable
  // from CSS on its own, rather than every rule listing the light theme ids.
  root.dataset.mode = theme.mode

  // Paint the native window frame to match, so resizing does not flash the old
  // colour behind the webview.
  if (!isShellDesktop) return
  const { r, g, b } = hexToRgb(theme.window)
  void Window.SetBackgroundColour(r, g, b, 255).catch(() => {})
}

interface ThemeState {
  themeId: string
  theme: Theme
  /** Loads the persisted choice and applies it. */
  init: () => Promise<void>
  setTheme: (id: string) => void
}

// Reading settings, capturing a frame and saving a choice can all finish
// after the next click. Only the current request may paint or start a write.
let revision = 0
let saving = Promise.resolve()

export const useTheme = create<ThemeState>((set) => ({
  themeId: defaultThemeId,
  theme: getTheme(defaultThemeId),

  async init() {
    const request = revision
    let id = defaultThemeId
    try {
      id = await tree.getSetting(SETTING_KEY, defaultThemeId)
    } catch {
      /* first run, or the store is unavailable — the default is fine */
    }
    if (request !== revision) return
    const theme = getTheme(id)
    applyTheme(theme)
    set({ themeId: theme.id, theme })
  },

  setTheme(id) {
    const theme = getTheme(id)
    const request = ++revision
    let applied = false
    const apply = () => {
      if (applied || request !== revision) return
      applied = true
      applyTheme(theme)
      set({ themeId: theme.id, theme })
    }

    // WebKitGTK 2.52 can SIGSEGV in the UI process during a root snapshot.
    // A JS exception handler cannot recover that process. Keep both the CSS
    // and native background updates, but never request the snapshot there.
    const linuxWebview = isShellDesktop && /Linux/i.test(navigator.platform || navigator.userAgent)
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    if (linuxWebview || reduced || !document.startViewTransition || document.hidden ||
        document.documentElement.dataset.theme === theme.id) {
      apply()
    } else {
      try {
        const transition = document.startViewTransition(apply)
        // A second click can skip a transition before its snapshot is ready.
        void transition.ready.catch(apply)
        window.setTimeout(apply, 250)
      } catch {
        apply()
      }
    }
    saving = saving.then(async () => {
      if (request === revision) await tree.setSetting(SETTING_KEY, theme.id)
    }).catch(() => {})
  },
}))
