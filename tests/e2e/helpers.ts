import { expect, inject } from 'vitest'
import { randomUUID } from 'node:crypto'
import { base } from './setup'
export { base }
export const tag = () => 'qa_' + Date.now().toString(36) + '_' + randomUUID().slice(0,8)
export const session = (role='admin') => inject('sessions')[role]
export const lead = '/objects/lead/records'
export async function request(path: string, method='GET', body?: unknown, role='admin', extra: Record<string,string>={}) {
  const headers: Record<string,string> = role ? {cookie:session(role).cookie} : {}
  let payload: BodyInit | undefined
  if (body instanceof FormData || body instanceof URLSearchParams || typeof body === 'string') payload = body
  else if (body !== undefined) {headers['content-type']='application/json'; payload=JSON.stringify(body)}
  return fetch(base + (path.startsWith('/api/') ? path : '/api/v1'+path), {
    method, body:payload, headers:{...headers,...extra}, redirect:'manual',
  })
}
export async function json(response: Response, status=200) {
  const reason=response.status!==status && response.status>=400 ? (await response.clone().text()).slice(0,500) : undefined
  expect(response.status,reason).toBe(status)
  expect(response.headers.get('content-type')).toContain('application/json')
  const out = await response.json()
  if (status >= 400) expect(out.error).toMatchObject({code:expect.stringMatching(/\S/),message:expect.stringMatching(/\S/)})
  return out
}
export async function data(path:string, method='GET', body?:unknown, status=200, role='admin') {
  return (await json(await request(path,method,body,role),status)).data
}
export async function remove(path:string) {
  const res=await request(path,'DELETE')
  expect(res.status).toBe(204)
  expect(await res.text()).toBe('')
}
export async function object(fields: unknown[]=[], label='QA') {
  const key=tag()
  expect(await data('/objects','POST',{key,label,pluralLabel:'QA objects',fields},201)).toMatchObject({key,label})
  return '/objects/'+key
}
export const params = (values: Record<string,string>) => '?' + new URLSearchParams(values)
