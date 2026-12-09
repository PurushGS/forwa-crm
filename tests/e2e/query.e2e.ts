import {beforeAll,expect,it} from 'vitest'
import {object,data,request,json,params,session,tag,lead} from './helpers'

let path:string
const keys=['text','number','currency','date','select','ownerId','createdAt','updatedAt']
const ops=['eq','neq','contains','not_contains','in','nin','gt','gte','lt','lte','is_empty','not_empty']
type Row={id:string,data:Record<string,string|number>,ownerId:string,createdAt:string,updatedAt:string}
const rows:Row[]=[]
beforeAll(async()=>{
  path=(await object(keys.slice(0,5).map(type=>({key:type,type,label:type,config:type==='select'?{options:['a','b','c'].map(value=>({label:value,value}))}:{}}))))+'/records'
  for(const [i,x] of ['a','b','c'].entries())
    rows.push(await data(path,'POST',{ownerId:session(['admin','agent1','agent2'][i]).id,data:{
      name:x,text:x,number:[2,10,20][i],currency:[2,10,20][i],date:'2026-01-0'+(i+1),select:x}},201))
})
it.each(keys)('checks every filter operation on %s',async field=>{
  const value=(r:Row)=>field in r?r[field as 'ownerId']:r.data[field]
  const pivot=value(rows[1])
  for(const op of ops){
    const res=await request(path+params({filters:JSON.stringify([{field,op,value:['in','nin'].includes(op)?[pivot]:pivot}])}))
    if(keys.indexOf(field)>=5 && ['contains','not_contains'].includes(op)){await json(res,400);continue}
    const out=await json(res)
    const expected=rows.filter(r=>{
      const v=value(r)
      switch(op){
        case 'eq': case 'in':return v===pivot
        case 'neq':case 'nin':return v!==pivot
        case 'contains':return String(v).includes(String(pivot))
        case 'not_contains':return !String(v).includes(String(pivot))
        case 'gt':return v>pivot
        case 'gte':return v>=pivot
        case 'lt':return v<pivot
        case 'lte':return v<=pivot
        case 'is_empty':return !v
        case 'not_empty':return !!v
      }
    }).map(r=>r.id).sort()
    expect.soft(out.data.map((r:Row)=>r.id).sort(),field+' '+op).toEqual(expected)
    expect.soft(out.meta.total,field+' '+op).toBe(expected.length)
  }
})
it('sorts and pages with consistent totals',async()=>{
  for(const field of ['name','number','date']) for(const dir of ['asc','desc']){
    const ids=[]
    for(let page=1;page<=3;page++){
      const out=await json(await request(path+params({sort:field+':'+dir,page:String(page),pageSize:'1'})))
      expect(out.meta).toEqual({total:3,page,pageSize:1})
      ids.push(out.data[0].id)
    }
    expect(ids).toEqual((dir==='asc'?rows:[...rows].reverse()).map(r=>r.id))
  }
  for(const [query,page,pageSize,size] of [['page=0',1,50,3],['page=-1',1,50,3],['page=99999999',99999999,50,0],['pageSize=0',1,1,1],['pageSize=201',1,200,3],['pageSize=abc',1,50,3]] as const){
    const out=await json(await request(path+'?'+query))
    expect(out.meta).toEqual({total:3,page,pageSize})
    expect(out.data).toHaveLength(size)
  }
  await json(await request(path+'?sort=unknown:asc'),400)
})
it('handles invalid field names and literal scalar values',async()=>{
  for(const field of ['unknown','x'.repeat(1500)]) await json(await request(path+params({filters:JSON.stringify([{field,op:'eq',value:'a'}])})),400)
  for(const value of ["O'Brien",'50%','a_b','a\\b','ता','x'.repeat(1400),['other'],null]){
    const res=await request(path+params({filters:JSON.stringify([{field:'text',op:'eq',value}])}))
    if(res.status===200) expect((await json(res)).data).toEqual([])
    else {expect([400,422]).toContain(res.status);await json(res,res.status)}
  }
  expect((await json(await request(path))).meta.total).toBe(3)
})
it('searches escaped punctuation, short terms, phone and email',async()=>{
  const marker=tag(), phone='9'+String(Math.floor(Math.random()*1e9)).padStart(9,'0')
  const name="zx%_'\\"+marker
  const r=await data(lead,'POST',{data:{name,email:marker+'@qa.dev',phone}},201)
  for(const q of [name.slice(2),marker+'@qa.dev',phone,'zx']){
    for(const endpoint of [lead,'/search']){
      const results=await data(endpoint+params({q}))
      expect(results.map((hit:Row)=>hit.id)).toContain(r.id)
    }
  }
  expect(await data('/search?q=z')).toEqual([])
  expect(await data(path+'?q=a')).toEqual([rows[0]])
})
it.each([['ownerId','unassigned'],['createdAt','yesterday-ish'],['updatedAt','unknown']])('invalid typed filter %s gets a client error',async(field,value)=>{
  const res=await request(path+params({filters:JSON.stringify([{field,op:'eq',value}])}))
  expect([400,422]).toContain(res.status)
  await json(res,res.status)
})
