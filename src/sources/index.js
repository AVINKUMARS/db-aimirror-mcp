import { registry } from '../core/registry.js';
import { validateSource } from '../core/extensions.js';

// One line for each kind of database. The address decides which one is used:
//   SOURCES="shop=sqlite:///data/shop.db crm=mysql://reader@host/crm"
// To add a kind, write a file like sqlite.js and list it here.
const DRIVERS = {
  sqlite: () => import('./sqlite.js'),
  mysql: () => import('./mysql.js'),
  mariadb: () => import('./mysql.js'),
};

export const POSTGRES = /^postgres(ql)?:/i.test(process.env.DATABASE_URL || '');

// An address can hold a password, so messages name the source, never the address.
export function parseSources(text) {
  return text.split(/[\s,]+(?=[a-z][a-z0-9_]*=)/).map((s) => s.trim()).filter(Boolean).map((item) => {
    const [, id, url] = item.match(/^([a-z][a-z0-9_]{1,30})=(\S+)$/) ?? [];
    if (!id) throw new Error('SOURCES must look like: name=kind://address name2=kind://address2');
    return { id, url };
  });
}

export async function openSource(id, url) {
  const kind = url.match(/^([a-z][a-z0-9+]*):/i)?.[1].toLowerCase();
  if (/^postgres(ql)?$/.test(kind ?? '')) throw new Error(`source ${id}: use DATABASE_URL for PostgreSQL`);
  const driver = Object.hasOwn(DRIVERS, kind ?? '') && DRIVERS[kind];
  if (!driver) throw new Error(`source ${id}: there is no driver for "${kind ?? 'this address'}" yet. Available: postgres, ${Object.keys(DRIVERS).join(', ')}. See docs/extending.md`);
  const source = await (await driver()).open({ id, url });
  validateSource(source);
  return source;
}

export async function loadSources() {
  const list = parseSources(process.env.SOURCES || '');
  if (process.env.DATABASE_URL && !POSTGRES) list.unshift({ id: 'main', url: process.env.DATABASE_URL });
  for (const { id, url } of list) {
    if (registry.sources.has(id)) throw new Error(`source ${id} is defined twice`);
    registry.sources.set(id, await openSource(id, url));
    console.error(`Source connected: ${id} (${registry.sources.get(id).kind})`);
  }
}
