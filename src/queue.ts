// Entries reference immutable versions. Resolve all titles, artwork and sources
// from the current account's catalog, never from persisted browser data.
export type Entry={id:string,key:string}
export type Order={current?:Entry,upcoming:Entry[],history:Entry[],elapsed:number,heard:boolean}

export const emptyOrder=():Order=>({upcoming:[],history:[],elapsed:0,heard:false})
export const entry=(key:string):Entry=>({id:crypto.randomUUID(),key})

export function readOrder(storageKey:string):Order {
  try {
    const value=JSON.parse(localStorage.getItem(storageKey)??'null')
    if (!value || !Array.isArray(value.upcoming) || !Array.isArray(value.history) ||
        typeof value.heard!=='boolean' || !Number.isFinite(value.elapsed) || value.elapsed<0) return emptyOrder()
    const ids=new Set<string>()
    function parse(item:Entry) {
      if (!item || typeof item.key!=='string' || !item.key || typeof item.id!=='string' || !item.id || ids.has(item.id))
        throw Error('Invalid queue entry')
      ids.add(item.id)
      return {id:item.id,key:item.key}
    }
    return {current:value.current===undefined?undefined:parse(value.current),
      upcoming:value.upcoming.map(parse),history:value.history.map(parse),
      elapsed:value.elapsed,heard:value.heard}
  } catch {return emptyOrder()}
}

export function move(entries:Entry[],id:string,index:number) {
  const from=entries.findIndex(item=>item.id===id)
  if (from<0 || from===index || !Number.isInteger(index) || index<0 || index>=entries.length) return entries
  const next=entries.slice()
  next.splice(index,0,...next.splice(from,1))
  return next
}

export function shuffle(entries:Entry[],random=Math.random) {
  const next=entries.slice()
  for (let i=next.length-1;i>0;i--) {
    const j=Math.floor(random()*(i+1))
    const item=next[i]
    next[i]=next[j]
    next[j]=item
  }
  return next
}

export function reconcile(order:Order,available:Set<string>,offline:boolean) {
  if (offline) return order
  const allowed=(item:Entry)=>available.has(item.key)
  const lost=order.current && !allowed(order.current)
  return {...order,upcoming:order.upcoming.filter(allowed),history:order.history.filter(allowed),
    ...(lost?{current:undefined,elapsed:0,heard:false}:{})}
}
