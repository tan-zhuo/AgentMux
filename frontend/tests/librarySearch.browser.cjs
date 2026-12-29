// The private core gets duplicate workspace names and memory titles, with an
// offline model. Search must route by ID without starting a model or a task.
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const withCore = require('./core-fixture.cjs')

withCore(async ({browser, rpc, home, origin, token}) => {
  const server = await rpc('ServerService.AddLocal','本机')
  const project = await rpc('TreeService.SaveProject',{name:'支付项目'})
  const other = await rpc('TreeService.SaveProject',{name:'订单项目'})
  const spaces = [], agents = []
  for (const [i, owner] of [project,project,other].entries()) {
    const ws = await rpc('TreeService.SaveWorkspace',{name:'开发分支',remotePath:home+'/dev-'+i,projectId:owner.id,serverId:server.id})
    spaces.push(ws)
    agents.push(await rpc('AgentService.Save',{name:'研发'+i,workspaceId:ws.id,command:'codex'}))
  }
  await rpc('OrchService.SaveRoomDirectory',{revision:0,groups:[{
    id:randomUUID(),name:'支付联调',projectId:project.id,memberIds:agents.slice(0,2).map(a=>a.id),leaderId:agents[0].id,
  }]})
  await rpc('LLMService.SaveConfig',{baseUrl:origin,embedModel:'offline'})
  const entries = []
  for (const [i, agent] of agents.slice(0,2).entries()) {
    const saved = await rpc('MemoryService.Add',{scope:'agent',kind:'agent_event',agentId:agent.id,
      title:'网关日志规则',body:'编号'+i+'的排查约定'})
    entries.push(saved.memory)
  }
  const skill = await rpc('SkillService.Create',{scope:'project',projectIds:[project.id],status:'draft',
    name:'服务验收规范',trigger:'核对服务上线风险和问题记录。',steps:[{description:'核对待验收项'}]})
  const archived = await rpc('SkillService.Create',{scope:'global',status:'archived',
    name:'流程归档规范',trigger:'核对归档的审核记录。',steps:[{description:'核对归档项'}]})
  for (const phone of [false,true]) {
    const page = await browser.newPage({viewport:phone?{width:360,height:780}:{width:1320,height:850},
      isMobile:phone,hasTouch:phone,serviceWorkers:'block'})
    const errors = [], calls = []
    page.setDefaultTimeout(15000)
    page.on('pageerror', e => errors.push(e.message))
    await page.route('**/api/call', route => {
      const call = route.request().postDataJSON()
      calls.push(call)
      if (/\.(Apply|Embed|Match|Search|Reindex|TeamStart|Start|Connect|Save|Add|Delete)$/.test(call.name)) {
        errors.push(call.name)
        return route.abort()
      }
      return route.continue()
    })
    const $ = selector => page.locator(selector)
    const search = async (text,kind) => {
      await page.keyboard.press('Control+k')
      await $('.gs-search input').fill(text)
      const matches = $('.gs-result[data-kind='+kind+']')
      await matches.first().waitFor()
      return matches
    }
    const locate = (kind,item) => page.evaluate(detail => {
      window.dispatchEvent(new CustomEvent('agentmux:locate',{detail}))
    },{kind,id:item.id,title:item.title || item.name})
    try {
      await page.addInitScript(value=>localStorage.setItem('agentmux.token',value),token)
      await page.goto(origin)
      if (phone) await $('.rw-channel').filter({ hasText: '全员工作群' }).click()
      await $('.rw-box textarea').waitFor()
      await (await search('开发分支','workspace')).filter({hasText:'/dev-1'}).click()
      const picker = $('.pj-workspace:visible')
      await $('.pj-person[data-agent="'+agents[1].id+'"]').waitFor()
      assert.equal(await picker.inputValue(),spaces[1].id)
      assert.equal(await $('.pj-person').count(),1)
      await picker.selectOption(spaces[0].id)
      await locate('workspace',spaces[1])
      await $('.pj-person[data-agent="'+agents[1].id+'"]').waitFor()
      await locate('workspace',spaces[2])
      await $('.pj-header h1').filter({hasText:other.name}).waitFor()
      assert.equal(await picker.inputValue(),spaces[2].id)
      await locate('workspace',spaces[0])
      await $('.pj-person[data-agent="'+agents[0].id+'"]').waitFor()

      const memories = await search(entries[0].title,'memory')
      assert.equal(await memories.count(),2)
      await memories.last().click()
      const openMemory = m => $('[data-memory="'+m.id+'"] .am-disclose[aria-expanded=true]')
      await $('.am-library [data-memory] .am-disclose[aria-expanded=true]').waitFor()
      assert.equal(await $('[data-memory]').count(),1)
      const requested = calls.find(c=>c.name.endsWith('MemoryService.List') && c.args[0].id)
      assert(requested.args[0].visible)
      const first = entries.find(m=>m.id===requested.args[0].id)
      const second = entries.find(m=>m.id!==first.id)
      await openMemory(first).waitFor()
      await locate('memory',second)
      await openMemory(second).waitFor()
      assert(!(await $('body').innerText()).includes(first.body))
      await locate('memory',{...second,id:randomUUID()})
      await $('.am-tool-empty').filter({hasText:'该结果已变化'}).waitFor()
      assert.equal(await $('[data-memory]').count(),0)
      await $('.am-pane[data-tool=memory] input[type=search]').fill('')
      await $('[data-memory="'+first.id+'"]').waitFor()
      assert.equal(await $('[data-memory]').count(),2)

      await (await search(skill.name,'skill')).first().click()
      await $('[data-skill="'+skill.id+'"] .am-disclose[aria-expanded=true]').waitFor()
      await $('.am-pane[data-tool=skills] [data-pill-key=draft][aria-selected=true]').waitFor()
      await locate('skill',archived)
      await $('[data-skill="'+archived.id+'"] .am-disclose[aria-expanded=true]').waitFor()
      await $('.am-pane[data-tool=skills] [data-pill-key=other][aria-selected=true]').waitFor()
      assert.equal(await $('[data-skill]').count(),1)
      await locate('skill',{...skill,id:randomUUID()})
      await $('.am-tool-empty').filter({hasText:'该结果已变化'}).waitFor()
      assert.equal(await $('[data-skill]').count(),0)
      assert.deepEqual(errors,[])
      console.log('PASS',phone?'phone':'desktop','workspace, duplicate memory title, draft and archived skill, stale hits and read-only navigation')
    } catch (e) {
      console.error(errors, (await $('body').innerText()).slice(-680))
      throw e
    } finally {await page.close()}
  }
}).catch(e=>{console.error(e);process.exitCode=1})
