// @vitest-environment jsdom
import {afterEach,expect,it} from 'vitest'
import {emptyOrder,entry,move,readOrder,reconcile,shuffle} from '../src/queue'

afterEach(()=>localStorage.clear())

it('U01 moves and removes only the chosen duplicate, ignoring invalid positions',()=>{
  const p=entry('P'),first=entry('A'),b=entry('B'),second=entry('A')
  const upcoming=[first,b,second]
  const moved=move(upcoming,second.id,0)
  expect(moved).toEqual([second,first,b])
  expect(moved.filter(item=>item.id!==first.id)).toEqual([second,b])
  expect(upcoming).toEqual([first,b,second])
  for (const index of [-1,3,0.5,NaN]) expect(move(upcoming,b.id,index)).toBe(upcoming)
  expect(move(upcoming,p.id,1)).toBe(upcoming)
})

it('U02 shuffles only upcoming entries once, preserving all copies and allowing a manual move',()=>{
  const first=entry('A'),second=entry('A'),b=entry('B')
  const items=[first,b,second]
  expect(shuffle([])).toEqual([])
  expect(shuffle([first])).toEqual([first])
  let calls=0
  const mixed=shuffle(items,()=>{calls++;return 0})
  expect(calls).toBe(2)
  expect(mixed).toEqual([b,second,first])
  expect(move(mixed,first.id,0)).toEqual([first,b,second])
  expect(items).toEqual([first,b,second])
})

it('U12 restores the right account only and removes stale versions only when online',()=>{
  const q={current:entry('P'),upcoming:[entry('A'),entry('B'),entry('A')],history:[entry('C')],elapsed:2,heard:true}
  localStorage.setItem('artist',JSON.stringify(q))
  expect(readOrder('listener')).toEqual(emptyOrder())
  expect(readOrder('artist')).toEqual(q)
  const allowed=new Set(['A'])
  expect(reconcile(q,allowed,true)).toBe(q)
  expect(reconcile(q,allowed,false)).toEqual({...emptyOrder(),upcoming:[q.upcoming[0],q.upcoming[2]]})
  for(const value of ['{','null','{}',JSON.stringify({...q,upcoming:[q.current]}),JSON.stringify({...q,history:[null]})]) {
    localStorage.setItem('artist',value)
    expect(readOrder('artist')).toEqual(emptyOrder())
  }
})
