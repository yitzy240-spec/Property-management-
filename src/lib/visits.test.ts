import { describe, test, expect, vi } from 'vitest'
import { isWithinVisitEditWindow, serializeVisitForViewer, getPropertyVisitStatuses } from './visits'

describe('isWithinVisitEditWindow', () => {
  test('returns true when exactly 23h59min have passed', () => {
    const now = new Date('2026-11-17T12:00:00Z')
    const createdAt = new Date('2026-11-16T12:01:00Z') // 23h59min ago
    expect(isWithinVisitEditWindow(createdAt, now)).toBe(true)
  })

  test('returns false when exactly 24h have passed', () => {
    const now = new Date('2026-11-17T12:00:00Z')
    const createdAt = new Date('2026-11-16T12:00:00Z') // exactly 24h ago
    expect(isWithinVisitEditWindow(createdAt, now)).toBe(false)
  })

  test('returns false when 24h01min have passed', () => {
    const now = new Date('2026-11-17T12:00:00Z')
    const createdAt = new Date('2026-11-16T11:59:00Z') // 24h01min ago
    expect(isWithinVisitEditWindow(createdAt, now)).toBe(false)
  })

  test('returns true when 1 hour has passed', () => {
    const now = new Date('2026-11-17T12:00:00Z')
    const createdAt = new Date('2026-11-17T11:00:00Z')
    expect(isWithinVisitEditWindow(createdAt, now)).toBe(true)
  })

  test('accepts Date objects', () => {
    const now = new Date('2026-11-17T12:00:00Z')
    const createdAt = new Date('2026-11-17T11:00:00Z')
    expect(isWithinVisitEditWindow(createdAt, now)).toBe(true)
  })

  test('accepts ISO string dates', () => {
    const now = new Date('2026-11-17T12:00:00Z')
    const createdAt = '2026-11-17T11:00:00Z'
    expect(isWithinVisitEditWindow(createdAt, now)).toBe(true)
  })
})

describe('serializeVisitForViewer', () => {
  const baseVisit = {
    id: 'visit-1',
    property_id: 'prop-1',
    visited_at: '2026-11-17',
    checklist: { electricity_working: true },
    note: 'All good',
    admin_note: 'Private admin note',
    created_by: 'user-1',
    created_at: '2026-11-17T10:00:00Z',
    properties: { name: 'Test Property' },
  }

  const publicMedia = {
    id: 'media-1',
    file_path: 'public.jpg',
    file_type: 'image' as const,
    is_private: false,
    signed_url: 'https://example.com/public.jpg',
  }

  const privateMedia = {
    id: 'media-2',
    file_path: 'private.jpg',
    file_type: 'image' as const,
    is_private: true,
    signed_url: 'https://example.com/private.jpg',
  }

  test('admin sees admin_note', () => {
    const result = serializeVisitForViewer(baseVisit, [], true)
    expect(result.admin_note).toBe('Private admin note')
  })

  test('non-admin does not see admin_note (null)', () => {
    const result = serializeVisitForViewer(baseVisit, [], false)
    expect(result.admin_note).toBeNull()
  })

  test('admin sees all media including private', () => {
    const result = serializeVisitForViewer(baseVisit, [publicMedia, privateMedia], true)
    expect(result.media).toHaveLength(2)
    expect(result.media).toContainEqual(publicMedia)
    expect(result.media).toContainEqual(privateMedia)
  })

  test('non-admin only sees public media (is_private filtered out)', () => {
    const result = serializeVisitForViewer(baseVisit, [publicMedia, privateMedia], false)
    expect(result.media).toHaveLength(1)
    expect(result.media[0]).toEqual(publicMedia)
  })

  test('non-admin sees empty array when all media is private', () => {
    const result = serializeVisitForViewer(baseVisit, [privateMedia], false)
    expect(result.media).toHaveLength(0)
  })

  test('preserves all other visit fields', () => {
    const result = serializeVisitForViewer(baseVisit, [], true)
    expect(result.id).toBe('visit-1')
    expect(result.property_id).toBe('prop-1')
    expect(result.note).toBe('All good')
    expect(result.checklist).toEqual({ electricity_working: true })
  })
})

