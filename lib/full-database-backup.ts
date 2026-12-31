export type DatabaseValue = string | number | null;
export type DatabaseTableBackup = { name: string; columns: string[]; rows: Record<string, DatabaseValue>[] };
export type DatabaseSnapshot = { tables: DatabaseTableBackup[]; sequences: { name: string; seq: number }[] };
export type RestoreCommand = { sql: string; values: DatabaseValue[] };
const environmentSpecificTables = new Set(['offline_sync_backups']);
const generatedColumns = new Map([['bookings', new Set(['active_slot_key'])]]);
// Older booking backups predate these fields. Keep unknown schema changes blocked.
const bookingDefaults: Record<string, DatabaseValue> = {
 comment: '', mobile2: '', address: '', cctv_password: '', payment_history: '[]',
};

function portableColumns(tableName: string, columns: string[]) {
 const generated = generatedColumns.get(tableName);
 return columns.filter(column => !generated?.has(column));
}

export function applicationTable(name: string) {
 return /^[A-Za-z][A-Za-z0-9_]*$/.test(name) && !name.startsWith('sqlite_') && !name.startsWith('_cf_') && name !== 'd1_migrations';
}
export function quoteIdentifier(name: string) {
 if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) throw new Error('Invalid database identifier');
 return `"${name}"`;
}
export function validSnapshot(value: unknown): value is DatabaseSnapshot {
 if (!value || typeof value !== 'object') return false;
 const snapshot = value as DatabaseSnapshot;
 if (!Array.isArray(snapshot.tables) || !snapshot.tables.length || !Array.isArray(snapshot.sequences)) return false;
 const names = new Set<string>();
 for (const table of snapshot.tables) {
  if (!table || typeof table.name !== 'string' || !applicationTable(table.name) || names.has(table.name) || !Array.isArray(table.columns) || !table.columns.length || new Set(table.columns).size !== table.columns.length || table.columns.some(c => typeof c !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(c)) || !Array.isArray(table.rows)) return false;
  names.add(table.name);
  for (const row of table.rows) {
   if (!row || typeof row !== 'object' || Array.isArray(row) || Object.keys(row).length !== table.columns.length || table.columns.some(c => !(c in row) || !(row[c] === null || typeof row[c] === 'string' || (typeof row[c] === 'number' && Number.isFinite(row[c]))))) return false;
  }
 }
 return snapshot.sequences.every(sequence => sequence && names.has(sequence.name) && Number.isSafeInteger(sequence.seq) && sequence.seq >= 0) && new Set(snapshot.sequences.map(s=>s.name)).size === snapshot.sequences.length;
}
/** Validate the whole restore before producing any destructive statements. */
export function restoreCommands(snapshot: DatabaseSnapshot, current: {name:string;columns:string[]}[], revisions: Record<string,number> = {}): RestoreCommand[] {
 if (!validSnapshot(snapshot)) throw new Error('Invalid full database backup');
 const schema = new Map(current.map(table=>[table.name,table.columns]));
 const restorableTables = snapshot.tables.filter(table=>schema.has(table.name));
 const unsupportedTables = snapshot.tables.filter(table=>!schema.has(table.name) && !environmentSpecificTables.has(table.name));
 if (unsupportedTables.length) throw new Error(`Database structure differs for ${unsupportedTables[0].name}. Use the matching website version to restore this backup.`);
 for (const table of restorableTables) {
  const columns = schema.get(table.name);
  const backupColumns = portableColumns(table.name, table.columns);
  const targetColumns = columns && portableColumns(table.name, columns);
  const missing = targetColumns?.filter(c => !backupColumns.includes(c)) ?? [];
  const compatible = table.name === 'bookings' && missing.every(c => Object.hasOwn(bookingDefaults, c));
  if (!targetColumns || backupColumns.some(c=>!targetColumns.includes(c)) || (missing.length > 0 && !compatible)) throw new Error(`Database structure differs for ${table.name}. Use the matching website version to restore this backup.`);
 }
 const portableTables = restorableTables.map(table => {
  const columns = portableColumns(table.name, schema.get(table.name)!);
  return { ...table, columns, rows: table.rows.map(row => Object.fromEntries(columns.map(column => [column, Object.hasOwn(row, column) ? row[column] : bookingDefaults[column]]))) };
 });
 const commands:RestoreCommand[] = portableTables.map(table=>({sql:`DELETE FROM ${quoteIdentifier(table.name)}`,values:[]}));
 for (const table of portableTables) for (const row of table.rows) {
  const values = table.columns.map(column=>column === 'revision' && (table.name === 'staff_rent_records' || table.name === 'decoration_catalog' || table.name === 'photography_catalog') ? Math.max(Number(row[column]),revisions[table.name] ?? 0)+1 : table.name === 'bookings' && column === 'payment_history' && row[column] == null ? '[]' : row[column]);
  commands.push({sql:`INSERT INTO ${quoteIdentifier(table.name)} (${table.columns.map(quoteIdentifier).join(',')}) VALUES (${table.columns.map(()=>'?').join(',')})`,values});
 }
 for (const sequence of snapshot.sequences.filter(sequence=>schema.has(sequence.name))) {
  commands.push({sql:'DELETE FROM sqlite_sequence WHERE name = ?',values:[sequence.name]});
  commands.push({sql:'INSERT INTO sqlite_sequence (name,seq) VALUES (?,?)',values:[sequence.name,sequence.seq]});
 }
 return commands;
}
