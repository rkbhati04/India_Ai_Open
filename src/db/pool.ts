import { Pool, type PoolClient, type QueryResult, type QueryResultRow } from 'pg';

export interface Queryable {
  query<R extends QueryResultRow = QueryResultRow>(
    text: string,
    params?: readonly unknown[],
  ): Promise<QueryResult<R>>;
}

export interface PoolClientLike extends Queryable {
  release(): void;
}

export interface PoolLike extends Queryable {
  connect(): Promise<PoolClientLike>;
  end(): Promise<void>;
}

export function createPool(connectionString: string = process.env.DATABASE_URL ?? ''): Pool {
  if (!connectionString) {
    throw new Error('DATABASE_URL environment variable is required.');
  }
  const needsSsl =
    !connectionString.includes('localhost') &&
    !connectionString.includes('127.0.0.1');
  return new Pool({
    connectionString,
    ssl: needsSsl ? { rejectUnauthorized: false } : undefined,
  });
}

export type { PoolClient };
