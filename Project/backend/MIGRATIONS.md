# Running Database Migrations

## Production Migration Guide

Migrations are **not** applied automatically on deployment. After merging code that includes new migration files, you must manually apply them to the production database.

### Prerequisites

1. Set the `MIGRATION_DATABASE_URL` environment variable to the **owner role** connection string
2. This role must have schema modification privileges (unlike the runtime `shadow_app` role)

### Running Migrations

```bash
cd Project/backend
npm install
MIGRATION_DATABASE_URL="postgresql://owner:password@host/neondb?sslmode=require" npm run migrate
```

**Important:** 
- Use the owner role URL, not the `shadow_app` runtime URL
- Migrations are idempotent and safe to run multiple times
- Never commit database credentials to git

### Current Status

If the feedback feature (POST /api/feedback) returns a 500 error, migration **009_feedback_notes.sql** needs to be applied.

To apply only the missing migration:

```bash
# After setting MIGRATION_DATABASE_URL
npm run migrate
```

The migration creates the `feedback_notes` table with proper RLS policies and grants for the `shadow_app` role.

### Verifying Migration Success

After running the migration, verify the table exists:

```sql
SELECT EXISTS (
  SELECT FROM information_schema.tables 
  WHERE table_name = 'feedback_notes'
);
```

This should return `true`.
