import { env } from 'cloudflare:workers';
import { catalogChunkReference, catalogChunkTable, catalogNames, splitCatalogPayload } from '../lib/catalog-chunks';

export async function d1CatalogStore<T>(name: string, initial: T) {
 if (!catalogNames.has(name)) throw new Error('Invalid catalog');
 await env.DB.batch([
  env.DB.prepare(`CREATE TABLE IF NOT EXISTS ${name} (id INTEGER PRIMARY KEY, payload TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 0)`),
  env.DB.prepare(`CREATE TABLE IF NOT EXISTS ${catalogChunkTable} (token TEXT NOT NULL, part INTEGER NOT NULL, content TEXT NOT NULL, PRIMARY KEY (token, part))`),
  env.DB.prepare(`INSERT OR IGNORE INTO ${name} (id,payload) VALUES (1,?)`).bind(JSON.stringify(initial)),
 ]);
 return {
  async read() {
   for (let attempt = 0; attempt < 4; attempt++) {
    const row = await env.DB.prepare(`SELECT payload,revision FROM ${name} WHERE id=1`).first<{payload:string;revision:number}>();
    if (!row) throw new Error('Catalog not found');
    const reference = catalogChunkReference(row.payload);
    if (!reference) return { data: JSON.parse(row.payload) as T, revision: row.revision };
    const result = await env.DB.prepare(`SELECT content FROM ${catalogChunkTable} WHERE token=? ORDER BY part`).bind(reference.token).all<{content:string}>();
    const parts: {content:string}[] = result.results ?? [];
    if (parts.length === reference.count) return { data: JSON.parse(parts.map(part => part.content).join('')) as T, revision: row.revision };
   }
   throw new Error('Catalog changed while reading. Please retry.');
  },
  async write(data: unknown, revision: number) {
   const previous = await env.DB.prepare(`SELECT payload FROM ${name} WHERE id=1 AND revision=?`).bind(revision).first<{payload:string}>();
   if (!previous) return false;
   const old = catalogChunkReference(previous.payload);
   const split = splitCatalogPayload(JSON.stringify(data));
   const statements = split.chunks.map((content, part) => env.DB.prepare(`INSERT INTO ${catalogChunkTable} (token,part,content) VALUES (?,?,?)`).bind(split.token,part,content));
   statements.push(env.DB.prepare(`UPDATE ${name} SET payload=?,revision=revision+1 WHERE id=1 AND revision=?`).bind(split.payload,revision));
   if (old) statements.push(env.DB.prepare(`DELETE FROM ${catalogChunkTable} WHERE token=? AND EXISTS (SELECT 1 FROM ${name} WHERE id=1 AND revision=? AND payload=?)`).bind(old.token,revision+1,split.payload));
   const results = await env.DB.batch(statements);
   const updated = results[split.chunks.length].meta.changes === 1;
   if (!updated && split.token) await env.DB.prepare(`DELETE FROM ${catalogChunkTable} WHERE token=?`).bind(split.token).run();
   return updated;
  },
 };
}
