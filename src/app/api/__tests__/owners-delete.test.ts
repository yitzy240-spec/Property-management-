import { describe, it, expect, vi, beforeEach } from 'vitest'
import { POST } from '../owners/delete/route'

type Row = Record<string, unknown>
let tables: Record<string, Row[]>
let authDeleteCalls: string[] = []
let authDeleteError: { message: string } | null = null

function query(table: string) {
  const filters: Array<(r: Row) => boolean> = []
  let op: 'select' | 'delete' = 'select'
  const rows = () => (tables[table] ?? []).filter(r => filters.every(f => f(r)))
  
  const q: Record<string, unknown> = {
    select: (cols?: string, opts?: { count?: string; head?: boolean }) => q,
    eq: (col: string, val: unknown) => { 
      filters.push(r => r[col] === val)
      return q 
    },
    delete: () => { 
      op = 'delete'
      return q 
    },
    then: (resolve: (x: unknown) => void) => {
      if (op === 'delete') {
        tables[table] = (tables[table] ?? []).filter(r => !filters.every(f => f(r)))
        return resolve({ error: null })
      }
      return resolve({ data: rows(), error: null })
    },
  }
  
  return q
}

const mockServiceClient = {
  from: (t: string) => query(t),
  auth: {
    admin: {
      deleteUser: async (userId: string) => {
        authDeleteCalls.push(userId)
        if (authDeleteError) return { error: authDeleteError }
        return { error: null }
      }
    }
  }
}

vi.mock('@/lib/supabase/server', () => ({
  createServiceClient: () => mockServiceClient
}))

vi.mock('@/lib/auth', () => ({
  requireAdmin: vi.fn().mockResolvedValue(undefined),
  AuthError: class AuthError extends Error {
    status: number
    constructor(message: string, status: number) {
      super(message)
      this.status = status
    }
  }
}))

beforeEach(() => {
  authDeleteCalls = []
  authDeleteError = null
  tables = {
    owners: [
      { id: 'o1', full_name: 'John Doe', email: 'john@example.com', auth_user_id: 'auth1' },
      { id: 'o2', full_name: 'Jane Smith', email: 'jane@example.com', auth_user_id: 'auth2' },
      { id: 'o3', full_name: 'No Auth', email: 'noauth@example.com', auth_user_id: null },
    ],
    properties: [
      { id: 'p1', owner_id: 'o1', name: 'Property 1', address: 'Address 1' },
      { id: 'p2', owner_id: 'o1', name: 'Property 2', address: 'Address 2' },
      { id: 'p3', owner_id: 'o2', name: 'Property 3', address: 'Address 3' },
    ],
  }
})

describe('DELETE /api/owners/delete', () => {
  it('refuses to delete owner with properties (409)', async () => {
    const request = new Request('http://localhost/api/owners/delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ownerId: 'o1', authUserId: 'auth1' }),
    })

    const response = await POST(request)
    const data = await response.json()

    expect(response.status).toBe(409)
    expect(data.error).toContain('Owner still has 2 properties')
    expect(data.error).toContain('Reassign or delete them first')
    expect(tables.owners).toHaveLength(3)
    expect(authDeleteCalls).toHaveLength(0)
  })

  it('deletes owner with no properties', async () => {
    tables.properties = tables.properties!.filter(p => p.owner_id !== 'o2')

    const request = new Request('http://localhost/api/owners/delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ownerId: 'o2', authUserId: 'auth2' }),
    })

    const response = await POST(request)
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.success).toBe(true)
    expect(tables.owners).toHaveLength(2)
    expect(tables.owners!.find(o => o.id === 'o2')).toBeUndefined()
    expect(authDeleteCalls).toEqual(['auth2'])
  })

  it('deletes owner without auth user', async () => {
    tables.properties = []

    const request = new Request('http://localhost/api/owners/delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ownerId: 'o3', authUserId: null }),
    })

    const response = await POST(request)
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.success).toBe(true)
    expect(tables.owners).toHaveLength(2)
    expect(tables.owners!.find(o => o.id === 'o3')).toBeUndefined()
    expect(authDeleteCalls).toHaveLength(0)
  })


  it('handles auth user deletion errors', async () => {
    tables.properties = []
    authDeleteError = { message: 'Auth service unavailable' }

    const request = new Request('http://localhost/api/owners/delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ownerId: 'o2', authUserId: 'auth2' }),
    })

    const response = await POST(request)
    const data = await response.json()

    expect(response.status).toBe(500)
    expect(data.error).toContain('Owner deleted but auth user deletion failed')
    expect(data.error).toContain('Auth service unavailable')
    expect(tables.owners!.find(o => o.id === 'o2')).toBeUndefined()
    expect(authDeleteCalls).toEqual(['auth2'])
  })

  it('requires ownerId parameter', async () => {
    const request = new Request('http://localhost/api/owners/delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ authUserId: 'auth1' }),
    })

    const response = await POST(request)
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.error).toBe('ownerId required')
  })
})
