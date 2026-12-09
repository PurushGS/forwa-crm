import { expect,it } from 'vitest'
import Papa from 'papaparse'
import { writeFileSync } from 'node:fs'
import { object,data,request,json,params,session,tag } from './helpers'

it('imports 100000 and streams every escaped row back',async()=>{
  const path=await object([{key:'serial',type:'text',label:'Serial',isUnique:true}])
  const count=100000
  const sentinel='quoted "name", with\nnewline'
  const rows=Array.from({length:count},(_,i)=>[String(i),i===0?sentinel:'Item '+i])
  const csv=Papa.unparse([['Code','Title'],...rows])
  const start=performance.now()
  const job=(await json(await request(path+'/import'+params({mode:'upsert',mapping:JSON.stringify({Code:'serial',Title:'name'})}),'POST',csv,'admin',{'content-type':'text/csv'}),201)).data
  const importMs=performance.now()-start
  expect(job).toMatchObject({status:'completed',created:count,total:count,failed:0,updated:0})
  // v0.1 change: list totals above 10,000 are planner estimates (meta.totalIsEstimate); the exact row count is checked via the export below.
  const meta=(await json(await request(path+'/records?pageSize=1'))).meta
  expect(meta).toMatchObject({totalIsEstimate:true})
  expect(meta.total).toBeGreaterThan(10000)
  expect(await data('/imports/'+job.id)).toEqual(job)
  expect(await data('/imports')).toContainEqual(job)
  const begin=performance.now()
  const response=await request(path+'/export?format=csv')
  expect(response.status).toBe(200)
  expect(response.headers.get('content-type')).toContain('text/csv')
  const chunks:Uint8Array[]=[]
  let firstByteMs=0
  const reader=response.body!.getReader()
  for (;;) {
    const {done,value}=await reader.read()
    if(done) break
    if(!chunks.length) firstByteMs=performance.now()-begin
    chunks.push(value)
  }
  const exportMs=performance.now()-begin
  const parsed=Papa.parse<{serial:string,name:string}>(Buffer.concat(chunks).toString(),{header:true,skipEmptyLines:true})
  expect(parsed.errors).toEqual([])
  expect(parsed.data.length).toBe(count)
  const byCode=new Map(parsed.data.map(r=>[r.serial,r.name]))
  expect(rows.every(([code,name])=>byCode.get(code)===name)).toBe(true)
  writeFileSync('docs/qa/csv-results.json',JSON.stringify({path,rows:count,importMs,rowsPerSecond:count*1000/importMs,firstByteMs,exportMs},null,2))
  const filtered=await request(path+'/export'+params({q:'quoted',filters:JSON.stringify([{field:'serial',op:'eq',value:'0'}])}))
  expect(filtered.status).toBe(200)
  expect(Papa.parse(await filtered.text(),{header:true,skipEmptyLines:true}).data).toEqual([expect.objectContaining({name:sentinel,serial:'0'})])
})
it('imports multipart with row validation and explicit owner mapping',async()=>{
  const name=tag()
  const file=new FormData()
  file.set('file',new Blob([Papa.unparse([['Name','Email','Stage','Owner'],[name,name+'@qa.dev','New','agent1@forwa.dev'],['bad','incorrect','',''],['stage','','invalid',''],['','','',''] ,['',name+'x@qa.dev','','']])]),'qa.csv')
  file.set('mapping',JSON.stringify({Name:'name',Email:'email',Stage:'stage',Owner:'__owner'}))
  const job=(await json(await request('/objects/lead/import','POST',file),201)).data
  expect(job).toMatchObject({created:1,failed:3,errors:[{row:3},{row:4},{row:5}]})
  expect(await data('/objects/lead/records?q='+name)).toEqual([expect.objectContaining({ownerId:session('agent1').id,data:expect.objectContaining({name})})])
})
it('reports malformed CSV while importing the valid preceding row',async()=>{
  const path=await object()
  const res=await request(path+'/import','POST','name\ngood\n"unterminated','admin',{'content-type':'text/csv'})
  const job=(await json(res,201)).data
  expect.soft(job).toMatchObject({created:1,failed:1,errors:[{row:3}]})
  expect(await data(path+'/records')).toEqual([expect.objectContaining({data:{name:'good'}})])
})
it('rejects an invalid Google Sheet URL with a validation error',async()=>{
  const out=await json(await request('/objects/lead/import','POST',{sheetUrl:'https://example.invalid/qa'}),422)
  expect(out.error.code).toBe('validation_failed')
})
