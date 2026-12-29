import { Minus, Plus, RotateCcw, Type, X } from 'lucide-react'
import { useRef } from 'react'
import { createPortal } from 'react-dom'
import { defaultType, lineChoices, minSize, maxSize, terminalOptions } from '../lib/terminalType'
import { useI18n, useT } from '../store/useI18n'
import { focusTerminal } from '../store/useTermKeys'
import { useTerminalType, setTerminalType } from '../store/useTerminalType'

const labels={
  title:['终端排版','終端機排版','端末の表示','Terminal text'],
  size:['字号','字級','文字サイズ','Font size'],
  compact:['紧凑','緊湊','狭い','Tight'],
  normal:['适中','適中','標準','Normal'],
  roomy:['宽松','寬鬆','広い','Loose'],
  line:['行距','行距','行間','Spacing'],
  face:['等宽字体','等寬字型','等幅フォント','Monospace font'],
  mixed:['中英混排优先','中英混排優先','CJK 優先','Prefer CJK monospace'],
  native:['系统等宽优先','系統等寬優先','システム優先','Prefer system monospace'],
  reset:['恢复默认','恢復預設','既定に戻す','Reset'],
  note:['应用于此设备的所有终端','適用於此裝置的所有終端機','この端末の全セッションに適用','All terminals on this device'],
}
export function TerminalTypeControl({phone=false}:{phone?:boolean}){
  const lang=useI18n(s=>s.lang), t=useT()
  const tx=(key:keyof typeof labels)=>labels[key][{zh:0,'zh-Hant':1,ja:2,en:3}[lang]]
  const style=useTerminalType()
  const {size,line,native}=style
  const dialog=useRef<HTMLDialogElement>(null)
  const button=useRef<HTMLButtonElement>(null)
  function open(){
    const el=dialog.current, bounds=button.current?.getBoundingClientRect()
    if(!el || !bounds) return
    el.showModal()
    el.style.left=Math.max(6,Math.min(innerWidth-el.offsetWidth-6,bounds.right-el.offsetWidth+8))+'px'
    el.style.top=Math.max(6,Math.min(innerHeight-el.offsetHeight-6,bounds.bottom+9))+'px'
  }
  return <>
    <button className={phone?'ph-icon tt-open':'am-icon-btn tt-open'} ref={button} title={tx('title')}
      aria-haspopup="dialog" aria-label={tx('title')} onClick={open}><Type size={phone?20:17}/></button>
    {createPortal(<dialog className="tt-panel" ref={dialog} aria-label={tx('title')}
      onClose={()=>{if(!phone)focusTerminal()}}
      onClick={e=>{if(e.target===e.currentTarget)dialog.current?.close()}}>
      <div>
        <header><strong>{tx('title')}</strong>
          <button aria-label={t('common.close')} onClick={()=>dialog.current?.close()}><X size={17}/></button></header>
        <div className="tt-example" style={{fontFamily:terminalOptions(style).fontFamily,fontSize:size,lineHeight:1.4*line}}>
          <div>~/app $ git status</div>
          <div>main · AgentMux 终端</div>
        </div>
        <div className="tt-row"><span>{tx('size')}</span>
          <button className="tt-minus" disabled={size<=minSize} aria-label={tx('size')+' −'} onClick={()=>setTerminalType({size:size-1})}><Minus size={16}/></button>
          <output>{size} px</output>
          <button className="tt-plus" disabled={size>=maxSize} aria-label={tx('size')+' +'} onClick={()=>setTerminalType({size:size+1})}><Plus size={16}/></button>
        </div>
        <div className="tt-row"><span>{tx('line')}</span>
          {(['compact','normal','roomy'] as const).map((key,i)=><button key={key} aria-pressed={line===lineChoices[i]}
            onClick={()=>setTerminalType({line:lineChoices[i]})}>{tx(key)}</button>)}
        </div>
        <label className="tt-row"><span>{tx('face')}</span>
          <select value={native?'native':'mixed'} onChange={e=>setTerminalType({native:e.target.value==='native'})}>
            <option value="mixed">{tx('mixed')}</option><option value="native">{tx('native')}</option>
          </select>
        </label>
        <footer><small>{tx('note')}</small>
          <button className="tt-reset" onClick={()=>setTerminalType(defaultType)}><RotateCcw size={13}/>{tx('reset')}</button></footer>
      </div>
    </dialog>,document.body)}
  </>
}
