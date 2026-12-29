import test from 'node:test'
import assert from 'node:assert/strict'
import { candidateRole, compareStaff, inspectCandidate, normalizeRole, staffingStamp, visibleSkills } from '../src/lib/staffing.ts'

const skill = (kind = 'role', status = 'ready') => ({ kind, status, id:'plan-x', name:'敏感技能名称' })
const candidate = (id, overrides) => ({
  id, agentId:id, name:id, title:'', role:'backend', provider:'', active:0, assigned:0, waiting:0, blocked:0,
  skills:[skill()], stamp:id+'-stamp', eligible:true, ...overrides,
})
const one = {name:'API', role:'后端工程师', id:''}
const rank = (people, slots=[one], mode='workflow') => compareStaff(people, slots, 0, mode).map(x=>x.person.id)

test('staffing uses exact localized roles and prioritizes project bindings over job titles', ()=>{
  for (const value of ['ＢＡＣＫＥＮＤ', '後端', '后端开发', 'バックエンド', 'Backend engineer']) assert.equal(normalizeRole(value),'backend')
  assert.equal(normalizeRole('ＰＭ'),'pm')
  assert.equal(normalizeRole('テスト'),'qa')
  assert.equal(normalizeRole('Frontend and backend lead'),'')
  assert.equal(normalizeRole('__proto__'),'')
  assert.equal(candidateRole(candidate('a',{title:'frontend'})),'backend')
  assert.equal(candidateRole(candidate('b',{role:'',title:'frontend'})),'frontend')
  assert.equal(inspectCandidate(candidate('a'), '测试').mismatch,true)
})

test('eligible matching staff with a preset and lower load come first without assigning anyone', ()=>{
  const people=[
    candidate('mismatch',{role:'frontend',skills:Array(8).fill(skill('personal'))}),
    candidate('unbound',{role:'',title:'Backend developer',skills:[skill('personal')]}),
    candidate('draft',{skills:[skill('personal','inactive')]}),
    candidate('personal',{skills:[skill('personal')]}),
    candidate('blocked',{blocked:1}),
    candidate('busy',{active:1,assigned:3}),
    candidate('later',{waiting:2}),
    candidate('free'),
    candidate('ineligible',{eligible:false}),
    candidate('cloud',{provider:'anthropic'}),
  ]
  assert.deepEqual(rank(people),['free','later','busy','blocked','personal','draft','unbound','mismatch'])
  assert.deepEqual(rank([candidate('pm',{load:3}),candidate('busy',{active:1})]),['busy','pm'])
  assert.equal(one.id,'')
  assert.equal(people[0].id,'mismatch')
  assert.deepEqual(rank(people,[{...one,allowed:['ineligible','cloud','busy']}]),['busy'])
  assert.deepEqual(rank(people,[{...one,allowed:[]}]),[])
})

test('independent cloud and employee IDs, disjoint delivery roles, repeatable workflow stages', ()=>{
  const people=[candidate('dev'),candidate('ops'),
    candidate('cloudA',{provider:'openai',agentId:'dev'}),
    candidate('cloudB',{provider:'anthropic',agentId:'dev'}),
    candidate('cloudC',{provider:'openai',agentId:''})]
  assert.equal(staffingStamp({people},'dev',true),'')
  assert.equal(staffingStamp({people},'cloudA',false),'')
  assert.equal(staffingStamp({people},'cloudA',true),'cloudA-stamp')
  assert.equal(staffingStamp(undefined,'dev',false),'')
  const steps=[one,{...one,id:'dev'}]
  assert.deepEqual(rank(people,steps,'local'),['ops'])
  assert.deepEqual(rank(people,steps,'workflow'),['dev','ops'])
  assert.deepEqual(rank(people,[one,{...one,id:'cloudA'}],'cloud'),['cloudC'])
})

test('personal references in cloud and unavailable Skill fields are never displayed or counted as ready', ()=>{
  const cloud=candidate('dev',{provider:'openai',skills:[skill('personal'),skill('personal','private'),skill('personal','unavailable')]})
  const check=inspectCandidate(cloud,'backend')
  assert.equal(check.usable.length,0)
  assert(check.unavailable && check.warning)
  for (const row of visibleSkills(cloud)) {
    assert.equal(row.id,'')
    assert.equal(row.name,'')
  }
  const empty=inspectCandidate(candidate('x',{skills:[]}), 'custom')
  assert.equal(empty.mismatch,false)
  assert.equal(empty.warning,true)
  const mixed=inspectCandidate(candidate('y',{skills:[skill(),skill('personal','inactive')]}),'backend')
  assert.equal(mixed.usable.length,1)
  assert(mixed.unavailable && mixed.warning)
  assert.equal(inspectCandidate(candidate('z',{provider:'openai',skills:[skill(),skill('personal','private')]}),'backend').warning,false)
})
