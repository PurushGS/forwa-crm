import type { TestProject } from 'vitest/node'
import assert from 'node:assert/strict'

export const base = 'http://localhost:3200'
export async function login(role: string) {
  const email = role + '@forwa.dev'
  const response = await fetch(base + '/api/auth/login', {
    method: 'POST', headers: {'Content-Type':'application/json'},
    body: JSON.stringify({email,password:'password123'}),
  })
  assert.equal(response.status, 200, 'login ' + role)
  const user = (await response.json()).data.user
  assert.equal(user.email,email)
  assert.equal(user.role,role.startsWith('agent') ? 'agent' : role)
  const cookie = response.headers.get('set-cookie')?.split(';')[0]
  assert.ok(cookie?.startsWith('crm_session='))
  return {cookie: cookie!, id: String(user.id)}
}

type Sessions = Record<string,Awaited<ReturnType<typeof login>>>
declare module 'vitest' { interface ProvidedContext { sessions: Sessions } }
export default async function setup(project: TestProject) {
  const sessions: Sessions = {}
  for (const role of ['admin','agent1','agent2','marketing','manager']) sessions[role] = await login(role)
  project.provide('sessions',sessions)
}
