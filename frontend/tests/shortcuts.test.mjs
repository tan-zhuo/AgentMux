import assert from 'node:assert/strict'
import test from 'node:test'
import { desktopShortcut } from '../src/lib/shortcuts.ts'

const ctrl = (key, mods = {}, terminal = true) => desktopShortcut({ key, ctrlKey: true, ...mods }, terminal)

test('terminal shortcuts respect tmux, AltGr, IME and interrupted key handling', () => {
  assert.equal(ctrl('b'), undefined)
  assert.equal(ctrl('B', { shiftKey: true }), 'tree')
  assert.equal(ctrl('b', {}, false), 'tree')
  assert.equal(desktopShortcut({ key: 'b', metaKey: true }, true), 'tree')
  assert.equal(ctrl('k'), 'palette')
  assert.equal(ctrl('c'), undefined)
  assert.equal(ctrl('|', { altKey: true, code: 'Backslash' }), undefined)
  assert.equal(ctrl('k', { isComposing: true }), undefined)
  assert.equal(ctrl('Enter', { defaultPrevented: true, shiftKey: true }), undefined)
})

test('split, zoom and focus keys have a single owner inside the terminal', () => {
  assert.equal(ctrl('\\'), 'split')
  assert.equal(ctrl('|', { shiftKey: true }), 'closePane')
  assert.equal(ctrl('§', { shiftKey: true, code: 'Backslash' }), 'closePane')
  assert.equal(ctrl('Enter', { shiftKey: true }), 'zoom')
  assert.equal(ctrl('Enter'), undefined)
  assert.equal(ctrl('ArrowRight', { altKey: true }), 'next')
  assert.equal(ctrl('ArrowUp', { altKey: true }), 'previous')
  assert.equal(ctrl('ArrowRight'), undefined)
})

test('settings can open from the terminal and project view without capturing AltGr or IME input', () => {
  assert.equal(ctrl(','), 'settings')
  assert.equal(desktopShortcut({ key: ',', metaKey:true }, false), 'settings')
  assert.equal(ctrl(',', {altKey:true}), undefined)
  assert.equal(ctrl(',', {shiftKey:true}), undefined)
  assert.equal(ctrl(',', {isComposing:true}), undefined)
})
