import { NextResponse } from 'next/server'
import { createServiceClient } from '@/lib/supabase/server'
import { requireAdmin, AuthError } from '@/lib/auth'

export async function POST(request: Request) {
  try {
    await requireAdmin()
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status })
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const { ownerId, authUserId } = await request.json()
  if (!ownerId) return NextResponse.json({ error: 'ownerId required' }, { status: 400 })

  const serviceClient = createServiceClient()

  // Check if owner has properties
  const { data: properties, error: countError } = await serviceClient
    .from('properties')
    .select('id', { count: 'exact', head: false })
    .eq('owner_id', ownerId)

  if (countError) {
    return NextResponse.json({ error: `Failed to check properties: ${countError.message}` }, { status: 500 })
  }

  if (properties && properties.length > 0) {
    return NextResponse.json(
      { error: `Owner still has ${properties.length} ${properties.length === 1 ? 'property' : 'properties'}. Reassign or delete them first.` },
      { status: 409 }
    )
  }

  // Delete the owner record
  const { error: deleteError } = await serviceClient
    .from('owners')
    .delete()
    .eq('id', ownerId)

  if (deleteError) {
    return NextResponse.json({ error: `Failed to delete owner: ${deleteError.message}` }, { status: 500 })
  }

  // Delete auth user only if owner delete succeeded
  if (authUserId) {
    const { error: authError } = await serviceClient.auth.admin.deleteUser(authUserId)
    if (authError) {
      return NextResponse.json({ error: `Owner deleted but auth user deletion failed: ${authError.message}` }, { status: 500 })
    }
  }

  return NextResponse.json({ success: true })
}
