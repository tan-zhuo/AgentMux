// Private Linux headless core, database, browser and tmux socket for browser tests.
const assert = require('node:assert/strict')
const { execFileSync, spawn, spawnSync } = require('node:child_process')
const { randomBytes } = require('node:crypto')
const { once } = require('node:events')
const fs = require('node:fs')
const net = require('node:net')
const { resolve } = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')
const { chromium } = require('playwright')

module.exports = async function withCore(run, prepareProfile) {
  assert.equal(process.platform, 'linux')
  assert(process.argv[2], 'Pass the path to a Linux headless AgentMux build')
  const binary = resolve(process.argv[2])
  const tmux = execFileSync('/bin/sh', ['-c', 'command -v tmux'], { encoding: 'utf8' }).trim()
  assert(tmux.startsWith('/'))
  const probe = net.createServer().listen(0, '127.0.0.1')
  await once(probe, 'listening')
  const addr = '127.0.0.1:' + probe.address().port
  await new Promise(done => probe.close(done))
  const home = fs.mkdtempSync('/tmp/agentmux-ui-')
  const token = randomBytes(32).toString('hex')
  const env = {
    PATH: '/usr/bin:/bin', SHELL: '/bin/sh', HOME: home, TMUX_TMPDIR: home,
    LD_LIBRARY_PATH: process.env.LD_LIBRARY_PATH, XDG_CONFIG_HOME: home, XDG_CACHE_HOME: home,
    AGENTMUX_TOKEN: token, AGENTMUX_DATA_DIR: home, DBUS_SESSION_BUS_ADDRESS: 'unix:path=' + home + '/no-bus',
  }
  const origin = 'http://' + addr
  async function rpc(name, ...args) {
    const response = await fetch(origin + '/api/call', {
      method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, args }),
    })
    if (!response.ok) assert.fail(name + ' failed with HTTP ' + response.status + ' ' + await response.text())
    return response.json()
  }
  let child, browser
  async function stop(signal = 'SIGTERM') {
    if (!child?.pid || child.exitCode !== null || child.signalCode !== null) return
    const exited = once(child, 'exit')
    child.kill(signal)
    await exited
  }
  async function restart(signal) {
    await stop(signal)
    child = spawn(binary, ['--serve', '--addr', addr], { env, cwd: home, stdio: 'ignore' })
    await once(child, 'spawn')
    for (let i = 0; ; i++) {
      if (await rpc('ServerService.Platform').catch(() => '') === 'linux') break
      assert(child.exitCode === null && child.signalCode === null && i < 120, 'Cannot reach the temporary server')
      await delay(100)
    }
  }
  try {
    fs.mkdirSync(home + '/.local/bin', { recursive: true })
    fs.writeFileSync(home + '/.profile', 'export PATH=/nonexistent\n')
    fs.writeFileSync(home + '/.local/bin/tmux',
      "#!/bin/sh\nexec '" + tmux.replaceAll("'", "'\\''") + "' -f /dev/null -S " + home + '/socket "$@"\n', { mode: 0o700 })
    if (prepareProfile) {
      env.AGENTMUX_DATA_DIR = resolve(home, 'profile')
      await prepareProfile({ binary, home, env })
    }
    await restart()
    await rpc('TreeService.SetSetting', 'language', 'zh')
    browser = await chromium.launch({ executablePath: process.env.CHROMIUM })
    await run({ browser, home, rpc, origin, token, restart })
  } finally {
    await browser?.close()
    await stop()
    spawnSync(tmux, ['-S', home + '/socket', 'kill-server'], { env, stdio: 'ignore' })
    fs.rmSync(home, { recursive: true, force: true })
  }
}
