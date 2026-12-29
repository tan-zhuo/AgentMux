// A real, empty Linux core serves the application. Simulate the provider-facing
// RPC boundary, including desktop-only identity checks. No CLI, account or
// billable cloud operation may escape the browser doubles.
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { setTimeout: wait } = require('node:timers/promises')
const withCore = require('./core-fixture.cjs')

withCore(async ({ browser, rpc, origin, token }) => {
  assert.equal((await rpc('ServerService.List') ?? []).length, 0)
  for (const phone of [false, true]) {
    const page = await browser.newPage({
      viewport: phone ? { width: 402, height: 900 } : { width: 1440, height: 1000 },
      deviceScaleFactor: phone ? 2 : 1.25, isMobile: phone, hasTouch: phone, serviceWorkers: 'block',
    })
    page.setDefaultTimeout(12000)
    const errors = [], calls = []
    const key = 'fixture-' + randomUUID()
    const identity = 'd'.repeat(64)
    const label = 'z***@example.org'
    const repo = 'xingtu-demo/mall'
    const env = 'env_01StoreDemo'
    const task = 'task_' + '1'.repeat(32)
    const state = { revision: 0, desktop: !phone, accounts: [] }
    const events = op => calls.filter(c => c.op === op)
    page.on('pageerror', e => errors.push(e.message))
    await page.route('**/*', async route => {
      const request = route.request()
      const url = new URL(request.url())
      if (url.origin !== origin) return route.abort()
      if (url.pathname !== '/api/call') return route.continue()
      const { name, args } = request.postDataJSON()
      if (!name.includes('CloudService.')) return route.continue()
      const op = name.split('.').at(-1)
      calls.push({ op, args })
      const reply = json => route.fulfill({ json })
      const fail = error => {
        errors.push(error)
        return route.fulfill({ status: 400, json: { error } })
      }
      if (op === 'BossOptions') return route.continue()
      if (op === 'List') return reply(state)
      if (op === 'Inspect' || op === 'Login') {
        if (phone) return fail('Tried personal sign-in from a remote client')
        const signedIn = events('Login').length > 0
        return reply({
          installed: true, signedIn, cloudMode: args[0] === 'codex' ? 'codex-env' : 'claude-remote',
          label: signedIn ? label : '', identity: signedIn ? identity : '',
        })
      }
      if (op === 'Discover') {
        if (args[1] !== key) return fail('Missing API credential')
        return reply({ items: [{ id: env, name: '', status: 'ready' }], hasMore: true })
      }
      if (args[0] !== 'all' || args[1] !== state.revision) return fail('Wrong room or stale revision')
      if (op === 'Connect' || op === 'Provision') {
        const { identity: proof, ...input } = args[2]
        const personal = ['codex', 'claude'].includes(input.provider)
        if (personal ? proof !== identity || args[3] : proof || args[3] !== key) return fail('Mixed authentication paths')
        state.accounts.push({
          ...input, id: randomUUID(), projectMismatch: false, taskId: '', checkedAt: Math.floor(Date.now() / 1000),
          label: personal ? label : '', mode: personal ? 'codex-env' : 'api',
          status: personal ? 'linked' : op === 'Provision' ? 'configured' : 'ready',
          environmentId: op === 'Provision' ? 'env_01StoreCreated' : input.environmentId,
        })
      } else {
        const item = state.accounts.find(a => a.id === args[2])
        if (!item) return fail('Missing cloud account')
        if (op === 'Disconnect') state.accounts = state.accounts.filter(a => a.id !== item.id)
        else if (op === 'Refresh') item.checkedAt += 60
        else if (op === 'Boot') Object.assign(item, { taskId: task, status: 'submitted' })
        else return fail('Unrecognized cloud action')
      }
      state.revision++
      return reply(state)
    })
    const $ = selector => page.locator(selector)
    const confirm = $('.am-confirm')
    const root = $('.ca-root')
    const account = provider => $('.ca-entry[data-provider=' + provider + ']')
    async function decide(yes, text = []) {
      await confirm.waitFor()
      const dialog = await confirm.innerText()
      assert(!dialog.includes(key) && !dialog.includes(identity), 'sensitive material in dialog')
      for (const part of text) assert(dialog.includes(part), 'missing confirmation detail: ' + part)
      const buttons = confirm.locator('button')
      await (yes ? buttons.last() : buttons.first()).click()
      await confirm.waitFor({ state: 'hidden' })
    }
    async function shot(label) {
      await page.evaluate(() => document.fonts.ready)
      await wait(320)
      assert(await root.evaluate(el => el.scrollWidth <= el.clientWidth + 2), label + ' overflows')
      if (!process.env.SHOTS) return
      await page.mouse.move(1, 1)
      await page.screenshot({ animations: 'disabled', path: process.env.SHOTS + '/' +
        (phone ? 'phone-' : 'desktop-') + 'cloud-' + label + '.png' })
    }
    const provider = id => $('.ca-provider[data-provider=' + id + ']')
    const connect = $('.ca-connect')
    const idle = () => $('.ca-root[aria-busy=false]').waitFor()
    async function unlink(id) {
      await account(id).locator('.ca-disconnect').click()
      await decide(true)
      await account(id).waitFor({ state: 'hidden' })
    }
    async function binding(name) {
      await $('.ca-name').fill(name)
      assert.equal(await $('.ca-agent option').count(), 1, 'linking requires no local employee')
      await $('.ca-repo').fill(repo)
      await $('.ca-branch').fill('main')
    }
    try {
      await page.addInitScript(value => localStorage.setItem('agentmux.token', value), token)
      await page.goto(origin)
      if (phone) await $('.rw-channel').filter({ hasText: '全员工作群' }).click()
      await $('.ba-tools').click()
      await $('.ba-tools-list .rw-cloud').click()
      await provider('codex').waitFor()
      assert.equal(await $('.rw-cloud-room').inputValue(), 'all')
      assert.deepEqual(events('List')[0].args, ['all'])
      assert.equal(await provider('codex').isDisabled(), phone)
      assert.equal(await provider('claude').isDisabled(), phone)
      for (const id of ['codex', 'claude']) await provider(id).locator('img[data-brand='+id+']').evaluate(img=>img.decode())
      await shot('catalog')
      if (!phone) {
        await provider('claude').click()
        assert.equal(await $('.ca-form-title a').getAttribute('href'), 'https://claude.ai/code')
        assert.equal(await $('.ca-key').count(), 0)
        await $('.ca-back').click()
        await provider('codex').click()
        assert(await connect.isDisabled())
        await $('.ca-check').click()
        await $('.ca-step [role=status]').waitFor()
        assert(await connect.isDisabled())
        assert.deepEqual(events('Inspect')[0].args, ['codex'])
        await $('.ca-login').click()
        await $('.ca-ok').filter({ hasText: label }).waitFor()
        assert.deepEqual(events('Login')[0].args, ['codex'])
        await binding('星图商城 · Codex')
        await $('.ca-env-id').fill(env)
        await shot('personal')
        await connect.click()
        await account('codex').waitFor()
        assert.equal(events('Connect')[0].args[2].identity, identity)
        assert.equal(events('Boot').length, 0, 'linking must not submit a task')
        await $('.ca-boot').click()
        await decide(false, [env, 'main'])
        assert.equal(events('Boot').length, 0)
        await $('.ca-boot').click()
        await decide(true)
        await $('.ca-task a').waitFor()
        assert.equal(await $('.ca-task a').getAttribute('href'), 'https://chatgpt.com/codex/tasks/' + task)
        assert.equal(events('Boot').length, 1)
        assert.equal(await $('.ca-boot').count(), 0)
        await shot('task')
        await unlink('codex')
      }
      await $('.ca-channel[data-channel=api]').click()
      for (const id of ['openai', 'anthropic']) await provider(id).locator('img[data-brand='+id+']').evaluate(img=>img.decode())
      await shot('api-brands')
      await provider('openai').click()
      assert.equal(await $('.ca-key').getAttribute('type'), 'password')
      assert(await $('.ca-discover').isDisabled())
      await $('.ca-key').fill(key)
      await $('.ca-manual-id').fill('env_manual')
      assert(await connect.isEnabled())
      await $('.ca-discover').click()
      assert.equal(await $('.ca-manual-id').inputValue(), '')
      await $('.ca-env-id').selectOption(env)
      assert(await connect.isEnabled())
      await $('.ca-key').fill('')
      assert(await connect.isDisabled(), 'clearing key must drop previous selection')
      await $('.ca-key').fill(key)
      await $('.ca-discover').click()
      await $('.ca-env-id').selectOption(env)
      await binding('星图商城 · 前端')
      await root.evaluate(el => { el.scrollTop = 0 })
      await shot('existing')
      await connect.click()
      await account('openai').waitFor()
      const linked = events('Connect').at(-1).args[2]
      assert.equal(linked.environmentId, env)
      assert.equal(linked.repository, repo)
      assert.equal(linked.agentId, '')
      assert.equal(events('Provision').length, 0)
      assert(!(await page.content()).includes(key))
      await account('openai').locator('.ca-refresh').click()
      await idle()
      assert.equal(events('Refresh').length, 1)
      await provider('anthropic').click()
      await $('.ca-key').fill(key)
      await $('.ca-new').click()
      assert(await connect.isDisabled())
      await $('.ca-env-name').fill('订单联调环境')
      await $('.ca-deps summary').click()
      await $('.ca-python').fill(Array(33).fill('requests').join('\n'))
      assert(await connect.isDisabled(), 'excessive dependencies must block submission')
      await $('.ca-python').fill('requests==2.32.5\npytest')
      await $('.ca-npm').fill('typescript@5.8.3')
      await $('.ca-system').fill('jq')
      await binding('星图商城 · 后端')
      await root.evaluate(el => { el.scrollTop = 0 })
      await shot('form')
      await connect.click()
      await decide(false, ['订单联调环境', 'Anthropic', 'pytest', 'typescript@5.8.3', 'jq'])
      assert.equal(events('Provision').length, 0, 'cancelled provisioning reached the service')
      await connect.click()
      await confirm.waitFor()
      await shot('approval')
      await decide(true)
      await account('anthropic').waitFor()
      assert.equal(events('Provision').length, 1)
      const request = events('Provision')[0].args
      assert.equal(request[2].provider, 'anthropic')
      assert.equal(request[2].environmentId, '')
      assert.deepEqual(request[4], {name: '订单联调环境', python: ['requests==2.32.5', 'pytest'], npm: ['typescript@5.8.3'], system: ['jq']})
      assert((await account('anthropic').innerText()).includes('env_01StoreCreated'))
      assert(!(await page.content()).includes(key) && !(await page.content()).includes(identity))
      assert(!(await page.evaluate(() => JSON.stringify(localStorage))).includes(key))
      await shot('result')
      await unlink('openai')
      await unlink('anthropic')
      assert.deepEqual(state.accounts, [])
      assert.equal(events('Boot').length, phone ? 0 : 1)
      assert.deepEqual(errors, [])
      console.log('PASS', phone ? 'phone' : 'desktop', 'no host, personal sign-in boundary, API discovery, approval, provision, refresh and unlink (cloud RPC doubles)')
    } catch (e) {
      console.error(errors, (await $('body').innerText()).replaceAll(key, '[hidden]').slice(-1000))
      throw e
    } finally { await page.close() }
  }
  assert.equal((await rpc('ServerService.List') ?? []).length, 0)
  assert.deepEqual(await rpc('OrchService.TeamRuns') ?? [], [])
}).catch(e => { console.error(e); process.exitCode = 1 })
