// The bindings used by the local Cloudflare worker. Signatures follow Wrangler's D1 types.
interface D1Response {
 success: true;
 meta: { changes: number; [key: string]: unknown };
}
type D1Result<T = unknown> = D1Response & { results: T[] };
interface D1PreparedStatement {
 bind(...values: unknown[]): D1PreparedStatement;
 first<T = unknown>(column: string): Promise<T | null>;
 first<T = Record<string, unknown>>(): Promise<T | null>;
 all<T = Record<string, unknown>>(): Promise<D1Result<T>>;
 run<T = Record<string, unknown>>(): Promise<D1Result<T>>;
 raw<T = unknown[]>(options?: { columnNames?: false }): Promise<T[]>;
}
interface D1Database {
 prepare(query: string): D1PreparedStatement;
 batch<T = unknown>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]>;
 exec(query: string): Promise<{count: number; duration: number}>;
}
interface Fetcher {
 fetch(request: Request): Promise<Response>;
}
declare module 'cloudflare:workers' {
 export const env: { DB: D1Database };
}
