import assert from 'node:assert/strict'
import test from 'node:test'
import { defaultLinks, isCustomOrder, orderRows } from '../src/components/desktop/order.ts'

test('the desktop preview matches the 1-based team workflow dependencies', () => {
  assert.deepEqual(defaultLinks('review', 3), [[], [], [1, 2]])
  assert.deepEqual(defaultLinks('parallel', 3), [[], [], []])
  assert.deepEqual(defaultLinks('pipeline', 3), [[], [1], [2]])
  assert.deepEqual(orderRows(defaultLinks('review', 2)), [[0], [1]])
  assert.deepEqual(orderRows(defaultLinks('pipeline', 4)), [[0], [1], [2], [3]])
  assert.deepEqual(orderRows(defaultLinks('parallel', 4)), [[0, 1, 2, 3]])
  assert.deepEqual(defaultLinks('review', 12)[11], Array.from({ length: 11 }, (_, i) => i + 1))
})

test('edited dependencies determine the preview, including branches and joins', () => {
  assert.deepEqual(orderRows([[], [1], [1], [3, 2], [], [5]]), [[0, 4], [1, 2, 5], [3]])
})

test('show custom dependencies on both layouts when they differ from the preset', () => {
  assert.equal(isCustomOrder('review', [[], [], [2, 1]]), false)
  assert.equal(isCustomOrder('review', [[], [], [2]]), true)
  assert.equal(isCustomOrder('parallel', [[], [1]]), true)
  assert.equal(isCustomOrder('pipeline', [[], [1], [1]]), true)
})
