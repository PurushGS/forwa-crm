import {expect,it,afterAll} from 'vitest'
import {createServer} from 'node:http'
import {createHmac} from 'node:crypto'
import {spawn,type ChildProcess} from 'node:child_process'
import {setTimeout as delay} from 'node:timers/promises'
import {request,json,data,tag,lead,object,remove} from './helpers'

it('inbound mapping, defaults, dedupe, form, array, logs and disabled token',async()=>{
  const name=tag(),email=name+'@qa.dev'
  const path='/webhooks/inbound'
  const hook=await data(path,'POST',{name,objectKey:'lead',mapping:{name:'title',email:'mail'},defaults:{city:'Pune'}},201)
  const url=new URL(hook.url).pathname
  try{
    expect(await data(path)).toContainEqual(hook)
    const payload={title:name,mail:email}
    const first=await data(url,'POST',payload,202,'')
    expect(first.created).toBe(true)
    expect(await data(lead+'/'+first.recordId)).toMatchObject({ownerId:null,data:{name,email,city:'Pune'}})
    expect(await data(url,'POST',payload,202,'')).toMatchObject({created:false,recordId:first.recordId})
    expect(await data(url,'POST',new URLSearchParams(payload),202,'')).toMatchObject({created:false,recordId:first.recordId})
    expect(await data(url,'POST',[payload,{title:'other',mail:'b'+email}],202,'')).toMatchObject({bulk:{created:1,updated:1,failed:0}})
    expect(await data(path+'/'+hook.id+'/events')).toContainEqual(expect.objectContaining({status:'processed',recordId:first.recordId,payload}))
    await json(await request(url,'POST','{','',{'content-type':'application/json'}),400)
    expect(await data(path+'/'+hook.id,'PATCH',{enabled:false})).toMatchObject({enabled:false})
    await json(await request(url,'POST',payload,''),404)
    await json(await request('/api/hooks/'+tag(),'POST',payload,''),404)
  } finally {await remove(path+'/'+hook.id)}
})
let worker:ChildProcess|undefined
afterAll(()=>{if(worker?.pid && worker.exitCode===null){try{process.kill(-worker.pid,'SIGTERM')}catch{worker.kill()}}})
it('signs create/update/delete and retries the same failed delivery',async()=>{
  const path=await object()
  const received:{event:string,delivery:string,ts:string,signature:string,body:string}[]=[]
  const server=createServer(async(req,res)=>{
    const chunks=[]
    for await(const chunk of req)chunks.push(Buffer.from(chunk))
    const header=(key:string)=>String(req.headers['x-crm-'+key]??'')
    const event=header('event')
    received.push({event,delivery:header('delivery'),ts:header('timestamp'),signature:header('signature'),body:Buffer.concat(chunks).toString()})
    res.writeHead(event==='record.created' && received.filter(x=>x.event===event).length<=2?500:200).end()
  })
  await new Promise<void>((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve)})
  const address=server.address()
  if(!address || typeof address==='string')throw Error('receiver port unavailable')
  let hookId=''
  try{
    const events=['record.created','record.updated','record.deleted']
    const hook=await data('/webhooks/outbound','POST',{name:tag(),events,objectKeys:[path.split('/').pop()],url:'http://127.0.0.1:'+address.port},201)
    hookId=hook.id
    const hookPath='/webhooks/outbound/'+hookId
    expect(await data('/webhooks/outbound')).toContainEqual(expect.objectContaining({id:hookId}))
    expect(await data(hookPath,'PATCH',{name:'QA retry',events,objectKeys:hook.objectKeys})).toMatchObject({id:hookId,name:'QA retry',events,objectKeys:hook.objectKeys})
    worker=spawn('pnpm',['worker'],{detached:true,stdio:['ignore','pipe','pipe'],env:{...process.env,CRM_ALLOW_PRIVATE_WEBHOOKS:'1'}})
    let workerLog=''
    for(const stream of [worker.stdout,worker.stderr]) stream?.on('data',chunk=>{workerLog=(workerLog+chunk).slice(-2000)})
    const record=await data(path+'/records','POST',{data:{name:'before'}},201)
    await data(path+'/records/'+record.id,'PATCH',{data:{name:'after'}})
    await remove(path+'/records/'+record.id)
    let deliveries
    const end=Date.now()+90000
    do {
      if(worker.exitCode!==null) throw Error('Worker exited '+worker.exitCode+' '+workerLog)
      deliveries=await data(hookPath+'/deliveries')
      if(deliveries.length===3 && deliveries.every((d:{status:string})=>d.status==='delivered'))break
      await delay(1000)
    }while(Date.now()<end)
    expect(deliveries).toHaveLength(3)
    for(const event of events){
      const delivery=deliveries.find((d:{event:string})=>d.event===event)
      const copies=received.filter(e=>e.event===event)
      expect(delivery).toMatchObject({event,status:'delivered',attempts:event==='record.created'?3:1,responseStatus:200})
      expect(copies).toHaveLength(delivery.attempts)
      for(const copy of copies){
        expect(copy.delivery).toBe(delivery.id)
        expect(copy.ts).toMatch(/^\d+$/)
        expect(copy.signature).toBe(createHmac('sha256',hook.secret).update(copy.ts+'.'+copy.body).digest('hex'))
        const payload=JSON.parse(copy.body)
        expect(payload.type).toBe(event)
        expect(payload.data.recordId??payload.data.record.id).toBe(record.id)
      }
    }
  }finally{
    try{if(hookId)await remove('/webhooks/outbound/'+hookId)}finally{server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()))}
  }
})
it('fresh key exhausts its burst and supplies retry delay',async()=>{
  const key=await data('/api-keys','POST',{name:tag()},201)
  try{
    let limited=0,ok=0
    for(let batch=0;batch<15;batch++){
      await Promise.all(Array.from({length:50},async()=>{
        const res=await request('/search?q=a','GET',undefined,'',{authorization:'Bearer '+key.key})
        if(res.status===429){
          expect((await json(res,429)).error.code).toBe('rate_limited')
          expect(Number(res.headers.get('retry-after'))).toBeGreaterThan(0)
          limited++
        }else{expect((await json(res)).data).toEqual([]);ok++}
      }))
    }
    expect(ok).toBeGreaterThanOrEqual(600)
    expect(limited).toBeGreaterThan(0)
  }finally{await remove('/api-keys/'+key.id)}
})
it('limits inbound requests per token before parsing their bodies',async()=>{
  const hook=await data('/webhooks/inbound','POST',{name:tag(),objectKey:'lead'},201)
  const path=new URL(hook.url).pathname
  try{
    let rejected=0
    for(let group=0;group<27;group++){
      await Promise.all(Array.from({length:50},async()=>{
        const res=await request(path,'POST','{','',{'content-type':'application/json'})
        if(res.status===429){
          expect((await json(res,429)).error.code).toBe('rate_limited')
          expect(Number(res.headers.get('retry-after'))).toBeGreaterThan(0)
          rejected++
        }else expect((await json(res,400)).error.code).toBe('bad_request')
      }))
    }
    expect(rejected).toBeGreaterThan(0)
  }finally{await remove('/webhooks/inbound/'+hook.id)}
})

it('renaming a disabled subscription preserves scope and enabled state',async()=>{
  const fixture={enabled:false,events:['record.created'],objectKeys:['lead']}
  const hook=await data('/webhooks/outbound','POST',{...fixture,name:tag(),url:'http://127.0.0.1:3200'},201)
  try{
    const changed=await data('/webhooks/outbound/'+hook.id,'PATCH',{name:'Renamed'})
    expect(changed).toMatchObject({...fixture,name:'Renamed'})
  }finally{await remove('/webhooks/outbound/'+hook.id)}
})
it('editing inbound hook name preserves its field mapping and defaults',async()=>{
  const fixture={mapping:{name:'title'},defaults:{city:'Pune'},enabled:false}
  const hook=await data('/webhooks/inbound','POST',{name:tag(),objectKey:'lead',...fixture},201)
  try{
    const renamed=await data('/webhooks/inbound/'+hook.id,'PATCH',{name:'New name'})
    // Compare configuration only. The full response includes the secret token URL.
    expect({enabled:renamed.enabled,mapping:renamed.mapping,defaults:renamed.defaults}).toEqual(fixture)
  }finally{await remove('/webhooks/inbound/'+hook.id)}
})
