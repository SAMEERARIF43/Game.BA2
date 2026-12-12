import { neon } from '@neondatabase/serverless';

export interface QueryExecutor {
  query(
    statement: string,
    parameters?: readonly unknown[]
  ): Promise<Record<string, unknown>[]>;
}

export function createNeonQueryExecutor(connectionString: string): QueryExecutor {
  const sql = neon(connectionString);
  return {
    query: (statement, parameters = []) => sql.query(statement, [...parameters]),
  };
}

let cachedConnectionString: string | null = null;
let cachedExecutor: QueryExecutor | null = null;

export function getConfiguredQueryExecutor(): QueryExecutor | null {
  const connectionString = process.env.DATABASE_URL?.trim() || null;
  if (!connectionString) {
    cachedConnectionString = null;
    cachedExecutor = null;
    return null;
  }

  if (connectionString !== cachedConnectionString || !cachedExecutor) {
    cachedConnectionString = connectionString;
    cachedExecutor = createNeonQueryExecutor(connectionString);
  }

  return cachedExecutor;
}