function buildMockClient(tables: Record<string, unknown[]>) {
  const client = {
    from: vi.fn((table: string) => {
      let data = tables[table] ?? []
      const filters: Array<{ type: string; field: string; value: unknown }> = []
      const chain: Record<string, unknown> = {}
      
      const returnChain = () => chain
      
      chain.select = vi.fn().mockImplementation(returnChain)
      chain.eq = vi.fn((field: string, value: unknown) => {
        filters.push({ type: 'eq', field, value })
        return chain
      })
      chain.gte = vi.fn().mockImplementation(returnChain)
      chain.lte = vi.fn((field: string, value: unknown) => {
        filters.push({ type: 'lte', field, value })
        return chain
      })
      chain.gt = vi.fn((field: string, value: unknown) => {
        filters.push({ type: 'gt', field, value })
        return chain
      })
      chain.in = vi.fn().mockImplementation(returnChain)
      chain.order = vi.fn().mockImplementation(returnChain)
      chain.limit = vi.fn().mockImplementation(returnChain)
      
      chain.then = (resolve: (v: unknown) => void) => {
        // Apply filters
        let filteredData = data
        for (const filter of filters) {
          if (filter.type === 'eq') {
            filteredData = filteredData.filter((row: any) => row[filter.field] === filter.value)
          } else if (filter.type === 'lte') {
            filteredData = filteredData.filter((row: any) => row[filter.field] <= (filter.value as string | number))
          } else if (filter.type === 'gt') {
            filteredData = filteredData.filter((row: any) => row[filter.field] > (filter.value as string | number))
          }
        }
        resolve({ data: filteredData, error: null })
      }
      
      Object.defineProperty(chain, Symbol.toStringTag, { value: 'Promise' })
      return chain
    }),
  }
  return client
}

