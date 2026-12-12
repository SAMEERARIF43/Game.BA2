import 'dotenv/config';
import { readFile } from 'node:fs/promises';
import { neon } from '@neondatabase/serverless';

async function migrate(): Promise<void> {
  const connectionString = process.env.DATABASE_URL?.trim();
  if (!connectionString) {
    console.error('[db:migrate] DATABASE_URL is required. Set it in the environment or .env file.');
    process.exitCode = 1;
    return;
  }

  const schema = await readFile(new URL('./schema.sql', import.meta.url), 'utf8');
  const statements = schema
    .split(';')
    .map((statement) => statement.trim())
    .filter(Boolean);
  const sql = neon(connectionString);
  for (const statement of statements) {
    await sql.query(statement);
  }

  console.log(`[db:migrate] Applied ${statements.length} idempotent schema statements.`);
}

void migrate().catch((error: unknown) => {
  console.error('[db:migrate] Migration failed:', error);
  process.exitCode = 1;
});
