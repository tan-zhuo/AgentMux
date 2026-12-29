// Real headless coordinator, encrypted assignments and a disposable CLI.
// No external model calls, provider accounts or remote repositories.
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const fs = require('node:fs')
const { setTimeout: wait } = require('node:timers/promises')
const withCore = require('./core-fixture.cjs')

withCore(async ({ browser, rpc, origin, token, home }) => {
  const server = await rpc('ServerService.AddLocal', '研发机')
  const project = await rpc('TreeService.SaveProject', { name: '星图商城' })
  const bin = home + '/.local/bin'
  const ws = await rpc('TreeService.SaveWorkspace', {
    name: '商城应用', projectId: project.id, serverId: server.id, remotePath: home, env: { PATH: bin },
  })
  fs.writeFileSync(bin + '/codex', `#!/usr/bin/python3
import json, sys
assert sys.argv[1:] == ['exec', '-s', 'read-only', '-']
if sys.stdin.readline().strip() != 'ROOM_TECH_STAFFING':
    print('TEAM_BLOCKED 缺少库存服务的测试数据，等待联调。')
    sys.exit()
ctx = json.loads(sys.stdin.read().splitlines()[-1])
with open('lead.json','w') as f:
    json.dump(ctx,f)
picks = []
for s in ctx['steps']:
    candidates = s['candidates']
    if s['step'] == 4:
        matches = [p for p in candidates if p['projectRole']=='backend']
        assert len(matches)==2 and min(p['load'] for p in matches)==0
        selected = min(matches,key=lambda p:p['load'])
        assert selected['roleSkill']=='api-contract-v1'
        assert ctx['availableRoleSkills'][selected['roleSkill']]['checks']
        reason = '接口契约 Skill 可用，当前无积压，可先接手库存校验。'
    else:
        selected = candidates[0]
        reason = '已核对岗位和 Skill。'
    picks.append(dict(step=s['step'],choice=selected['choice'],reason=reason))
print(json.dumps(dict(picks=picks)))
`, { mode: 0o700 })
  const team = [
    ['小禾', '项目经理','pm'], ['明川', '技术经理','tech'], ['苏木', '产品经理','product'],
    ['青柠', '前端工程师','frontend'], ['阿岚', '后端工程师','backend'], ['陈舟', '后端工程师','backend'],
    ['星野', '测试工程师','qa'], ['木棉', '运维工程师','ops'], ['南风', '安全工程师','security'],
  ]
  const members = await rpc('OrchService.RoomHireBatch', team.map(([nickname, title]) => ({
    nickname, title, command:'codex', revision: 0, workspaceId: ws.id, roomId: 'all',
  })))
  const dir = await rpc('OrchService.RoomDirectory')
  const roles = {}
  team.forEach((item,i) => (roles[item[2]] ??= []).push(members[i].id))
  const roleSkills = Object.fromEntries((await rpc('OrchService.RoomRoleSkills')).map(s => [s.role,s.id]))
  const group = { id:randomUUID(),name:'星图商城 · 研发群',topic:'下单体验与接口联调',
    memberIds:members.map(m=>m.id),leaderId:members[0].id,projectId:project.id,roles,roleSkills }
  const other = {...group,id:randomUUID(),name:'账务服务'}
  const saved = await rpc('OrchService.SaveRoomDirectory', { ...dir,groups:[group,other] })
  await rpc('OrchService.SaveConfig', { enabled:true,patrolMinutes:0 })
  async function seed(goal,index,kind='todo',roomId=group.id) {
    const assignments=[{instruction:'检查接口并提交联调结论',readOnly:true,dependsOn:[]}]
    const draft=await rpc('OrchService.TeamPlan',{goal,mode:'parallel',planner:'manual',roomId,
      directoryRevision:saved.revision,assignments,members:[{agentId:members[index].id,role:team[index][1],
        workspaceId:ws.id,projectId:project.id,serverId:server.id}]})
    if(kind==='fail') {
      await rpc('OrchService.TeamStart',draft.id,draft.revision,assignments)
      for(let n=0;n<80;n++) {
        const run=await rpc('OrchService.TeamGet',draft.id)
        if(run.status==='failed') {
          assert.match(run.tasks[0].result,/缺少库存/)
          return run.id
        }
        await wait(80)
      }
      assert.fail('Worker did not report a blocker')
    }
    await rpc('OrchService.TeamSubmit',draft.id,draft.revision,assignments,kind,kind==='pm'?members[0].id:'')
    return draft.id
  }
  const failed=await seed('验证库存不足时的重试机制',4,'fail')
  const todo=await seed('补充订单接口幂等测试',4)
  await seed('核对账单导出的金额精度',4,'todo',other.id)
  await seed('整理缺货页面的地址提示',3,'pm')
  await seed('梳理库存异常的回归场景',6)
  const jobCount=(await rpc('OrchService.TeamRuns')).length
  for(const phone of [false,true]) {
    const page=await browser.newPage({viewport:phone?{width:402,height:874}:{width:1440,height:960},
      isMobile:phone,hasTouch:phone,deviceScaleFactor:phone?1.5:1,serviceWorkers:'block'})
    page.setDefaultTimeout(12000)
    const errors=[]
    page.on('pageerror',e=>errors.push(e.message))
    const $=selector=>page.locator(selector)
    const shot=async name=>{
      if(!process.env.SHOTS)return
      await page.mouse.move(1,1)
      await page.evaluate(()=>document.fonts.ready)
      await wait(320)
      await page.screenshot({animations:'disabled',path:process.env.SHOTS+'/'+(phone?'phone-':'desktop-')+name+'.png'})
    }
    const open=async()=>{
      await page.goto(origin)
      await $('.rw-channel').filter({hasText:group.name}).click()
      await $('.rw-name h1').filter({hasText:group.name}).waitFor()
    }
    try {
      await page.addInitScript(v=>localStorage.setItem('agentmux.token',v),token)
      await open()
      await $('.rw-tabs button').nth(1).click()
      await $('.pm-load > summary').click()
      const busy=$('.pm-person[data-agent="'+members[4].id+'"]')
      await busy.waitFor()
      assert.equal(await busy.locator('.pm-total b').textContent(),'2')
      assert.doesNotMatch(await $('.pm-load').innerText(),/对账单/)
      await $('.pm-load').evaluate(e=>e.scrollIntoView({block:'start'}))
      await shot('pm')
      await $('.pm-filter [data-filter=blocked]').click()
      assert.equal(await $('.pm-person').count(),1)
      const item=$('.pm-job[data-run="'+failed+'"]')
      assert.equal(await item.getAttribute('data-state'),'blocked')
      await item.locator('.pm-follow').click()
      await $('.pm-focused[data-run="'+failed+'"]').waitFor()
      await $('.pm-focused .pm-blocker').filter({hasText:'库存服务'}).waitFor()
      await $('.pm-load > summary').click()
      await $('.pm-search input').fill('幂等')
      await $('.pm-job[data-run="'+todo+'"] .pm-follow').click()
      await $('.rw-agenda-item[data-run="'+todo+'"]').waitFor()
      if (phone) await $('.ba-tools').click()
      await $('.rw-project-team').click()
      await $('.pt-delivery').click()
      await $('.wc-node[data-number="12"]').waitFor()
      await $('.wf-goal').fill('补齐订单库存校验，完成前后端联调和回归验收。')
      await $('.wc-staffing').click()
      const slot=$('.st-slot[data-index="3"]')
      await slot.locator('.st-inspect').click()
      const candidates=slot.locator('.sc-others .st-candidate')
      assert.equal(await candidates.first().getAttribute('data-id'),members[5].id)
      await slot.locator('.st-inspect').evaluate(e=>e.scrollIntoView({block:'start'}))
      await shot('skills')
      await $('.st-ask').click()
      await $('.am-confirm button').first().click()
      assert.equal(await $('.st-advice').count(),0)
      await $('.st-ask').click()
      await $('.am-confirm button').last().click()
      await slot.locator('.st-advice').filter({hasText:'无积压'}).waitFor()
      assert.doesNotMatch(fs.readFileSync(home+'/lead.json','utf8'),/账单导出|幂等|阿岚|陈舟/)
      await $('.st-open').click()
      assert.equal(await slot.count(),0)
      await $('.st-open').click()
      const use=slot.locator('.st-suggested .st-apply')
      await use.waitFor()
      await slot.locator('.st-inspect').evaluate(e=>e.scrollIntoView({block:'start'}))
      await shot('lead')
      await use.click()
      assert.match(await slot.locator('.st-inspect').innerText(),/陈舟/)
      assert.equal((await rpc('OrchService.TeamRuns')).length,jobCount)
      assert.deepEqual(errors,[])
      console.log('PASS',phone?'phone':'desktop','PM load, search, blocker and todo drilldown, lead advice and explicit adoption')
    } catch(error) {
      console.error(errors,(await $('body').innerText()).slice(-1100))
      await shot('error')
      throw error
    } finally {await page.close()}
  }
}).catch(e=>{console.error(e);process.exitCode=1})
