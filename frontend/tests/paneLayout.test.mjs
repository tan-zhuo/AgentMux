import assert from 'node:assert/strict'
import test from 'node:test'
import { paneGrid, terminalWidth, navigationLimits, menuLimit, MENU_MIN, PROJECTS_MIN, INBOX_MIN } from '../src/lib/paneLayout.ts'

test('reserves space for one readable shell or a multi-column split', () => {
  assert.ok(terminalWidth(1) >= 600)
  assert.ok(terminalWidth(4) >= 2 * 330)
  assert.ok(terminalWidth(9) >= 3 * 330)
})

test('keeps the chosen axis in a roomy window and before measurement', () => {
  assert.deepEqual(paneGrid(2, 'rows', 1200, 800), { cols: 1, rows: 2 })
  assert.deepEqual(paneGrid(3, 'cols', 1200, 800), { cols: 3, rows: 1 })
  assert.deepEqual(paneGrid(6, 'cols', 0, 0), { cols: 3, rows: 2 })
  assert.deepEqual(paneGrid(6, 'rows', 1200, 800), { cols: 2, rows: 3 })
})

test('a narrow nine-way split cannot collapse to nine three-line strips', () => {
  assert.deepEqual(paneGrid(9, 'cols', 600, 618), { cols: 2, rows: 5 })
  assert.deepEqual(paneGrid(9, 'cols', 990, 618), { cols: 3, rows: 3 })
  assert.deepEqual(paneGrid(9, 'cols', 836, 523), { cols: 3, rows: 3 })
})

test('all counts fit their requested minimum on both axes whenever feasible', () => {
  for (let count = 1; count <= 9; count++) {
    for (const axis of ['cols', 'rows']) {
      for (const w of [330, 580, 660, 900, 990, 1400, 2500]) {
        for (const h of [176, 352, 440, 528, 800, 1750]) {
          const { cols, rows } = paneGrid(count, axis, w, h)
          assert.ok(cols * rows >= count && cols * (rows - 1) < count && cols <= count)
          if (Math.floor(w / 330) * Math.floor(h / 176) >= count) {
            assert.ok(w / cols >= 330 && h / rows >= 176)
          }
        }
      }
    }
  }
})

test('dock limits reserve the project list, conversation and terminal grid independently', () => {
  assert.ok(navigationLimits(1188, terminalWidth(1), 76).projects >= 236)
  assert.ok(navigationLimits(1024, terminalWidth(9), 64).projects < PROJECTS_MIN)
  assert.equal(navigationLimits(899, terminalWidth(1), 76).inbox, 0)
  for (const n of [1, 4, 9]) {
    const min = terminalWidth(n)
    for (let width = 640; width < 2400; width++) {
      const menu = menuLimit(width, min)
      assert.ok(menu >= MENU_MIN && menu <= 184)
      const { projects, inbox } = navigationLimits(width, min, menu)
      if (projects >= PROJECTS_MIN) {
        assert.ok(width - menu - projects >= Math.max(740, min))
        assert.ok(projects <= 440)
      }
      if (inbox >= INBOX_MIN) assert.ok(width - menu - inbox >= 550)
    }
  }
})
