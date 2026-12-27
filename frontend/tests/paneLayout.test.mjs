import assert from 'node:assert/strict'
import test from 'node:test'
import { paneGrid, railWidth, terminalWidth } from '../src/lib/paneLayout.ts'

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

test('desktop navigation collapses before it squeezes a nine-pane grid', () => {
  assert.equal(railWidth(1440, false, terminalWidth(1)), 230)
  assert.equal(railWidth(1024, false, terminalWidth(9)), 64)
  assert.equal(railWidth(1024, false, terminalWidth(1)), 177)
  assert.equal(railWidth(1520, true, terminalWidth(1)), 64)
  assert.equal(railWidth(512, false, terminalWidth(1)), 0)
})
