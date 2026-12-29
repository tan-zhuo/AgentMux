import { probeSummary } from '../lib/tmuxHealth'
import { useEffect, useRef, useState } from 'react'
import {
  agents as agentApi,
  errText,
  getShellOrigin,
  servers as serverApi,
  toolkit,
  tree as treeApi,
} from '../lib/api'
import { usePhoneLayout } from '../lib/useCompact'
import type {
  DesktopOS,
  Agent,
  AgentChoice,
  AuthType,
  LocalHost,
  Project,
  ServerInput,
  ServerKind,
  TrustLevel,
  Workspace,
} from '../lib/types'
import { isDesktopKind, isLocalKind } from '../lib/types'
import { useAppStore } from '../store/useAppStore'
import { useDialogs, type Dialog } from '../store/useDialogs'
import { ExitingContext, usePresence } from '../lib/motion'
import { useT } from '../store/useI18n'
import { BrandSelect } from './BrandIcon'
import { DesktopDialog } from './DesktopDialog'
import { SkillDialog, SkillHistoryDialog } from './SkillDialogs'
import { SplitDialog } from './SplitDialog'
import { TransferDialog } from './TransferDialog'
import { Button, Field, Modal, Segmented, inputClass, textareaClass } from './ui'

export function Dialogs() {
  const live = useDialogs((s) => s.dialog)
  // The sheet is held for one beat after it closes so it can leave the way it
  // arrived. Every dialog below reads its own state from the store, which has
  // already moved on, so during that beat each guards itself with `?? live`
  // — the descriptor the sheet was opened with.
  const { value: dialog, exiting } = usePresence(live)
  if (!dialog) return null
  return (
    <ExitingContext.Provider value={exiting}>
      <DialogFor dialog={dialog} />
    </ExitingContext.Provider>
  )
}

function DialogFor({ dialog }: { dialog: NonNullable<Dialog> }) {
  switch (dialog.kind) {
    case 'server':
      return <ServerDialog held={dialog} />
    case 'project':
      return <ProjectDialog held={dialog} />
    case 'workspace':
      return <WorkspaceDialog held={dialog} />
    case 'agent':
      return <AgentDialog held={dialog} />
    case 'skill':
      return <SkillDialog held={dialog} />
    case 'skillHistory':
      return <SkillHistoryDialog held={dialog} />
    case 'split':
      return <SplitDialog />
    case 'transfer':
      return <TransferDialog mode={dialog.mode} />
    case 'desktop':
      return <DesktopDialog server={dialog.server} />
  }
}

function useDialogPlumbing() {
  const close = useDialogs((s) => s.close)
  const refreshSnapshot = useAppStore((s) => s.refreshSnapshot)
  const toast = useAppStore((s) => s.toast)
  const [saving, setSaving] = useState(false)

  async function submit<T>(fn: () => Promise<T>, okText: string, next?: (saved: T) => void) {
    if (saving) return
    const submitting = useDialogs.getState().dialog
    setSaving(true)
    try {
      const saved = await fn()
      await refreshSnapshot()
      toast('ok', okText)
      if (useDialogs.getState().dialog === submitting) {
        close()
        next?.(saved)
      }
    } catch (e) {
      toast('error', errText(e))
    } finally {
      setSaving(false)
    }
  }
  return { close, submit, saving, toast }
}

/** Where a system's own remote desktop listens, before anybody edits it. */
function desktopPort(os: DesktopOS): number {
  return os === 'windows' ? 3389 : 5900
}