describe('getPropertyVisitStatuses - next visit due date calculation', () => {
  test('uses latest visit date when created_at is newer (restored property case)', async () => {
    // Property restored on 2020-12-02, but had a visit on 2020-11-25
    // Next visit should be 2020-11-25 + 14 = 2020-12-09, NOT 2020-12-02 + 14 = 2020-12-16
    const client = buildMockClient({
      properties: [{
        id: 'prop-1',
        name: 'HaLamed Hey 34 Apt 25',
        neighborhood: 'Old City',
        city: 'Jerusalem',
        owner_id: 'owner-1',
        created_at: '2020-12-02T10:00:00Z', // Property restored
        is_active: true,
        exclude_from_visits: false,
      }],
      visits: [{
        property_id: 'prop-1',
        visited_at: '2020-11-25', // Last visit before restoration
        admin_note: 'All good',
      }],
      bookings: [],
    })

    const statuses = await getPropertyVisitStatuses(client as never)
    
    expect(statuses).toHaveLength(1)
    expect(statuses[0].last_visit_date).toBe('2020-11-25')
    expect(statuses[0].next_visit_due).toBe('2020-12-09') // Nov 25 + 14 days
  })

  test('uses latest checkout date when created_at is newer and no visits exist', async () => {
    // Property restored on 2020-12-02, last checkout was 2020-10-06, no visits
    // Next visit should be 2020-10-06 + 14 = 2020-10-20, NOT 2020-12-02 + 14 = 2020-12-16
    const client = buildMockClient({
      properties: [{
        id: 'prop-2',
        name: 'Test Property',
        neighborhood: null,
        city: 'Jerusalem',
        owner_id: 'owner-1',
        created_at: '2020-12-02T10:00:00Z', // Property restored
        is_active: true,
        exclude_from_visits: false,
      }],
      visits: [],
      bookings: [{
        property_id: 'prop-2',
        check_in: '2020-10-01',
        check_out: '2020-10-06', // Past checkout
        platform: 'airbnb',
        is_cancelled: false,
      }],
    })

    const statuses = await getPropertyVisitStatuses(client as never)
    
    expect(statuses).toHaveLength(1)
    expect(statuses[0].last_visit_date).toBeNull()
    expect(statuses[0].next_visit_due).toBe('2020-10-20') // Oct 6 + 14 days
  })

  test('uses later of visit and checkout, ignoring created_at', async () => {
    // Visit on 2020-11-25, checkout on 2020-11-20, created_at on 2020-12-02
    // Should use 2020-11-25 (the later of visit/checkout)
    const client = buildMockClient({
      properties: [{
        id: 'prop-3',
        name: 'Test Property',
        neighborhood: null,
        city: 'Jerusalem',
        owner_id: 'owner-1',
        created_at: '2020-12-02T10:00:00Z',
        is_active: true,
        exclude_from_visits: false,
      }],
      visits: [{
        property_id: 'prop-3',
        visited_at: '2020-11-25',
        admin_note: null,
      }],
      bookings: [{
        property_id: 'prop-3',
        check_in: '2020-11-15',
        check_out: '2020-11-20', // Earlier than visit
        platform: 'booking_com',
        is_cancelled: false,
      }],
    })

    const statuses = await getPropertyVisitStatuses(client as never)
    
    expect(statuses).toHaveLength(1)
    expect(statuses[0].next_visit_due).toBe('2020-12-09') // Nov 25 + 14 days
  })

  test('falls back to created_at when no visits and no past checkouts exist', async () => {
    // Property created on 2020-11-20, no visits, no past bookings
    // Next visit should be 2020-11-20 + 14 = 2020-12-04
    const client = buildMockClient({
      properties: [{
        id: 'prop-4',
        name: 'New Property',
        neighborhood: null,
        city: 'Jerusalem',
        owner_id: 'owner-1',
        created_at: '2020-11-20T10:00:00Z',
        is_active: true,
        exclude_from_visits: false,
      }],
      visits: [],
      bookings: [],
    })

    const statuses = await getPropertyVisitStatuses(client as never)
    
    expect(statuses).toHaveLength(1)
    expect(statuses[0].last_visit_date).toBeNull()
    expect(statuses[0].next_visit_due).toBe('2020-12-04') // Nov 20 + 14 days
  })

  test('falls back to created_at when only future bookings exist', async () => {
    // Property created on 2020-11-20, no visits, only future bookings (relative to 2020)
    // Next visit should be 2020-11-20 + 14 = 2020-12-04
    const client = buildMockClient({
      properties: [{
        id: 'prop-5',
        name: 'Property with Future Booking',
        neighborhood: null,
        city: 'Jerusalem',
        owner_id: 'owner-1',
        created_at: '2020-11-20T10:00:00Z',
        is_active: true,
        exclude_from_visits: false,
      }],
      visits: [],
      bookings: [{
        property_id: 'prop-5',
        check_in: '2030-12-15',
        check_out: '2030-12-20', // Far future booking
        platform: 'airbnb',
        is_cancelled: false,
      }],
    })

    const statuses = await getPropertyVisitStatuses(client as never)
    
    expect(statuses).toHaveLength(1)
    expect(statuses[0].last_visit_date).toBeNull()
    expect(statuses[0].next_visit_due).toBe('2020-12-04') // Nov 20 + 14 days
  })

  test('uses checkout over visit when checkout is later', async () => {
    // Visit on 2020-11-10, checkout on 2020-11-25
    // Should use 2020-11-25 (the later date)
    const client = buildMockClient({
      properties: [{
        id: 'prop-6',
        name: 'Test Property',
        neighborhood: null,
        city: 'Jerusalem',
        owner_id: 'owner-1',
        created_at: '2020-11-01T10:00:00Z',
        is_active: true,
        exclude_from_visits: false,
      }],
      visits: [{
        property_id: 'prop-6',
        visited_at: '2020-11-10', // Earlier than checkout
        admin_note: null,
      }],
      bookings: [{
        property_id: 'prop-6',
        check_in: '2020-11-20',
        check_out: '2020-11-25', // Later than visit
        platform: 'direct',
        is_cancelled: false,
      }],
    })

    const statuses = await getPropertyVisitStatuses(client as never)
    
    expect(statuses).toHaveLength(1)
    expect(statuses[0].next_visit_due).toBe('2020-12-09') // Nov 25 + 14 days
  })

  test('ignores cancelled bookings', async () => {
    // Property created 2020-11-01, no visits, cancelled booking on 2020-11-25
    // Should fall back to created_at since cancelled bookings don't count
    const client = buildMockClient({
      properties: [{
        id: 'prop-7',
        name: 'Test Property',
        neighborhood: null,
        city: 'Jerusalem',
        owner_id: 'owner-1',
        created_at: '2020-11-01T10:00:00Z',
        is_active: true,
        exclude_from_visits: false,
      }],
      visits: [],
      bookings: [{
        property_id: 'prop-7',
        check_in: '2020-11-20',
        check_out: '2020-11-25',
        platform: 'airbnb',
        is_cancelled: true, // Cancelled booking
      }],
    })

    const statuses = await getPropertyVisitStatuses(client as never)
    
    expect(statuses).toHaveLength(1)
    expect(statuses[0].next_visit_due).toBe('2020-11-15') // Nov 1 + 14 days
  })
})
