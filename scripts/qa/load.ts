import {randomUUID} from 'node:crypto'
import {writeFileSync} from 'node:fs'
import {base,login} from '../../tests/e2e/setup'

// The installed autocannon package ships without TypeScript declarations.
const autocannon = require('autocannon')
async function main(){
  const {cookie}=await login('admin')
  const path='/api/v1/objects/lead/records'
  const run=randomUUID()
  let seq=0
  const headers={cookie,'content-type':'application/json'}
  const scenarios=[
    {name:'list',requests:[{method:'GET',path:path+'?pageSize=50',headers}]},
    {name:'search',requests:[{method:'GET',path:'/api/v1/search?q=an',headers}]},
    {name:'create',requests:[{method:'POST',path,headers,setupRequest(req:{body:string}){
      req.body=JSON.stringify({data:{name:'QA load '+run,email:run+'-'+(++seq)+'@qa.dev'}})
      return req
    }}]},
  ]
  const results=[]
  for(const scenario of scenarios){
    const samples:number[]=[]
    const counts:Record<number,number>={}
    type Summary={requests:{average:number,total:number},errors:number,timeouts:number,duration:number}
    const result=await new Promise<Summary>((resolve,reject)=>{
      const test=autocannon({url:base,connections:50,duration:20,requests:scenario.requests},(err:Error|null,out:Summary)=>err?reject(err):resolve(out))
      test.on('response',(_:unknown,status:number,_bytes:number,ms:number)=>{
        samples.push(ms)
        counts[status]=(counts[status]??0)+1
      })
    })
    samples.sort((a,b)=>a-b)
    const percentile=(p:number)=>samples[Math.ceil(samples.length*p)-1]??null
    const row={name:scenario.name,connections:50,durationSeconds:result.duration,requests:result.requests.total,
      requestsPerSecond:result.requests.average,p50Ms:percentile(.5),p95Ms:percentile(.95),p99Ms:percentile(.99),maxMs:percentile(1),
      statuses:counts,non2xx:Object.entries(counts).reduce((sum,[s,n])=>sum+(Number(s)<200||Number(s)>=300?n:0),0),errors:result.errors,timeouts:result.timeouts}
    results.push(row)
    console.log(JSON.stringify(row))
    writeFileSync('docs/qa/load-results.json',JSON.stringify({run,results},null,2)+'\n')
  }
}
main().catch(error=>{console.error(error);process.exitCode=1})