function ServerDialog({ held }: { held: NonNullable<Dialog> }) {
  const t = useT()
  // The descriptor this sheet was opened with — not the store's, which is
  // already null while the sheet plays its exit.
  const dialog = held
  // A host handed in with no id is a starting point rather than an edit: the
  // "add this machine over SSH too" offer fills the address in and leaves the
  // rest of the form to be answered.
  const handed = dialog?.kind === 'server' ? dialog.server : undefined
  const existing = handed?.id ? handed : undefined
  const preset = handed?.id ? undefined : handed
  const servers = useAppStore((s) => s.snapshot.servers)
  const { close, submit, saving, toast } = useDialogPlumbing()

  const phone = usePhoneLayout()
  // Android's embedded core has no desktop ssh-agent socket.
  const embedded = !!getShellOrigin() && ['localhost', '127.0.0.1'].includes(location.hostname)
  const [form, setForm] = useState<ServerInput>({
    id: existing?.id ?? '',
    name: existing?.name ?? preset?.name ?? '',
    host: existing?.host ?? preset?.host ?? '',
    port: existing?.port ?? preset?.port ?? 22,
    username: existing?.username ?? preset?.username ?? '',
    authType: existing?.authType ?? preset?.authType ?? (embedded ? 'password' : 'agent'),
    keyPath: existing?.keyPath ?? preset?.keyPath ?? '',
    password: null,
    passphrase: null,
    jumpServerId: existing?.jumpServerId ?? null,
    tags: existing?.tags ?? [],
    favorite: existing?.favorite ?? false,
    trustLevel: existing?.trustLevel ?? 'normal',
  })
  const [tagText, setTagText] = useState((existing?.tags ?? []).join(', '))
  const [testing, setTesting] = useState(false)

  // Which kind of host is being added. Editing never changes it: a machine does
  // not stop being this computer, and the fields it would need do not exist.
  const initialKind = dialog.kind === 'server' && !embedded ? dialog.initialKind : undefined
  const [kind, setKind] = useState<ServerKind>(existing?.kind ?? preset?.kind ?? initialKind ?? 'ssh')
  const local = kind === 'local' || kind === 'localwin'
  // A desktop host is an address and a screen: no shell to log into, so none of
  // the fields that describe how to log in apply to it.
  const desk = kind === 'desktop'
  const [desktopOs, setDesktopOs] = useState<DesktopOS>(existing?.desktopOs || 'windows')
  const [posixSupport, setPosixSupport] = useState<LocalHost | null>(null)
  const [winSupport, setWinSupport] = useState<LocalHost | null>(null)
  const [platform, setPlatform] = useState('')
  useEffect(() => {
    // Asked once, before offering it: on Windows the POSIX answer is "is there
    // a WSL distribution to work in", and there is no point offering otherwise.
    // The native Windows flavour is only asked about — and only shown — where
    // it exists, which is Windows itself.
    let cancelled = false
    serverApi
      .localSupport()
      .then((s) => !cancelled && setPosixSupport(s))
      .catch(() => {})
    serverApi
      .platform()
      .then((p) => {
        if (cancelled) return
        setPlatform(p)
        if (p === 'windows')
          serverApi
            .localWinSupport()
            .then((s) => !cancelled && setWinSupport(s))
            .catch(() => {})
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [])
  const support = kind === 'localwin' ? winSupport : posixSupport

  // Test takes an ID and probes the saved profile. A changed label, tags or
  // orchestration policy do not affect the connection.
  function changedConnection() {
    if (!existing || local) return false
    if (form.host !== existing.host || form.port !== existing.port) return true
    if (desk) return desktopOs !== (existing.desktopOs || 'windows')
    if (form.username !== existing.username || form.authType !== existing.authType ||
        form.jumpServerId !== existing.jumpServerId) return true
    // A null secret keeps the saved one. An empty string clears it.
    if (form.authType === 'key') return form.keyPath !== existing.keyPath ||
      (form.passphrase !== null && (existing.hasPassphrase || form.passphrase !== ''))
    return form.authType === 'password' && form.password !== null && (existing.hasPassword || form.password !== '')
  }
  const connectionChanged = changedConnection()
  const probeCurrent = useRef(false)
  useEffect(() => {
    // An edit or closing this sheet invalidates a probe that is still running.
    return () => { probeCurrent.current = false }
  }, [connectionChanged])

  async function testConnection() {
    if (!existing || testing || connectionChanged) return
    setTesting(true)
    probeCurrent.current = true
    try {
      const p = await serverApi.test(existing.id)
      if (!probeCurrent.current) return
      if (p.ok) toast(p.tmux && !p.tmux.available ? 'warn' : 'ok', t('server.testResult', {
        ms: p.latencyMs,
        os: p.os || t('common.unknownOS'),
        tmux: probeSummary(p, t),
      }))
      else toast('error', p.error)
    } catch (e) {
      if (probeCurrent.current) toast('error', errText(e))
    } finally {
      setTesting(false)
    }
  }

  const set = <K extends keyof ServerInput>(k: K, v: ServerInput[K]) =>
    setForm((f) => ({ ...f, [k]: v }))

  const tagsField = (
    <Field label={t('server.tags')} hint={t('server.tags.hint')}>
      <input
        className={inputClass}
        value={tagText}
        onChange={(e) => setTagText(e.target.value)}
        placeholder="gpu, prod"
      />
    </Field>
  )

  const trustField = (
    <Field label={t('server.trust')} hint={t('server.trust.hint')}>
      <Segmented<TrustLevel>
        size="sm"
        value={form.trustLevel ?? 'normal'}
        onChange={(v) => set('trustLevel', v)}
        options={[
          {
            value: 'trusted',
            label: t('server.trust.trusted'),
            title: t('server.trust.trustedTitle'),
          },
          {
            value: 'normal',
            label: t('server.trust.normal'),
            title: t('server.trust.normalTitle'),
          },
          {
            value: 'production',
            label: t('server.trust.production'),
            title: t('server.trust.productionTitle'),
          },
        ]}
      />
    </Field>
  )

  const jumpField = (
    <Field label={t('server.jumpHost')} hint={t('server.jumpHost.hint')}>
      <select
        className={inputClass}
        value={form.jumpServerId ?? ''}
        onChange={(e) => set('jumpServerId', e.target.value || null)}
      >
        <option value="">{t('server.jumpHost.none')}</option>
        {servers
          // A jump host is a machine an SSH connection is made through,
          // which rules out this computer and anything with no SSH on it.
          .filter((s) => s.id !== form.id && !isLocalKind(s.kind) && !isDesktopKind(s.kind))
          .map((s) => (
            <option key={s.id} value={s.id}>
              {s.name} ({s.host})
            </option>
          ))}
      </select>
    </Field>
  )

  return (
    <Modal
      title={existing ? t('dialog.editName', { name: existing.name }) : t('server.addHost')}
      onClose={close}
      footer={
        <>
          {connectionChanged && (
            <p role="status" className="mr-auto min-w-0 text-xs leading-snug text-ink-300">{t('server.testSaveFirst')}</p>
          )}
          {existing && (
            <Button disabled={testing || connectionChanged} onClick={testConnection}>
              {t('tree.testConnection')}
            </Button>
          )}
          <Button onClick={close}>{t('common.cancel')}</Button>
          <Button
            variant="primary"
            disabled={saving || (local && !existing && !support?.supported)}
            onClick={() =>
              submit(
                async () => {
                  const tags = tagText
                    .split(',')
                    .map((t) => t.trim())
                    .filter(Boolean)
                  // A new local host has nothing to fill in, so the backend
                  // creates it: there is exactly one of this machine, and it
                  // knows what to call it.
                  const saved = local && !existing
                    ? await (kind === 'localwin' ? serverApi.addLocalWin(form.name) : serverApi.addLocal(form.name))
                    : await serverApi.save({ ...form, kind, tags, desktopOs: desk ? desktopOs : '' })
                  return saved
                },
                existing ? t('server.updated') : t('server.added'),
                dialog.kind === 'server' ? dialog.onSaved : undefined,
              )
            }
          >
            {t(saving ? 'common.saving' : 'common.save')}
          </Button>
        </>
      }
    >
      <div className="space-y-3 server-form">
        {!existing && (
          <Field
            label={t('server.whereWorkRuns')}
            hint={
              kind === 'localwin'
                ? t('server.kind.localwinHint')
                : local
                ? t('server.kind.localHint')
                : kind === 'sshwin'
                ? t('server.kind.sshwinHint')
                : kind === 'desktop'
                  ? t('server.kind.desktopHint')
                  : t('server.kind.sshHint')
            }
          >
            <Segmented<ServerKind>
              size="sm"
              value={kind}
              onChange={(v) => {
                setKind(v)
                const s = v === 'localwin' ? winSupport : posixSupport
                if ((v === 'local' || v === 'localwin') && s?.name && !form.name)
                  set('name', s.name)
                if (v === 'desktop') set('port', desktopPort(desktopOs))
                else if (form.port === 3389 || form.port === 5900) set('port', 22)
              }}
              options={[
                {
                  value: 'ssh',
                  label: t('server.kind.remote'),
                  title: t('server.kind.remoteTitle'),
                },
                {
                  value: 'sshwin',
                  label: t('server.kind.sshwin'),
                  title: t('server.kind.sshwinTitle'),
                },
                {
                  value: 'desktop',
                  label: t('server.kind.desktop'),
                  title: t('server.kind.desktopTitle'),
                },
                ...(embedded ? [] : [{
                  value: 'local' as ServerKind,
                  // On Windows the POSIX local host is WSL, and saying so is
                  // what makes the difference from the native option legible.
                  label:
                    platform === 'windows'
                      ? t('server.kind.localWsl')
                      : t('server.kind.local'),
                  title: t('server.kind.localTitle'),
                }]),
                ...(platform === 'windows'
                  ? [
                      {
                        value: 'localwin' as ServerKind,
                        label: t('server.kind.localwin'),
                        title: t('server.kind.localwinTitle'),
                      },
                    ]
                  : []),
              ]}
            />
          </Field>
        )}

        {local && !existing && support && !support.supported && (
          <p className="rounded-control border hairline bg-ink-800 px-2 py-1.5 text-[13px] leading-relaxed text-warn">
            {support.reason}
          </p>
        )}
        {local && !existing && support?.existingId && (
          <p className="rounded-control border hairline bg-ink-800 px-2 py-1.5 text-[13px] leading-relaxed text-ink-300">
            {t('server.alreadyInTree')}
          </p>
        )}

        <div className={local || phone ? '' : 'grid grid-cols-2 gap-3'}>
          <Field label={t('server.name')}>
            <input
              autoFocus={!phone}
              className={inputClass}
              value={form.name}
              onChange={(e) => set('name', e.target.value)}
              placeholder={local ? support?.name || t('tree.thisComputer') : 'gpu-box-01'}
            />
          </Field>
          {!local && !phone && tagsField}
        </div>

        {desk && (
          <Field label={t('server.desktopOs')} hint={t('server.desktopOs.hint')}>
            <Segmented<DesktopOS>
              size="sm"
              value={desktopOs}
              onChange={(v) => {
                setDesktopOs(v)
                // The port follows the system until somebody types over it,
                // the same way the desktop dialog's does.
                if (form.port === 0 || form.port === 3389 || form.port === 5900)
                  set('port', desktopPort(v))
              }}
              options={[
                { value: 'windows', label: t('server.os.windows'), title: t('server.os.windowsTitle') },
                { value: 'macos', label: t('server.os.macos'), title: t('server.os.macosTitle') },
                { value: 'linux', label: t('server.os.linux'), title: t('server.os.linuxTitle') },
              ]}
            />
          </Field>
        )}

        {local ? (
          <p className="rounded-control border hairline bg-ink-800 px-2 py-1.5 text-[13px] leading-relaxed text-ink-300">
            {t('server.localBlurb')}
          </p>
        ) : desk ? (
          <div className="grid grid-cols-[2fr_1fr] gap-3">
            <Field label={t('server.host')}>
              <input
                className={inputClass}
                autoCapitalize="none" spellCheck={false}
                value={form.host}
                onChange={(e) => set('host', e.target.value)}
                placeholder="10.0.0.12"
              />
            </Field>
            <Field label={t('server.port')}>
              <input
                type="number"
                className={inputClass}
                value={form.port}
                onChange={(e) => set('port', Number(e.target.value) || desktopPort(desktopOs))}
              />
            </Field>
          </div>
        ) : (
        <div className="grid grid-cols-[2fr_1fr_1.5fr] gap-3 ph-address">
          <Field label={t('server.host')}>
            <input
              className={inputClass}
              autoCapitalize="none" spellCheck={false}
              value={form.host}
              onChange={(e) => set('host', e.target.value)}
              placeholder="10.0.0.12"
            />
          </Field>
          <Field label={t('server.port')}>
            <input
              type="number"
              className={inputClass}
              value={form.port}
              onChange={(e) => set('port', Number(e.target.value) || 22)}
            />
          </Field>
          <Field label={t('server.username')}>
            <input
              className={inputClass}
              autoCapitalize="none" spellCheck={false}
              value={form.username}
              onChange={(e) => set('username', e.target.value)}
              placeholder="ubuntu"
            />
          </Field>
        </div>
        )}

        {!phone && !desk && trustField}

        {!local && !desk && (
        <Field label={t('server.auth')}>
          <Segmented<AuthType>
            size="sm"
            value={form.authType}
            onChange={(v) => set('authType', v)}
            options={[
              { value: 'agent', label: 'ssh-agent' },
              { value: 'key', label: t('server.auth.key') },
              { value: 'password', label: t('server.auth.password') },
            ]}
          />
        </Field>
        )}

        {!local && !desk && form.authType === 'key' && (
          <div className={phone ? 'space-y-3' : 'd-key-fields'}>
            <Field label={t('server.keyPath')} hint={t('server.keyPath.hint')}>
              <input
                className={inputClass}
                value={form.keyPath}
                onChange={(e) => set('keyPath', e.target.value)}
                placeholder="~/.ssh/id_ed25519"
              />
            </Field>
            <Field
              label={t('server.passphrase')}
              hint={
                existing?.hasPassphrase
                  ? t('server.secret.stored')
                  : t('server.secret.encrypted')
              }
            >
              <input
                type="password"
                className={inputClass}
                value={form.passphrase ?? ''}
                onChange={(e) => set('passphrase', e.target.value)}
                placeholder={existing?.hasPassphrase ? '••••••••' : ''}
              />
            </Field>
          </div>
        )}

        {!local && !desk && form.authType === 'password' && (
          <Field
            label={t('server.auth.password')}
            hint={existing?.hasPassword ? t('server.secret.stored') : t('server.secret.encrypted')}
          >
            <input
              type="password"
              className={inputClass}
              value={form.password ?? ''}
              onChange={(e) => set('password', e.target.value)}
              placeholder={existing?.hasPassword ? '••••••••' : ''}
            />
          </Field>
        )}

        {phone ? (
          <details className="ph-advanced">
            <summary>{t('phone.advanced')}</summary>
            {!local && tagsField}
            {!desk && trustField}
            {!local && !desk && jumpField}
          </details>
        ) : !local && !desk && jumpField}

        {existing?.hostKey && (
          <p className="rounded-control border hairline bg-ink-800 px-2 py-1.5 text-[13px] text-ink-300">
            {t('server.hostKeyPinned')}
          </p>
        )}
      </div>
    </Modal>
  )
}

function ProjectDialog({ held }: { held: NonNullable<Dialog> }) {
  const t = useT()
  // The descriptor this sheet was opened with — not the store's, which is
  // already null while the sheet plays its exit.
  const dialog = held
  const existing = dialog?.kind === 'project' ? dialog.project : undefined
  const { close, submit, saving } = useDialogPlumbing()

  const [form, setForm] = useState<Project>({
    id: existing?.id ?? '',
    name: existing?.name ?? '',
    description: existing?.description ?? '',
    folderId: existing?.folderId ?? null,
    sort: existing?.sort ?? 0,
    createdAt: existing?.createdAt ?? 0,
  })

  return (
    <Modal
      title={existing ? t('dialog.editName', { name: existing.name }) : t('project.new')}
      onClose={close}
      footer={
        <>
          <Button onClick={close}>{t('common.cancel')}</Button>
          <Button
            variant="primary"
            disabled={saving}
            onClick={() => submit(() => treeApi.saveProject(form), t('project.saved'), dialog.kind === 'project' ? dialog.onSaved : undefined)}
          >
            {saving ? t('common.saving') : t('common.save')}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label={t('server.name')}>
          <input
            autoFocus
            className={inputClass}
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            placeholder="checkout-service"
          />
        </Field>
        <Field label={t('project.description')}>
          <textarea
            rows={3}
            className={`${textareaClass} resize-none`}
            value={form.description}
            onChange={(e) => setForm({ ...form, description: e.target.value })}
          />
        </Field>
      </div>
    </Modal>
  )
}

function WorkspaceDialog({ held }: { held: NonNullable<Dialog> }) {
  const t = useT()
  // The descriptor this sheet was opened with — not the store's, which is
  // already null while the sheet plays its exit.
  const dialog = held
  const existing = dialog?.kind === 'workspace' ? dialog.workspace : undefined
  const presetProject = dialog?.kind === 'workspace' ? dialog.projectId : undefined
  const presetServer = dialog?.kind === 'workspace' ? dialog.serverId : undefined
  const snapshot = useAppStore((s) => s.snapshot)
  const hosts = snapshot.servers.filter((s) => !isDesktopKind(s.kind))
  const { close, submit, saving } = useDialogPlumbing()

  const [form, setForm] = useState<Workspace>({
    id: existing?.id ?? '',
    projectId: existing?.projectId ?? presetProject ?? snapshot.projects[0]?.id ?? '',
    // A preselected host might have disappeared or only support RDP/VNC.
    serverId: existing?.serverId ?? hosts.find((s) => s.id === presetServer)?.id ?? hosts[0]?.id ?? '',
    name: existing?.name ?? '',
    remotePath: existing?.remotePath ?? '',
    defaultTmuxSession: existing?.defaultTmuxSession ?? '',
    defaultAgentCommand: existing?.defaultAgentCommand ?? '',
    env: existing?.env ?? {},
    sort: existing?.sort ?? 0,
  })
  const [envText, setEnvText] = useState(
    Object.entries(existing?.env ?? {})
      .map(([k, v]) => `${k}=${v}`)
      .join('\n'),
  )

  return (
    <Modal
      title={existing ? t('dialog.editName', { name: existing.name }) : t('workspace.new')}
      onClose={close}
      wide
      footer={
        <>
          <Button onClick={close}>{t('common.cancel')}</Button>
          <Button
            variant="primary"
            disabled={saving}
            onClick={() =>
              submit(
                () => treeApi.saveWorkspace({ ...form, env: parseEnv(envText) }),
                t('workspace.saved'),
                dialog.kind === 'workspace' ? dialog.onSaved : undefined,
              )
            }
          >
            {saving ? t('common.saving') : t('common.save')}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('workspace.project')}>
            <select
              className={inputClass}
              value={form.projectId}
              onChange={(e) => setForm({ ...form, projectId: e.target.value })}
            >
              {snapshot.projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t('workspace.server')}>
            <select
              className={inputClass}
              value={form.serverId}
              onChange={(e) => setForm({ ...form, serverId: e.target.value })}
            >
              {hosts.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} (
                  {s.kind === 'local'
                    ? t('tree.thisComputer')
                    : s.kind === 'localwin'
                    ? t('tree.thisComputerWin')
                    : s.host}
                  )
                </option>
              ))}
            </select>
          </Field>
        </div>

        <div className="grid grid-cols-[1fr_2fr] gap-3 ph-path">
          <Field label={t('server.name')}>
            <input
              autoFocus
              className={inputClass}
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              placeholder="prod checkout"
            />
          </Field>
          <Field label={t('workspace.remotePath')} hint={t('workspace.remotePath.hint')}>
            <input
              className={inputClass}
              value={form.remotePath}
              onChange={(e) => setForm({ ...form, remotePath: e.target.value })}
              placeholder="/home/ubuntu/work/checkout"
            />
          </Field>
        </div>

        <Field label={t('workspace.defaultCommand')} hint={t('workspace.defaultCommand.hint')}>
          <input
            className={inputClass}
            value={form.defaultAgentCommand}
            onChange={(e) => setForm({ ...form, defaultAgentCommand: e.target.value })}
            placeholder="claude"
          />
        </Field>

        <Field label={t('workspace.env')} hint={t('workspace.env.hint')}>
          <textarea
            rows={4}
            className={`${textareaClass} resize-none font-mono`}
            value={envText}
            onChange={(e) => setEnvText(e.target.value)}
            placeholder={'ANTHROPIC_API_KEY=sk-...\nNODE_ENV=development'}
          />
        </Field>
      </div>
    </Modal>
  )
}

function parseEnv(text: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const line of text.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const i = trimmed.indexOf('=')
    if (i <= 0) continue
    out[trimmed.slice(0, i).trim()] = trimmed.slice(i + 1).trim()
  }
  return out
}

