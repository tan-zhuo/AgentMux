import test from 'node:test'
import assert from 'node:assert/strict'
import { combineMessages, participants } from '../src/lib/rooms.ts'
import { emojiOnly, emojiSearchEnter, insertRange, isBuiltin, packItems, recentItems, searchEmoji } from '../src/lib/expressions.ts'

test('emoji search, recent choices and picker identities handle compound emoji and untrusted history', () => {
  assert.deepEqual(searchEmoji('😀'), ['😀'])
  assert.ok(searchEmoji('heart').includes('❤️'))
  assert.ok(searchEmoji('爱心').includes('💖'))
  assert.ok(searchEmoji('收到').includes('👍'))
  assert.equal(searchEmoji('not an emoji').length, 0)
  assert.deepEqual(recentItems(['unknown', '❤️', 'fox-02', '❤️', 'custom-private'], 'fox-02'), ['fox-02', '❤️'])
  for (const id of [...packItems('fox'), ...packItems('bun')]) assert.ok(isBuiltin(id))
  for (const id of ['fox-17', 'bun-00', 'fox-1', 'fox-10.1']) assert.ok(!isBuiltin(id))
  for (const item of ['👍🏽', '🎉 🥳', '👩‍💻', '❤️']) assert.ok(emojiOnly(item))
  assert.ok(!emojiOnly('🚀🚀🚀🚀'))
  assert.ok(!emojiOnly('test 💞'))
})

test('emoji searches prefer exact meanings across languages and Enter cannot send recent stickers', () => {
  const enter = { key: 'Enter', isComposing: false, keyCode: 13 }
  for (const q of ['谢谢', '感謝', 'ありがとう', ' Thanks ']) assert.deepEqual(searchEmoji(q), ['🙏'])
  assert.deepEqual(searchEmoji('猫'), ['🐱'])
  assert.deepEqual(searchEmoji('哭'), ['😢', '😭'])
  assert.deepEqual(searchEmoji('❤'), ['❤️'])
  assert.deepEqual(searchEmoji('👩‍💻'), ['👩‍💻'])
  assert.deepEqual(searchEmoji('fire'), ['🔥'])
  assert.equal(emojiSearchEnter('敬礼', enter), '🫡')
  for (const query of ['', '   ', 'fox-01', 'unknown', '\uFE0F']) assert.equal(emojiSearchEnter(query, enter), undefined)
  for (const event of [{ key: 'Tab' }, { isComposing: true }, { keyCode: 229 }]) {
    assert.equal(emojiSearchEnter('猫', { ...enter, ...event }), undefined)
  }
})

test('selection and caret offsets use textarea UTF-16 units, reject overflow rather than split a glyph', () => {
  assert.deepEqual(insertRange('甲👋乙', 1, 3, '🧑‍💻'), { text: '甲🧑‍💻乙', start: 6, end: 6 })
  assert.deepEqual(insertRange('甲👋乙', 1, 3, '**', '**'), { text: '甲**👋**乙', start: 3, end: 5 })
  assert.equal(insertRange('x'.repeat(3999), 0, 0, '😀'), null)
})

test('a late page cannot restore removed reactions or erase a later team revision', () => {
  const post = { id: 15, roomId: 'all', runRevision: 3, reactionRevision: 4 }
  const older = { ...post, runRevision: 6, reactionRevision: 1, reactions: [{ emoji: '👀' }] }
  for (const [a, b] of [[post, older], [older, post]]) {
    const [merged] = combineMessages([a], [b], 'all')
    assert.equal(merged.reactionRevision, 4)
    assert.equal(merged.runRevision, 6)
    assert.equal(merged.reactions, undefined)
  }
})

test('the confirmation shows only company and direct department knowledge, never disabled material', () => {
  const tasks = ['lead', 'tester', 'new'].map(id => ({ agent: { id, name: id } }))
  const directory = { profiles: [{ agentId: 'lead', departmentId: 'one' }, { agentId: 'tester', departmentId: 'two' }],
    departments: [{ id: 'one' }, { id: 'two', parentId: 'one' }], groups: [],
    knowledge: ['', 'one', 'two'].flatMap(departmentId => [true, false].map(enabled => ({ departmentId, enabled }))) }
  assert.deepEqual(participants(tasks, directory, 'all').map(p => p.knowledge.map(k => k.departmentId)),
    [['', 'one'], ['', 'two'], ['']])
})
