import test from 'node:test'
import assert from 'node:assert/strict'
import { searchRoom } from '../src/components/rooms/roomSearch.ts'

const directory = {
  groups: [{id:'x', scopeStamp:'first', memberIds:['alice']}, {id:'legacy',memberIds:[]}],
  departments: [{id:'d'}],
  knowledge: [{id:'note', departmentId:'d'}],
  projectKnowledge:[{id:'project-note', projectId:'p', version:3}],
}

test('room searches reject stale generation, missing room and unsafe message IDs', () => {
  const message = { kind:'message', id:'53', roomId:'x', scopeStamp:'first' }
  assert.equal(searchRoom(message, directory), 'x')
  for (const override of [{roomId:''},{roomId:'all'},{roomId:'missing'},{scopeStamp:'second'},{scopeStamp:''},
    {id:'0'}, {id:'1.2'}, {id:'9007199254740992'}, {id:'-1'}]) {
    assert.equal(searchRoom({...message, ...override},directory), undefined)
  }
  assert.equal(searchRoom({kind:'task', id:'r', roomId:'legacy'},directory),'legacy')
  assert.equal(searchRoom({kind:'task', id:'r', roomId:''},directory),undefined)
  assert.equal(searchRoom({kind:'workflow',id:'w'},directory),'all')
  assert.equal(searchRoom({kind:'workflow',id:'w',roomId:'x',scopeStamp:'retired'},directory),undefined)
  assert.equal(searchRoom({kind:'room',id:'missing'},directory),undefined)
  assert.equal(searchRoom({kind:'employee',id:'alice',roomId:'x'},directory),'x')
  assert.equal(searchRoom({kind:'employee',id:'bob',roomId:'x'},directory),undefined)
})

test('knowledge navigation checks document scope, version and one-based file offsets', () => {
  const note = {kind:'knowledge',id:'note',scope:'department',scopeId:'d'}
  assert.equal(searchRoom(note,directory), 'all')
  assert.equal(searchRoom({...note,scope:'company',scopeId:''},directory),undefined)
  const project = {kind:'knowledge',id:'project-note',scope:'project',scopeId:'p',version:3}
  assert.equal(searchRoom(project,directory),'all')
  assert.equal(searchRoom({...project,version:2},directory),undefined)
  assert.equal(searchRoom({...project,scopeId:'other'},directory),undefined)
  assert.equal(searchRoom({kind:'file',id:'f',scope:'department',scopeId:'removed'},directory),undefined)
  assert.equal(searchRoom({kind:'file',id:'f',scope:'company',part:0},directory),undefined)
})