/** The select's value for "none of these — I'll type the command myself". */
const CUSTOM_AGENT = '__custom__'

function AgentDialog({ held }: { held: NonNullable<Dialog> }) {
  const t = useT()
  // The descriptor this sheet was opened with — not the store's, which is
  // already null while the sheet plays its exit.
  const dialog = held
  const existing = dialog?.kind === 'agent' ? dialog.agent : undefined
  const presetWorkspace = dialog?.kind === 'agent' ? dialog.workspaceId : undefined
  const presetCommand = dialog?.kind === 'agent' ? dialog.presetCommand : undefined
  const snapshot = useAppStore((s) => s.snapshot)
  const { close, submit, saving } = useDialogPlumbing()

  const initialWs =
    existing?.workspaceId ?? presetWorkspace ?? snapshot.workspaces[0]?.id ?? ''
  const [form, setForm] = useState<Agent>({
    employeeNo: existing?.employeeNo ?? 0,
    archived: existing?.archived ?? false,
    id: existing?.id ?? '',
    workspaceId: initialWs,
    name: existing?.name ?? '',
    command:
      existing?.command ??
      presetCommand ??
      snapshot.workspaces.find((w) => w.id === initialWs)?.defaultAgentCommand ??
      '',
    tmuxSession: existing?.tmuxSession ?? '',
    tmuxWindow: existing?.tmuxWindow ?? '',
    tmuxPaneId: existing?.tmuxPaneId ?? '',
    status: existing?.status ?? 'unknown',
    activity: existing?.activity ?? '',
    attention: existing?.attention ?? '',
    lastSeen: existing?.lastSeen ?? null,
    pid: existing?.pid ?? null,
    progressText: existing?.progressText ?? '',
    createdAt: existing?.createdAt ?? 0,
  })

  // The agent CLIs the workspace's server can actually run — the same list the
  // file browser's launcher offers. Picking a name people know beats recalling
  // the command that starts it, and the two places should ask the same way.
  const serverId = snapshot.workspaces.find((w) => w.id === form.workspaceId)?.serverId ?? ''
  const [choices, setChoices] = useState<AgentChoice[] | null>(null)
  const [custom, setCustom] = useState(false)

  useEffect(() => {
    if (!serverId) {
      setChoices([])
      setCustom(true)
      return
    }
    let cancelled = false
    setChoices(null)
    toolkit
      .installedAgents(serverId)
      .then((found) => {
        if (cancelled) return
        setChoices(found)
        // A command already in hand — an agent being edited, a workspace
        // default — keeps the field it came from unless one of the detected
        // agents owns it. An empty one starts on the first thing installed, so
        // the common case is a name, a Save, and nothing to remember.
        setForm((f) => {
          if (f.command.trim()) {
            setCustom(!found.some((c) => c.command === f.command))
            return f
          }
          const first = found[0]
          setCustom(!first)
          return first ? { ...f, command: first.command } : f
        })
      })
      .catch(() => {
        if (cancelled) return
        setChoices([])
        setCustom(true)
      })
    return () => {
      cancelled = true
    }
  }, [serverId])

  const selected = choices?.find((c) => c.command === form.command)

  // Keep the suggested session name in step with the name until the user edits it.
  const [sessionTouched, setSessionTouched] = useState(!!existing?.tmuxSession)

  // A session the app named itself goes on following the agent's name: the save
  // renames the live tmux session to match, so watching the field change as the
  // name is typed is the truth rather than a suggestion. A session the user
  // typed is theirs and stays where it is.
  useEffect(() => {
    if (!existing?.tmuxSession) return
    let cancelled = false
    agentApi
      .suggestSession(existing.workspaceId, existing.name)
      .then((s) => {
        if (!cancelled && s === existing.tmuxSession) setSessionTouched(false)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [existing?.workspaceId, existing?.name, existing?.tmuxSession])
  useEffect(() => {
    if (sessionTouched || !form.workspaceId || !form.name.trim()) return
    let cancelled = false
    agentApi
      .suggestSession(form.workspaceId, form.name)
      .then((s) => {
        if (!cancelled) setForm((f) => ({ ...f, tmuxSession: s }))
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [form.workspaceId, form.name, sessionTouched])

  return (
    <Modal
      title={existing ? t('dialog.editName', { name: existing.name }) : t('agent.new')}
      onClose={close}
      footer={
        <>
          <Button onClick={close}>{t('common.cancel')}</Button>
          <Button
            variant="primary"
            disabled={saving}
            onClick={() => submit(() => agentApi.save(form), t('agent.saved'))}
          >
            {saving ? t('common.saving') : t('common.save')}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label={t('agent.workspace')}>
          <select
            className={inputClass}
            value={form.workspaceId}
            onChange={(e) => {
              const ws = snapshot.workspaces.find((w) => w.id === e.target.value)
              setForm((f) => ({
                ...f,
                workspaceId: e.target.value,
                command: f.command || ws?.defaultAgentCommand || '',
              }))
            }}
          >
            {snapshot.workspaces.map((w) => {
              const project = snapshot.projects.find((p) => p.id === w.projectId)
              return (
                <option key={w.id} value={w.id}>
                  {project?.name ?? '?'} / {snapshot.servers.find(s => s.id === w.serverId)?.name ?? '?'} / {w.name || w.remotePath}
                </option>
              )
            })}
          </select>
        </Field>

        <Field
          label={t('agent.type')}
          hint={
            choices === null
              ? t('agent.type.detecting')
              : choices.length === 0
                ? t('agent.type.none')
                : selected
                  ? selected.command
                  : undefined
          }
        >
          <BrandSelect
            brand={custom ? '' : selected?.id ?? ''}
            fallback={null}
            className={inputClass}
            disabled={choices === null}
            value={custom || !selected ? CUSTOM_AGENT : selected.id}
            onChange={(e) => {
              const pick = choices?.find((c) => c.id === e.target.value)
              if (!pick) {
                setCustom(true)
                return
              }
              setCustom(false)
              // The agent's own id is the name people would have typed here
              // anyway, and an empty name is the only one worth guessing at.
              setForm((f) => ({ ...f, command: pick.command, name: f.name || pick.id }))
            }}
          >
            {choices === null && <option value={CUSTOM_AGENT}>{t('agent.type.detecting')}</option>}
            {choices?.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
                {c.version ? ` · ${c.version}` : ''}
              </option>
            ))}
            {choices !== null && <option value={CUSTOM_AGENT}>{t('agent.type.custom')}</option>}
          </BrandSelect>
        </Field>

        {(custom || (choices !== null && !selected)) && (
          <Field label={t('agent.command')} hint={t('agent.command.hint')}>
            <input
              className={`${inputClass} font-mono`}
              value={form.command}
              onChange={(e) => setForm({ ...form, command: e.target.value })}
              placeholder="claude"
            />
          </Field>
        )}

        <Field label={t('server.name')}>
          <input
            autoFocus
            className={inputClass}
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            placeholder="claude-backend"
          />
        </Field>

        <Field label={t('agent.tmuxSession')} hint={t('agent.tmuxSession.hint')}>
          <input
            className={`${inputClass} font-mono`}
            value={form.tmuxSession}
            onChange={(e) => {
              setSessionTouched(true)
              setForm({ ...form, tmuxSession: e.target.value })
            }}
            placeholder="agentmux/project/agent"
          />
        </Field>
      </div>
    </Modal>
  )
}
