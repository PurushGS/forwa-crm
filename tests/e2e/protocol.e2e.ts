import {expect,it} from 'vitest'
import {readdirSync,readFileSync,writeFileSync} from 'node:fs'
import {request,json,data,lead,remove,tag,object,session,base} from './helpers'

it('MCP initialization, inventory, all fourteen tools, domain errors and authentication',async()=>{
  const key=await data('/api-keys','POST',{name:tag()},201)
  let seq=0
  const rpc=(method:string,params:unknown,token:string)=>request('/api/mcp','POST',{jsonrpc:'2.0',id:++seq,method,params},'',{
    accept:'application/json, text/event-stream',...(token?{authorization:'Bearer '+token}:{})})
  const init={protocolVersion:'2025-03-26',capabilities:{},clientInfo:{name:'qa',version:'1'}}
  try{
    for(const token of ['','crm_invalid']) await json(await rpc('initialize',init,token),401)
    const result=async(method:string,params:unknown)=>{
      const out=await json(await rpc(method,params,key.key))
      expect(out).toMatchObject({id:seq,jsonrpc:'2.0',result:expect.any(Object)})
      return out.result
    }
    expect(await result('initialize',init)).toMatchObject({serverInfo:{name:'forwa-crm'},capabilities:{tools:expect.any(Object)}})
    const names=(await result('tools/list',{})).tools.map((t:{name:string})=>t.name)
    expect(names.sort()).toEqual('list_objects describe_object search_records list_records get_record create_record update_record upsert_record delete_record bulk_upsert add_note list_activities create_task list_tasks'.split(' ').sort())
    const call=async(name:string,args:Record<string,unknown>={})=>{
      const out=await result('tools/call',{name,arguments:args})
      expect(out.isError,name).not.toBe(true)
      expect(out.content[0].type).toBe('text')
      return JSON.parse(out.content[0].text)
    }
    expect(await call('list_objects')).toContainEqual(expect.objectContaining({key:'lead'}))
    const obj={object:'lead'}
    expect(await call('describe_object',obj)).toMatchObject({key:'lead',fields:expect.arrayContaining([expect.objectContaining({key:'email',isUnique:true})])})
    const name=tag(),email=name+'@qa.dev'
    const r=await call('create_record',{...obj,data:{name,email}})
    expect(r).toMatchObject({ownerId:null,data:{name,email}})
    const ref={...obj,id:r.id}
    expect(await call('search_records',{query:email})).toContainEqual(expect.objectContaining({id:r.id,title:name}))
    expect((await call('list_records',{...obj,q:email})).records).toEqual([r])
    expect(await call('get_record',ref)).toEqual(r)
    expect(await call('update_record',{...ref,data:{city:'Pune'}})).toMatchObject({id:r.id,data:{name,city:'Pune'}})
    expect(await call('upsert_record',{...obj,data:{name,email,city:'Mumbai'}})).toMatchObject({created:false,record:{id:r.id,data:{city:'Mumbai'}}})
    expect(await call('bulk_upsert',{...obj,records:[{data:{name,email}}]})).toMatchObject({created:0,updated:1,failed:0})
    const note=await call('add_note',{...ref,body:name})
    expect(note).toMatchObject({body:name,type:'note'})
    expect(await call('list_activities',ref)).toContainEqual(note)
    const task=await call('create_task',{title:name,recordId:r.id})
    expect(task).toMatchObject({title:name,recordId:r.id})
    expect(await call('list_tasks',{recordId:r.id})).toContainEqual(expect.objectContaining({id:task.id,title:name,record:{id:r.id,title:name,objectKey:'lead'}}))
    expect(await call('delete_record',ref)).toEqual({ok:true})
    expect(await result('tools/call',{name:'get_record',arguments:ref})).toMatchObject({isError:true,content:[{type:'text',text:expect.stringMatching(/not_found/)}]})
  }finally{await remove('/api-keys/'+key.id)}
})
it('valid OpenAPI metadata and resolvable references',async()=>{
  const doc=await json(await request('/openapi.json'))
  expect(doc).toMatchObject({openapi:expect.stringMatching(/^3\./),info:{title:expect.any(String),version:expect.any(String)},components:{schemas:expect.any(Object)},paths:expect.any(Object)})
  function walk(value:unknown){
    if(!value || typeof value!=='object')return
    for(const [k,v] of Object.entries(value)){
      if(k==='$ref'){
        expect(v).toMatch(/^#\//)
        const target=v.slice(2).split('/').reduce((node:Record<string,unknown>|undefined,s:string)=>node?.[s.replace(/~1/g,'/').replace(/~0/g,'~')],doc)
        expect(target,v).toBeDefined()
      }else walk(v)
    }
  }
  walk(doc)
})
it('OpenAPI covers v1 routes and methods for each live object',async()=>{
  const doc=await json(await request('/openapi.json'))
  const keys=(await data('/objects')).map((o:{key:string})=>o.key)
  const root='src/app/api/v1',expected=new Set<string>()
  for(const f of readdirSync(root,{recursive:true,encoding:'utf8'}).filter(p=>p.endsWith('/route.ts'))){
    const path='/api/v1/'+f.replace(/\/route\.ts$/,'').replace(/\[([^\]]+)\]/g,'{$1}')
    const src=readFileSync(root+'/'+f,'utf8')
    for(const m of src.matchAll(/export const (GET|POST|PATCH|PUT|DELETE)\b/g)){
      for(const key of path.includes('{object}')?keys:[''])
        expected.add(m[1]+' '+path.replace('{object}',key))
    }
  }
  const documented=new Set<string>()
  for(const [path,item] of Object.entries(doc.paths)) if(path.startsWith('/api/v1/'))
    for(const method of Object.keys(item as object).filter(m=>['get','post','put','patch','delete','options','head','trace'].includes(m)))documented.add(method.toUpperCase()+' '+path)
  const missing=[...expected].filter(x=>!documented.has(x))
  const extra=[...documented].filter(x=>!expected.has(x))
  const group=(items:string[])=>[...new Set(items.map(s=>s.replace(/(\/objects\/)([^/]+)(?=\/)/,(_,prefix,key)=>prefix+(keys.includes(key)?'{object}':key))))].sort()
  const result={missing:group(missing),extra:group(extra),outsideV1:Object.keys(doc.paths).filter(p=>!p.startsWith('/api/v1/'))}
  writeFileSync('docs/qa/openapi-coverage.json',JSON.stringify(result,null,2))
  expect({missing:result.missing,extra:result.extra}).toEqual({missing:[],extra:[]})
})
it('literal markup survives JSON and is escaped in record HTML',async()=>{
  const label='<qa-label title="quoted">', name='<qa-marker>QA & company</qa-marker>'
  const path=await object([],label)
  expect(await data(path+'/fields','POST',{key:'sample',label,type:'text'},201)).toMatchObject({label})
  const r=await data(lead,'POST',{data:{name}},201)
  expect(await data(lead+'/'+r.id)).toMatchObject({data:{name}})
  expect(await data(lead+'/'+r.id+'/activities','POST',{type:'note',body:name},201)).toMatchObject({body:name})
  const res=await fetch(base+'/o/lead/'+r.id,{headers:{cookie:session().cookie},redirect:'manual'})
  expect(res.status).toBe(200)
  expect(res.headers.get('content-type')).toContain('text/html')
  const html=await res.text()
  expect(html).not.toContain('<qa-marker>')
  // A client-rendered shell may omit the value. HTTP can verify only the initial document.
  expect(html).toContain(r.id)
  if(html.includes('QA &amp; company')) expect(html).toContain('&lt;qa-marker&gt;QA &amp; company&lt;/qa-marker&gt;')
})
