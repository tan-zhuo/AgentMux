import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useHostText } from './hostText'

export function HostPager({paging,total,change}:{paging:{page:number;pages:number;start:number;items:unknown[]};total:number;change:(n:number)=>void}){
  const tx = useHostText()
  const {page,pages,start,items} = paging
  if(pages<=1) return null
  return <nav className="fi-pages" aria-label={tx('page')}>
    <small>{start+1}–{start+items.length} / {total}</small>
    <button disabled={!page} aria-label={tx('prev')} onClick={()=>change(page-1)}><ChevronLeft size={17}/></button>
    <select aria-label={tx('page')} value={page} onChange={e=>change(Number(e.target.value))}>
      {Array.from({length:pages},(_,i)=><option key={i} value={i}>{i+1} / {pages}</option>)}
    </select>
    <button disabled={page+1>=pages} aria-label={tx('next')} onClick={()=>change(page+1)}><ChevronRight size={17}/></button>
  </nav>
}
