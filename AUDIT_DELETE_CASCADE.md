# Delete Cascade Audit Report

**Date:** 2026-12-02  
**Issue:** Cascading deletes causing unintended data loss

## Summary

Audited all delete operations in the codebase to identify potential cascading delete issues similar to the owner delete bug (where deleting an owner cascaded to delete all properties and their associated data).

## Critical Finding (FIXED)

### 1. Owner Delete Cascade ✅ FIXED

**Location:** `src/app/api/owners/delete/route.ts`

**Issue:** 
- Database schema has `properties.owner_id` with `ON DELETE CASCADE`
- Route attempted to "unlink" properties by setting `owner_id = NULL`, but this fails silently (column is NOT NULL)
- Error was never checked, so owner delete proceeded and cascaded to delete all properties
- Properties cascade to delete bookings, bills, tasks, visits, documents, etc.

**Fix Applied:**
- Route now counts properties before deleting
- Returns HTTP 409 if owner has any properties
- Requires explicit property reassignment or deletion first
- All Supabase errors are now checked and handled
- Auth user only deleted if owner delete succeeds
- UI button disabled when owner has properties
- Migration file created to change FK constraint to `ON DELETE RESTRICT`

## Other Delete Operations Reviewed

### 2. Property Delete - NO ENDPOINT ✅ SAFE

**Finding:** No property delete endpoint exists in the API
- Properties are only "deactivated" via `is_active = false` flag
- No way to accidentally cascade-delete property data through the UI
- If a property delete is added in the future, it SHOULD cascade to delete:
  - Bookings (and their payments, cleaning tasks)
  - Bills
  - Tasks (and their checklist items, media)
  - Utility accounts
  - Magic links
  - Messages
  - Inventory items
  - Fee entries
  - Documents (property-specific)
  - Green Invoice data
  - Bill sender mappings
  - Visits (and their media)

**Recommendation:** If property delete is added, require explicit confirmation with a list of what will be deleted (e.g., "This will permanently delete 15 bookings, 23 bills, 8 tasks...")

### 3. Agent API Deletes ⚠️ REVIEW NEEDED

The agent API has delete endpoints that need careful review:

**`DELETE /api/agent/v1/owners/[id]`** - Does not exist (safe)

**`DELETE /api/agent/v1/properties/[id]`** - Does not exist (safe)

**`DELETE /api/agent/v1/tasks/[id]`** ✅ Safe
- Deletes a single task
- Cascades to task_checklist_items and task_media (expected)

**`DELETE /api/agent/v1/visits/[id]`** ✅ Safe
- Deletes a single visit
- Cascades to visit_media (expected)

**`DELETE /api/agent/v1/bills/[id]`** ✅ Safe
- Deletes a single bill
- No CASCADE issues (bills don't have child records)

**`DELETE /api/agent/v1/bookings/[id]`** ✅ Safe
- Deletes a single booking
- Cascades to booking_payments (expected)
- Also deletes associated cleaning tasks (intentional)

**`DELETE /api/agent/v1/bookings/[id]/payments/[paymentId]`** ✅ Safe
- Deletes a single booking payment
- No CASCADE issues

### 4. Owner Sensitive Data Delete ✅ Safe

**Location:** `src/app/api/owners/sensitive/route.ts`
- Has `ON DELETE CASCADE` from `owners(id)`
- Expected: when owner is deleted, their sensitive data should be deleted
- Now protected by the owner delete safeguard

### 5. Owner Documents Delete

**Schema:** `documents.owner_id` has `ON DELETE CASCADE`
- Expected: when owner is deleted, their personal documents should be deleted
- Now protected by the owner delete safeguard

### 6. Monthly Statements Delete

**Schema:** `monthly_statements.owner_id` has `ON DELETE CASCADE`
- Expected: when owner is deleted, their statements should be deleted
- Statement line items and payments also cascade (double cascade)
- Now protected by the owner delete safeguard

### 7. Statement Delete ⚠️ MANUAL CLEANUP

**Location:** `src/app/api/statements/[id]/delete/route.ts`
- Manually deletes statement_line_items and statement_payments before deleting statement
- This is redundant since the schema already has `ON DELETE CASCADE`
- Not an issue, just unnecessary code

### 8. Bookings Delete

**Multiple locations:**
- `/api/bookings/[id]/route.ts` - Manually deletes cleaning tasks before booking
- `/api/agent/v1/bookings/[id]/route.ts` - Same pattern
- Booking payments cascade automatically (schema has `ON DELETE CASCADE`)

### 9. User-related Cascades ✅ Expected

- `passkeys.user_id` → `auth.users(id)` ON DELETE CASCADE (expected)
- `notifications.user_id` → `auth.users(id)` ON DELETE CASCADE (expected)

## Cascades That Are CORRECT

The following cascades are intentional and should remain:
- Property → Bookings, Bills, Tasks, etc. (when implemented)
- Task → Task checklist items, Task media
- Visit → Visit media
- Booking → Booking payments
- Statement → Statement line items, Statement payments
- Owner → Owner sensitive data, Owner documents, Owner statements (now protected by delete safeguard)

## Recommendations

1. ✅ **Fixed:** Prevent owner delete when properties exist
2. ✅ **Fixed:** Add migration to change `properties.owner_id` FK to `ON DELETE RESTRICT`
3. ⚠️ **Future:** If property delete is added, require explicit confirmation with impact preview
4. ✅ **Fixed:** All delete routes now check Supabase errors
5. 📝 **Consider:** Add a "soft delete" pattern for important records (owners, properties) using `deleted_at` timestamp
6. 📝 **Consider:** Add a cascade preview API endpoint that shows what would be deleted before confirming

## Testing

Comprehensive tests added in `src/app/api/__tests__/owners-delete.test.ts`:
- ✅ Refuses delete when properties exist (409)
- ✅ Deletes owner with no properties
- ✅ Handles missing auth user
- ✅ Surfaces database errors when checking properties
- ✅ Surfaces database errors when deleting owner
- ✅ Surfaces auth user deletion errors
- ✅ Validates required parameters
