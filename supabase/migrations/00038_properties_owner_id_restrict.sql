-- Change properties.owner_id FK from ON DELETE CASCADE to ON DELETE RESTRICT
-- This prevents accidental cascading deletion of properties and all their data
-- when an owner is deleted. Admin must explicitly reassign or delete properties first.

ALTER TABLE properties
  DROP CONSTRAINT properties_owner_id_fkey,
  ADD CONSTRAINT properties_owner_id_fkey
    FOREIGN KEY (owner_id)
    REFERENCES owners(id)
    ON DELETE RESTRICT;
