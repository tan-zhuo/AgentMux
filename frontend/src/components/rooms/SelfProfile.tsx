import { BriefcaseBusiness, Building2, ChevronRight, Clock3, Pencil, X } from 'lucide-react'
import { useLayoutEffect, useRef, useState } from 'react'
import { create } from 'zustand'
import { useFmt, useI18n, useT } from '../../store/useI18n'
import { Portrait } from './Portrait'
import { useProfilePosition } from './useProfilePosition'
import './selfProfile.css'

const labels = {
  title:['我的名片','我的名片','マイプロフィール','My profile'],
  edit:['编辑资料','編輯資料','プロフィール編集','Edit profile'],
  local:['仅在这台设备上显示','僅在此裝置顯示','このデバイスにのみ表示','Visible on this device only'],
  name:['昵称','暱稱','表示名','Name'],
  role:['职位','職位','役職','Job title'],
  company:['组织','組織','組織','Organization'],
  status:['个性签名','個人簽名','ひとこと','Bio'],
  avatar:['头像','頭像','アバター','Avatar'],
  zone:['时区','時區','タイムゾーン','Time zone'],
  storage:['本机无法保存资料，请检查存储权限。','此裝置無法儲存資料，請檢查儲存權限。','端末の保存権限を確認してください。','Check storage permissions on this device.'],
} as const
function useLabels() {
  const i = {zh:0,'zh-Hant':1,ja:2,en:3}[useI18n(s=>s.lang)]
  return (key: keyof typeof labels) => labels[key][i]
}
const avatars = ['me','13','28','41','64','3','7','9']
const fields = {name:36,role:48,company:64,status:96}
const key = 'agentmux.self.profile.v1'
function read() {
  const data = { name:'',role:'',company:'',status:'',avatar:'me' }
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? '{}')
    if (avatars.includes(saved.avatar)) data.avatar = saved.avatar
    for (const k of Object.keys(fields) as (keyof typeof fields)[]) {
      if (typeof saved[k] === 'string') data[k] = saved[k].slice(0,fields[k]).trim()
    }
  } catch { /* Keep the default portrait if storage isn't available. */ }
  return data
}

const useProfile = create(() => ({data:read(), anchor:null as HTMLElement | null}))

export function SelfAvatar({size=36, className='', beforeOpen}: {size?:number; className?:string; beforeOpen?:()=>void}) {
  const data = useProfile(s=>s.data)
  const label = useLabels()('title')
  return <button type="button" title={label} aria-label={label} aria-haspopup="dialog"
    className={'rw-avatar rw-portrait my-avatar '+className} style={{width:size,height:size}}
    onClick={e => {
      e.stopPropagation()
      beforeOpen?.()
      useProfile.setState({anchor:e.currentTarget})
    }}>
    <Portrait seed={data.avatar} self={data.avatar==='me'} size={size}/>
  </button>
}

export function SelfProfileRow() {
  const data = useProfile(s => s.data)
  const tx = useLabels()
  const summary = [data.company, data.role].filter(Boolean).join(' · ') || data.status || tx('edit')
  return <button type="button" className="ph-profile" aria-haspopup="dialog" title={tx('title')}
    onClick={e => useProfile.setState({anchor:e.currentTarget})}>
    <span className="ph-photo"><Portrait seed={data.avatar} self={data.avatar==='me'} size={56}/></span>
    <span className="ph-profile-info">
      <strong>{data.name || tx('title')}</strong>
      <small>{summary}</small>
    </span>
    <ChevronRight size={19}/>
  </button>
}

export function SelfProfile() {
  const anchor = useProfile(s=>s.anchor)
  return anchor ? <Card anchor={anchor}/> : null
}

function Card({anchor}:{anchor:HTMLElement}) {
  const t = useT(), tx = useLabels(), fmt = useFmt()
  const dialog = useRef<HTMLDialogElement>(null)
  const data = useProfile(s=>s.data)
  const [editing,edit] = useState(false)
  const [draft,update] = useState(data)
  const [error,warn] = useState(false)
  function close() { dialog.current?.close() }
  function save() {
    const cleaned = { ...draft, name:draft.name.trim(), role:draft.role.trim(), company:draft.company.trim(), status:draft.status.trim() }
    try { localStorage.setItem(key, JSON.stringify(cleaned)) }
    catch { warn(true); return }
    useProfile.setState({data:cleaned})
    update(cleaned)
    edit(false)
  }
  useLayoutEffect(() => {
    dialog.current?.showModal()
  }, [])
  useProfilePosition(dialog,anchor)
  return <dialog className="my-card" ref={dialog} aria-label={tx('title')}
    onClose={() => { useProfile.setState({anchor:null}); anchor.focus({preventScroll:true}) }}
    onClick={e=>{
      const r=e.currentTarget.getBoundingClientRect()
      if (e.target===e.currentTarget && (e.clientX<r.left || e.clientX>r.right || e.clientY<r.top || e.clientY>r.bottom)) close()
    }}>
    <div className="my-cover"><button aria-label={t('common.close')} onClick={close}><X size={17}/></button></div>
    <div className="my-content">
      <div className="my-photo"><Portrait seed={draft.avatar} self={draft.avatar==='me'} size={78}/></div>
      {editing ? <form onSubmit={e=>{e.preventDefault(); save()}}>
        <div className="my-options" role="group" aria-label={tx('avatar')}>{avatars.map((a,i)=>
          <button type="button" key={a} aria-label={tx('avatar')+' '+(i+1)} aria-pressed={a===draft.avatar}
            onClick={()=>update({...draft,avatar:a})}><Portrait seed={a} self={a==='me'} size={34}/></button>)}</div>
        {(Object.keys(fields) as (keyof typeof fields)[]).map(k=><label key={k}>{tx(k)}
          <input className="am-input" name={k} autoFocus={k==='name'} value={draft[k]} placeholder={k==='name'?t('room.me'):undefined}
            maxLength={fields[k]} onChange={e=>update({...draft,[k]:e.target.value})}/></label>)}
        <small>{tx('local')}</small>{error && <p role="alert">{tx('storage')}</p>}
        <footer><button className="am-button" type="button" onClick={()=>{update(data);edit(false);warn(false)}}>{t('common.cancel')}</button>
          <button className="am-button" data-variant="primary">{t('common.save')}</button></footer>
      </form> : <>
        <h2>{data.name || t('room.me')}<small>{tx('title')}</small></h2>
        {data.status && <p>{data.status}</p>}
        <dl>{([[Building2,'company', data.company],[BriefcaseBusiness,'role',data.role],[Clock3,'zone',fmt.zone]] as const).map(([Icon,k,v])=>
          <div key={k}><dt><Icon size={15}/>{tx(k)}</dt><dd>{v || '—'}</dd></div>)}</dl>
        <button type="button" className="am-button my-edit" onClick={()=>edit(true)}><Pencil size={15}/>{tx('edit')}</button>
      </>}
    </div>
  </dialog>
}
