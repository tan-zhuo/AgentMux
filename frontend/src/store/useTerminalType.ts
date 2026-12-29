import { create } from 'zustand'
import { defaultType, validType, type TerminalType } from '../lib/terminalType'

const key='agentmux.terminal.type.v1'
function read(){
  try { return validType(JSON.parse(localStorage.getItem(key)??'null')) }
  catch { return defaultType }
}
export const useTerminalType = create<TerminalType>(()=>read())

export function setTerminalType(patch:Partial<TerminalType>){
  const next=validType({...useTerminalType.getState(),...patch})
  useTerminalType.setState(next)
  try { localStorage.setItem(key,JSON.stringify(next)) } catch { /* Keep this window's choice. */ }
}

export const useTerminalGrid = create<{tab:string;cols:number;rows:number}>(()=>({tab:'',cols:0,rows:0}))
