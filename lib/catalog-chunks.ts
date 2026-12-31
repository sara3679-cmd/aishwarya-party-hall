import type { DatabaseSnapshot, DatabaseTableBackup } from './full-database-backup';

// D1 limits individual strings to 2 MB. Keep chunks well below that in UTF-8.
const chunkSize = 200_000;
const marker = '__aph_catalog_chunks_v1__';
export const catalogChunkTable = 'catalog_payload_chunks';
export const catalogNames = new Set(['decoration_catalog', 'photography_catalog']);
export function splitCatalogPayload(payload: string) {
 if (payload.length <= chunkSize) return { payload, chunks: [] as string[], token: '' };
 const chunks: string[] = [];
 for (let start = 0; start < payload.length;) {
  let end = Math.min(start + chunkSize, payload.length);
  if (end < payload.length && /[\uD800-\uDBFF]/.test(payload[end - 1])) end--;
  chunks.push(payload.slice(start, end)); start = end;
 }
 const token = crypto.randomUUID();
 return { payload: JSON.stringify({ [marker]: token, count: chunks.length }), chunks, token };
}
export function catalogChunkReference(payload: string): {token: string; count: number} | null {
 try {
  const value = JSON.parse(payload);
  return value && typeof value[marker] === 'string' && Number.isSafeInteger(value.count) && value.count > 0
   ? { token: value[marker], count: value.count } : null;
 } catch { return null; }
}

/** Convert older full backups before any D1 writes, retaining existing chunk references. */
export function prepareD1CatalogSnapshot(snapshot: DatabaseSnapshot): DatabaseSnapshot {
 if (!snapshot.tables.some(table => catalogNames.has(table.name))) return snapshot;
 const existing = snapshot.tables.find(table => table.name === catalogChunkTable);
 const chunkTable: DatabaseTableBackup = existing
  ? { ...existing, rows: [...existing.rows] }
  : { name: catalogChunkTable, columns: ['token', 'part', 'content'], rows: [] };
 const tables = snapshot.tables.filter(table => table.name !== catalogChunkTable).map(table => {
  if (!catalogNames.has(table.name)) return table;
  return { ...table, rows: table.rows.map(row => {
   if (typeof row.payload !== 'string') return row;
   const split = splitCatalogPayload(row.payload);
   if (!split.token) return row;
   split.chunks.forEach((content, part) => chunkTable.rows.push({ token: split.token, part, content }));
   return { ...row, payload: split.payload };
  }) };
 });
 tables.push(chunkTable);
 return { ...snapshot, tables };
}
