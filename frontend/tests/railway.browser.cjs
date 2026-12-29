// Real local core, isolated profile, fake GitHub and Railway. No deployments.
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { mkdtempSync, readFileSync, writeFileSync, rmSync } = require('node:fs')
const { resolve } = require('node:path')
const { tmpdir } = require('node:os')
const withCore = require('./core-fixture.cjs')

const cwd = resolve(__dirname, '../..')
const temp = mkdtempSync(tmpdir() + '/am-railway-')
const credential = 'railway-fixture-for-local-test'
const gitToken = 'demo-gh-token'
const stages = ['test', 'production']

function build() {
  const cloud = cwd + '/internal/app/svc_cloud.go'
  const source = readFileSync(cloud, 'utf8')
  assert(source.includes('func NewCloudService('))
  writeFileSync(temp + '/cloud.go', source.replace('func NewCloudService(',
    'func NewCloudService(c *Core,d bool)*CloudService{return launchFixture(c,d)}\nfunc newBossFixtureService('))
  const overlay = temp + '/overlay.json'
  writeFileSync(overlay, JSON.stringify({ Replace: {
    [cloud]: temp + '/cloud.go',
    [cwd + '/internal/app/launch_fixture.go']: __dirname + '/testdata/launch.go',
    [cwd + '/internal/app/boss_fixture.go']: __dirname + '/testdata/boss.go',
  } }))
  process.argv[2] = temp + '/demo'
  execFileSync('go', ['build', '-tags', 'headless', '-overlay', overlay, '-o', process.argv[2], '.'], { cwd })
}

