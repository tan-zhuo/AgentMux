import { call, callWithSignal } from './api'
import { roomRead } from './roomRefresh'
import type { DeliveryRepo } from './delivery'

export type Stage = 'test' | 'production'
export type Host = 'vercel' | 'railway' | 'render'
export interface RailwayTarget {
  project: string
  service: string
  environment: string
  projectName: string
  serviceName: string
  environmentName: string
}
export interface TargetConfig {
  stage: Stage
  provider: Host
  railwayAccessId?: string
  project: string
  service: string
  environment: string
  team: string
  branch: string
  domain: string
}
export type DeployStatus = 'queued' | 'building' | 'ready' | 'failed' | 'cancelled' | 'unknown' | 'connected'
export interface Target extends TargetConfig {
  railwayUnavailable?: boolean
  info?: { name:string; id:string; status:DeployStatus; sha:string; domains:string[]; url?:string }
  checkedAt?: number
  head?: string
  active?: boolean
  history?: {at:number; sha:string; status:string; id:string}[]
}
export interface SetupSpec {
  provider: DeliveryRepo['provider']
  repository: string
  team: string
  org: string
  region: string
  domain: string
  zone: string
  preview: boolean
}
export interface AutoSetup extends Omit<SetupSpec,'repository'|'domain'> {
  id: string
  owner: string
  root: string
  roomId?: string
  projectId?: string
  unavailable?: boolean
}
export type SetupKeys = Record<'git'|'vercel'|'neon'|'cloudflare', string>
export interface SetupRelease {
  status: DeployStatus|'approval'|'unverified'
  sha?: string
  checkedAt?: number
}
export interface SetupState {
  auto?: boolean
  title?: string
  reason?: string
  roomId?: string
  test?: SetupRelease
  production?: SetupRelease
  id: string
  spec: SetupSpec
  status: 'armed'|'running'|'paused'|'unknown'|'ready'|'expired'
  steps: string[]
  done: number
  updated: number
  expires: number
  error?: string
  base?: string
  projectId?: string
  testDb?: string
  productionDb?: string
  record?: string
}
export interface LaunchState {
  autoSetup?: AutoSetup
  railwayAccessId?: string
  setup?: SetupState
  revision: number
  repo?: DeliveryRepo
  goal: string
  phase: string
  share: boolean
  brief: string
  targets: Target[]
}
export interface OnboardingBrief {
  id: string
  name: string
  avatar?: string
  kind: 'chat' | 'workspace' | 'cloud'
  room: string
  role: string
  duty: string
  department: string
  skills: string[]
  project: string
  goal: string
  progress: Record<'queued'|'running'|'review'|'blocked'|'accepted', number>
}

// Credentials go only to the binding RPC. A status read must never replay a deploy.
const launchCall = (method: string, room: string, ...args: unknown[]) =>
  call<LaunchState>('CloudService',method,room,...args)

export const launch = {
  authorizeAuto: (room:string, rev:number, previous:string, spec:Omit<AutoSetup,'id'>, keys:SetupKeys, reauthorize=false) =>
    launchCall('AutoAuthorize',room,rev,previous,{...spec, global: !spec.roomId && !spec.projectId, reauthorize},keys,spec.owner),
  revokeAuto: (room:string, rev:number, id:string) => launchCall('AutoRevoke',room,rev,id),
  authorize: (room:string, rev:number, spec:SetupSpec, keys:SetupKeys) =>
    launchCall('SetupAuthorize',room,rev,spec,keys,spec.repository),
  pauseSetup: (room:string, id:string) => call<void>('CloudService','SetupPause',room,id),
  resumeSetup: (room:string, rev:number, id:string) => launchCall('SetupResume',room,rev,id),
  forgetSetup: (room:string, rev:number, id:string) => launchCall('SetupForget',room,rev,id),
  options: (room: string) => roomRead(signal=>callWithSignal<LaunchState>(signal,'CloudService','LaunchOptions',room)),
  brief: (room: string, rev: number, goal: string, phase: string, share: boolean) =>
    launchCall('LaunchBrief',room,rev,goal,phase,share),
  onboarding: (room: string) => roomRead(signal=>callWithSignal<OnboardingBrief[]>(signal,'OrchService','RoomOnboarding',room)),
  dns: (room: string, rev: number, stage: Stage) => call<boolean>('CloudService','LaunchDNS',room,rev,stage),
  repository: (room: string, rev: number) => call<string>('CloudService','LaunchRepository',room,rev),
  railwayTargets: (room:string, rev:number, stage:Stage, accessId:string, owner:AbortSignal) =>
    callWithSignal<RailwayTarget[]>(owner,'CloudService','RailwayTargets',room,rev,stage,accessId),
  target: (room: string, rev: number, config: TargetConfig, token: string) =>
    launchCall('LaunchTarget',room,rev,config,token),
  forget: (room: string, rev: number, stage: Stage) => launchCall('LaunchForget',room,rev,stage),
  check: (room: string, rev: number, stage: Stage) => launchCall('LaunchCheck',room,rev,stage),
  deploy: (room: string, rev: number, stage: Stage, head: string, confirmation: string) =>
    launchCall('LaunchDeploy',room,rev,stage,head,confirmation),
  status: (room: string, rev: number, stage: Stage) => launchCall('LaunchStatus',room,rev,stage),
  resolve: (room: string, rev: number, stage: Stage, confirmation: string) =>
    launchCall('LaunchResolve',room,rev,stage,confirmation),
}
