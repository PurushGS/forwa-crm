import { expect,it } from 'vitest'
import { randomInt, randomUUID } from 'node:crypto'
import { object,data,request,json,params,session,tag,lead,remove } from './helpers'
it('session profiles, bad logins and logout cookie expiration',async()=>{
  for(const role of ['admin','manager','agent1','agent2','marketing']){
    expect(await data('/me','GET',undefined,200,role)).toMatchObject({user:{id:session(role).id,email:role+'@forwa.dev'},workspace:{name:expect.any(String)},permissions:expect.any(Array)})
  }
  await json(await request('/api/auth/login','POST',{email:'admin@forwa.dev',password:'incorrect'},''),401)
  await json(await request('/api/auth/login','POST',{},''),422)
  for(const headers of [{},{cookie:'crm_session=invalid'},{authorization:'Bearer invalid'}] as Record<string,string>[])
    await json(await request('/objects','GET',undefined,'',headers),401)
  const res=await request('/api/auth/logout','POST')
  expect((await json(res)).data).toEqual({ok:true})
  expect(res.headers.get('set-cookie')).toMatch(/crm_session=;.*(?:1970|max-age=0)/i)
  await json(await request('/me','GET',undefined,''),401)
})
it.each(['agent1','agent2','marketing','manager'])('%s cannot administer CRM',async role=>{
  const name=tag()
  const cases:[string,unknown][]=[
    ['/objects',{key:name,label:name,pluralLabel:name}],['/objects/lead/fields',{key:name,label:name,type:'text'}],
    ['/users',{name,email:name+'@qa.dev',password:'password123',role:'agent'}],['/api-keys',{name}],
    ['/webhooks/inbound',{name,objectKey:'lead'}],['/webhooks/outbound',{name,url:'http://127.0.0.1:3200'}],
  ]
  for(const path of ['/api-keys','/webhooks/inbound','/webhooks/outbound']) await json(await request(path,'GET',undefined,role),403)
  for(const [path,body] of cases) await json(await request(path,'POST',body,role),403)
})
it('owner visibility, mutations, activities, search, filters and transfer permissions',async()=>{
  const name=tag()
  const records=[]
  for(const role of ['agent1','agent2']) records.push(await data(lead,'POST',{data:{name:name+role}},201,role))
  for(const [i,role] of ['agent1','agent2'].entries()){
    const own=records[i], other=records[1-i]
    expect(own.ownerId).toBe(session(role).id)
    expect(await data(lead+'?q='+name,'GET',undefined,200,role)).toEqual([expect.objectContaining({id:own.id})])
    expect(await data('/search?q='+name,'GET',undefined,200,role)).toEqual([expect.objectContaining({id:own.id})])
    expect(await data(lead+params({q:name,filters:JSON.stringify([{field:'ownerId',op:'eq',value:other.ownerId}])}),'GET',undefined,200,role)).toEqual([])
    expect(await data(lead+'/'+own.id,'PATCH',{data:{city:'Pune'}},200,role)).toMatchObject({data:{city:'Pune'}})
    for(const [method,suffix,body] of [['GET','',undefined],['PATCH','',{data:{city:'X'}}],['DELETE','',undefined],['GET','/activities',undefined],['POST','/activities',{type:'note',body:'QA'}]] as const){
      const res=await request(lead+'/'+other.id+suffix,method,body,role)
      expect([403,404]).toContain(res.status)
      await json(res,res.status)
    }
    await json(await request(lead+'/'+own.id,'PATCH',{ownerId:other.ownerId},role),403)
    await json(await request('/objects/lead/export','GET',undefined,role),403)
    await json(await request('/objects/lead/import','POST','id,name\n'+other.id+',change',role,{'content-type':'text/csv'}),403)
    expect(await data(lead+'/'+other.id)).toMatchObject({ownerId:other.ownerId,data:{name:other.data.name}})
  }
  await json(await request(lead+'/'+records[0].id,'DELETE',undefined,'marketing'),403)
})
it.each(['agent','marketing'])('%s key permissions and revocation',async role=>{
  const key=await data('/api-keys','POST',{name:tag(),role},201)
  const headers={authorization:'Bearer '+key.key}
  try {
    const row=await data(lead,'POST',{data:{name:tag()}},201)
    const res=await request(lead+'/'+row.id,'GET',undefined,'',headers)
    if(role==='agent') await json(res,404)
    else expect((await json(res)).data.id).toBe(row.id)
    await json(await request(lead+'/'+row.id,'DELETE',undefined,'',headers),403)
    await json(await request('/api-keys','GET',undefined,'',headers),403)
    const listed=(await data('/api-keys')).find((k:{id:string})=>k.id===key.id)
    expect(listed).toMatchObject({role,name:key.name})
    expect(listed).not.toHaveProperty('key')
  } finally {await remove('/api-keys/'+key.id)}
  await json(await request('/objects','GET',undefined,'',headers),401)
})
it('field lifecycle, each field type, duplicate and invalid keys',async()=>{
  const path=await object()
  const types='text textarea email phone url number currency boolean date datetime select multiselect stage user relation'.split(' ')
  for(const type of types) expect(await data(path+'/fields','POST',{key:type,label:type,type},201)).toMatchObject({key:type,type})
  expect(await data(path+'/fields/text','PATCH',{label:'Changed'})).toMatchObject({label:'Changed'})
  await json(await request(path+'/fields','POST',{key:'text',label:'D',type:'text'}),409)
  await json(await request(path+'/fields','POST',{key:'Invalid key',label:'D',type:'text'}),422)
  await json(await request('/objects','POST',{key:path.split('/').pop(),label:'D',pluralLabel:'Ds'}),409)
  await json(await request('/objects','POST',{key:'Invalid key',label:'D',pluralLabel:'Ds'}),422)
  await json(await request('/objects/lead/fields/name','DELETE'),400)
  await remove(path+'/fields/text')
  expect((await data('/objects')).find((o:{key:string})=>path.endsWith('/'+o.key)).fields.map((f:{key:string})=>f.key)).not.toContain('text')
})
it('record merge, clear, activities, audit and deletion',async()=>{
  const r=await data(lead,'POST',{data:{name:tag(),city:'A',stage:'New'}},201)
  const path=lead+'/'+r.id
  expect(await data(path)).toEqual(r)
  const next=await data(path,'PATCH',{data:{city:null,stage:'Won'},ownerId:session('agent1').id})
  expect(next.data.name).toBe(r.data.name)
  expect(next.data.city??null).toBeNull()
  for(const type of ['note','call','meeting','email','whatsapp'])
    expect(await data(path+'/activities','POST',{type,body:type+' body'},201)).toMatchObject({type,body:type+' body'})
  await json(await request(path+'/activities','POST',{type:'other',body:'invalid'}),422)
  const log=await data(path+'/activities')
  const dates=log.map((a:{createdAt:string})=>Date.parse(a.createdAt))
  expect(dates).toEqual([...dates].sort((a,b)=>b-a))
  expect(log).toEqual(expect.arrayContaining([
    expect.objectContaining({type:'created'}),expect.objectContaining({type:'updated',payload:{changes:{city:{from:'A',to:null}}}}),
    expect.objectContaining({type:'owner_changed',payload:{from:r.ownerId,to:next.ownerId}}),
    expect.objectContaining({type:'stage_changed',payload:{field:'stage',from:r.data.stage,to:next.data.stage}}),
  ]))
  await remove(path)
  await json(await request(path),404)
})
it.each(['number','currency','date','email','select','stage','required'])('rejects invalid %s',async type=>{
  const path=await object(type==='required'?[]:[{key:'value',label:'Value',type}])
  await json(await request(path+'/records','POST',{data:type==='required'?{}:{name:'QA',value:'invalid'}}),422)
})
it('deduplicates five phone formats, trims email, rejects split identity',async()=>{
  const phone=String(randomInt(9000000000,10000000000))
  const prefix=phone.slice(0,5),suffix=phone.slice(5)
  const name=tag(), email=name+'@qa.dev'
  let id=''
  for(const raw of [phone,'+91 '+prefix+' '+suffix,'91'+phone,'+91-'+prefix+'-'+suffix]){
    const out=await json(await request(lead,'PUT',{data:{name,phone:raw}}),id?200:201)
    expect(out.meta.created).toBe(!id)
    id ||= out.data.id
    expect(out.data).toMatchObject({id,data:{phone:'+91'+phone}})
  }
  expect((await json(await request(lead+'?q='+phone))).meta.total).toBe(1)
  const other=await data(lead,'PUT',{data:{name,email}},201)
  expect(await data(lead,'PUT',{data:{name,email:' '+email.toUpperCase()+' '}})).toMatchObject({id:other.id,data:{email}})
  await json(await request(lead,'PUT',{data:{name,email,phone}}),409)
  expect(await data(lead,'PUT',{data:{name,phone:'091-'+phone}})).toMatchObject({id,data:{phone:'+91'+phone}})
})
it('bulk includes exact boundary, duplicate and indexed errors',async()=>{
  const path=await object([{key:'email',type:'email',label:'Email',isUnique:true}])
  const records=Array.from({length:1000},(_,i)=>({data:{name:'Row '+i,email:i+'@qa.dev'}}))
  const bulk=path+'/records/bulk'
  expect(await data(bulk,'POST',{mode:'create',records})).toMatchObject({created:1000,updated:0,failed:0,errors:[]})
  await json(await request(bulk,'POST',{records:[...records,records[0]]}),422)
  const duplicate={data:{name:'first',email:'new@qa.dev'}}
  expect(await data(bulk,'POST',{mode:'create',records:[duplicate,duplicate,{data:{}}]})).toMatchObject({created:1,failed:2,errors:[{index:1},{index:2}]})
  expect(await data(bulk,'POST',{mode:'upsert',records:[duplicate,{data:{...duplicate.data,name:'last'}}]})).toMatchObject({updated:1,failed:0})
  expect(await data(path+'/records?q=new%40qa.dev')).toEqual([expect.objectContaining({data:{...duplicate.data,name:'last'}})])
})
it.each(['POST','PUT','PATCH'])('%s idempotency replays exact status, result and headers',async method=>{
  const name=tag(),headers={'idempotency-key':tag()}
  const path=method==='PATCH'?lead+'/'+(await data(lead,'POST',{data:{name}},201)).id:lead
  const body={data:{name,...(method==='PUT'?{email:name+'@qa.dev'}:{})}}
  const status=method==='PATCH'?200:201
  const first=await json(await request(path,method,body,'admin',headers),status)
  const replay=await request(path,method,body,'admin',headers)
  expect(await json(replay,status)).toEqual(first)
  expect(replay.headers.get('idempotent-replayed')).toBe('true')
  expect((await json(await request(lead+'?q='+name))).meta.total).toBe(1)
  await json(await request(path,method,{data:{name:'different'}},'admin',headers),422)
  if(method==='POST') expect((await json(await request(path,method,body,'admin',{'idempotency-key':tag()}),201)).data.id).not.toBe(first.data.id)
})
it('tasks, users and saved views',async()=>{
  const name=tag()
  const user=await data('/users','POST',{name,email:name+'@qa.dev',role:'agent',password:randomUUID()},201)
  expect(await data('/users')).toContainEqual(expect.objectContaining({id:user.id,name,role:'agent'}))
  const record=await data(lead,'POST',{data:{name}},201)
  const task=await data('/tasks','POST',{title:name,recordId:record.id,assigneeId:session().id},201)
  expect(await data('/tasks?assignee=me&status=open&recordId='+record.id)).toContainEqual(expect.objectContaining({id:task.id,title:name}))
  expect(await data('/tasks/'+task.id,'PATCH',{status:'done'})).toMatchObject({id:task.id,status:'done'})
  const view=await data('/objects/lead/views','POST',{name,filters:[{field:'name',op:'eq',value:name}]},201)
  expect(await data('/objects/lead/views')).toContainEqual(view)
  expect(await data(lead+'?viewId='+view.id)).toEqual([record])
  expect(await data('/views/'+view.id,'PATCH',{name:name+'2'})).toMatchObject({name:name+'2'})
  await remove('/views/'+view.id)
})
it('405 carries the standard JSON error envelope',async()=>{
  await json(await request('/objects','PUT',{}),405)
})
it('renaming a field preserves validation, uniqueness and choices',async()=>{
  const config={options:[{value:'blue',label:'Blue'}]}
  const field={key:'choice',type:'select',label:'Choice',config,isUnique:true,required:true,showInTable:false}
  const path=await object([field])
  const renamed=await data(path+'/fields/choice','PATCH',{label:'Colour'})
  expect(renamed).toMatchObject({...field,label:'Colour'})
})
it('renaming a private saved view preserves its filter and visibility',async()=>{
  const path='/objects/lead/views',filters=[{field:'name',op:'eq',value:tag()}]
  const view=await data(path,'POST',{name:tag(),filters,shared:false},201)
  try{
    const renamed=await data('/views/'+view.id,'PATCH',{name:'Renamed view'})
    expect(renamed).toMatchObject({id:view.id,filters,shared:false})
  }finally{await remove('/views/'+view.id)}
})
