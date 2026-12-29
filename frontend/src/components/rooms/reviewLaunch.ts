import { createContext } from 'react'
import type { Delivery } from '../../lib/delivery'

// Only a card in the current chat can open this room's project settings.
type SetupLink = {id:string; name:string}
export const EnterProject = createContext<((room:string)=>void)|undefined>(undefined)
export const OpenSetup = createContext<((stage?:'test'|'production', group?:SetupLink)=>void)|undefined>(undefined)
export const ReviewLaunch = createContext<((d:Delivery)=>void) | undefined>(undefined)