async function exercise({ browser, origin, token, rpc }, phone) {
  const page = await browser.newPage({
    viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 940 },
    isMobile: phone, hasTouch: phone, serviceWorkers: 'block',
  })
  page.setDefaultTimeout(10000)
  const errors = [], checks = [], discoveries = [], targets = []
  let grants = 0
  const $ = s => page.locator(s)
  const railway = $('.aa-row[data-access=railway]')
  const screen = phone ? 'phone' : 'desktop'
  page.on('pageerror', e => errors.push(e.message))
  await page.route('**/*', async route => {
    const req = route.request()
    if (new URL(req.url()).origin !== origin) return route.abort()
    if (req.url().endsWith('/api/call')) {
      const { name, args } = req.postDataJSON()
      if (name.endsWith('.LaunchDeploy')) {
        errors.push('unexpected deploy')
        return route.abort()
      }
      if (req.postData().includes(credential)) {
        if (!name.endsWith('.SetRailwayAccess') || !args[1].global || args[2] !== credential) errors.push('credential replay')
        grants++
      }
      if (name.endsWith('.RailwayTargets')) discoveries.push(args[2])
      if (name.endsWith('.LaunchTarget')) {
        if (args[3] !== '' || !args[2].railwayAccessId) errors.push('expected an authorization reference')
        targets.push(args[2].stage)
      }
      if (name.endsWith('.LaunchCheck')) checks.push(args[2])
    }
    return route.continue()
  })
  const shot = async label => {
    await page.mouse.move(1, 1)
    await page.evaluate(() => document.fonts.ready)
    const overflow = await $('.aa-form,.aa-grid,.ls-layout,.ls-main,.ls-scroll,.ls-form,.ls-railway,.ls-binding').evaluateAll(els =>
      els.filter(el => el.scrollWidth > el.clientWidth + 3).map(el => el.className))
    assert.deepEqual(overflow, [], label)
    if (process.env.SHOTS) await page.screenshot({ animations: 'disabled', path: process.env.SHOTS + '/' + screen + '-railway-' + label + '.png' })
  }
  const access = async () => {
    if (phone) {
      await $('.mx-back').click()
      await $('.ph-nav button').filter({ hasText: '更多' }).click()
    }
    await page.getByRole('button', { name: '账号与授权', exact: true }).first().click()
    await railway.click()
    assert.equal(await $('#aa-railway-token').inputValue(), '')
    assert.equal(await $('.aa-scope').inputValue(), '')
  }
  const project = async connected => {
    await railway.locator('.aa-state[data-connected=' + connected + ']').waitFor()
    await $('.aa-saved').waitFor()
    await $('.aa-back').click()
    if (phone) {
      await $('.ph-nav button').first().click()
      await $('.rw-channel').filter({ hasText: '全员工作群' }).click()
    }
    await $('.ba-setup').click()
    await $('.ls-goal').waitFor()
  }
  const step = stage => $('.ls-tab[data-section=' + stage + ']').click()
  const options = async () => {
    const s = await rpc('CloudService.LaunchOptions', 'all')
    const a = await rpc('CloudService.RailwayAccess')
    const text = JSON.stringify([s, a]) + await $('body').innerText() + await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))
    assert(!text.includes(credential) && !text.includes(gitToken), 'secret in public state or client storage')
    return { s, a }
  }
  try {
    await page.addInitScript(v => localStorage.setItem('agentmux.token', v), token)
    await page.goto(origin)
    if (phone) await $('.rw-channel').filter({ hasText: '全员工作群' }).click()
    await $('.ba-setup').waitFor()
    await access()
    await $('#aa-railway-token').fill('short')
    assert(await $('.aa-save').isDisabled())
    await $('#aa-railway-token').fill('')
    await shot('account')
    await $('#aa-railway-token').fill(credential)
    await $('.aa-save').click()
    await project(true)
    await step('repo')
    await $('.dl-repository').fill('https://github.com/xingtu/shop.git')
    await $('.dl-token').fill(gitToken)
    await $('.dl-save').click()
    await $('.ls-check-repo').click()
    await $('.ls-verified').waitFor()
    for (const stage of stages) {
      const prod = stage === 'production'
      await step(stage)
      await $('.ls-provider').selectOption('railway')
      assert.equal(await $('.ls-railway-source').inputValue(), 'authorized')
      assert.equal(await $('.ls-branch').inputValue(), prod ? 'main' : 'staging')
      if (!prod) {
        await $('.ls-railway-source').selectOption('token')
        assert.equal(await $('.ls-token').inputValue(), '')
        assert.equal(await $('.ls-railway-find').count(), 0)
        await $('.ls-railway-source').selectOption('authorized')
      }
      assert.equal(await $('.ls-token').count(), 0)
      await $('.ls-railway-find').click()
      await $('.ls-railway-match').waitFor()
      assert.equal(await $('.ls-project').inputValue(), '', 'discovery must not silently bind a service')
      assert(await $('.ls-save-target').isDisabled())
      await $('.ls-railway-match').selectOption('1')
      assert.equal(await $('.ls-railway-match option:checked').innerText(), '星图商城 / 订单服务 / ' + (prod ? 'Production' : 'Staging'))
      assert.equal(await $('.ls-environment').inputValue(), prod ? '44444444-4444-4444-8444-444444444444' : '33333333-3333-4333-8333-333333333333')
      if (!prod) await shot('discovery')
      await $('.ls-save-target').click()
      await $('.ls-check').click()
      await $('.ls-deploy').waitFor()
      await $('.ls-observed [data-health=connected]').waitFor()
      await shot(stage)
    }
    const { s, a } = await options()
    assert(a.id && a.id === s.railwayAccessId)
    assert.equal(s.targets.length, 2)
    assert(s.targets.every(t => t.provider === 'railway' && t.railwayAccessId === a.id && !t.railwayUnavailable && !t.active && !t.history?.length))
    await $('.ls-title button').last().click()
    await access()
    await $('.aa-revoke').click()
    await $('.aa-confirm').click()
    await project(false)
    for (const stage of stages) {
      await step(stage)
      await $('.ls-railway-stale').waitFor()
      assert(await $('.ls-check').isDisabled())
      assert.equal(await $('.ls-deploy:enabled').count(), 0)
    }
    await shot('revoked')
    const after = await options()
    assert(!after.a.id && !after.s.railwayAccessId && after.s.targets.length === 2 && after.s.targets.every(t => t.railwayUnavailable))
    assert.deepEqual(discoveries, stages)
    assert.deepEqual(targets, stages)
    assert.deepEqual(checks, stages)
    assert.equal(grants, 1)
    assert.deepEqual(errors, [])
    console.log('PASS', screen, 'Railway account, GitHub discovery, isolated test and production checks, revoke without deployment')
  } catch (error) {
    console.error(screen, errors, discoveries, targets, checks, (await $('body').innerText()).slice(-500).replaceAll(credential, '***').replaceAll(gitToken, '***'))
    if (process.env.SHOTS) await page.screenshot({ path: process.env.SHOTS + '/' + screen + '-railway-failed.png' })
    throw error
  } finally { await page.close() }
}

async function run() {
  build()
  for (const phone of [false, true]) await withCore(core => exercise(core, phone))
}
run().catch(e => { console.error(e); process.exitCode = 1 }).finally(() => rmSync(temp, { recursive: true, force: true }))
