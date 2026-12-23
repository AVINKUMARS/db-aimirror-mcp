import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { readOnlyQuery } from '../db.js';
import { checkCost } from '../safety/cost.js';
import { registry } from './registry.js';

const NAME = /^[a-z][a-z0-9_]{1,30}$/;
const NAME_RULE = 'use 2 to 31 lower-case letters, digits or _, starting with a letter';
const Param = z.object({
  type: z.enum(['string', 'number', 'integer', 'boolean', 'date']),
  description: z.string().optional(),
  enum: z.array(z.string()).min(1).optional(),
  default: z.union([z.string(), z.number(), z.boolean()]).optional(),
  required: z.boolean().default(true),
}).strict();
const Pack = z.object({
  packVersion: z.literal(1),
  name: z.string().regex(NAME, NAME_RULE),
  description: z.string().optional(),
  tools: z.array(z.object({
    name: z.string().regex(NAME, NAME_RULE),
    description: z.string().min(1),
    params: z.record(z.string().regex(/^[a-z][a-z0-9_]*$/), Param).default({}),
    sql: z.string().min(1),
  }).strict()).min(1),
}).strict();

// Turns :name into $1, $2, ... and leaves quoted text, comments, casts (::)
// and array slices alone. Values are always sent separately from the SQL.
export function compile(sql, names) {
  const order = [];
  const skip = /'(?:[^']|'')*'|"(?:[^"]|"")*"|\$(\w*)\$[\s\S]*?\$\1\$|--[^\n]*|\/\*[\s\S]*?\*\/|::|(?<![\w\])]):([a-z][a-z0-9_]*)/g;
  const text = sql.replace(skip, (match, _tag, name) => {
    if (!name) return match;
    if (!names.includes(name)) throw new Error(`the SQL uses :${name}, which is not in params`);
    if (!order.includes(name)) order.push(name);
    return `$${order.indexOf(name) + 1}`;
  });
  const unused = names.filter((n) => !order.includes(n));
  if (unused.length) throw new Error(`params ${unused.join(', ')} are never used in the SQL`);
  return { text, order };
}

function inputType(p) {
  let type = p.enum ? z.enum(p.enum)
    : p.type === 'number' ? z.number()
      : p.type === 'integer' ? z.number().int()
        : p.type === 'boolean' ? z.boolean()
          : p.type === 'date' ? z.string().regex(/^\d{4}-\d{2}-\d{2}/, 'use YYYY-MM-DD') : z.string();
  if (p.default !== undefined) type = type.default(p.default);
  else if (!p.required) type = type.optional();
  return p.description ? type.describe(p.description) : type;
}

export function loadPacks(list = process.env.PACKS || '') {
  for (const file of list.split(',').map((s) => s.trim()).filter(Boolean)) {
    try {
      const pack = Pack.parse(JSON.parse(readFileSync(file, 'utf8')));
      for (const t of pack.tools) {
        const { text, order } = compile(t.sql, Object.keys(t.params));
        const name = `${pack.name}_${t.name}`;
        if (registry.tools.some((x) => x.name === name)) throw new Error(`tool ${name} is defined twice`);
        registry.tools.push({
          name,
          description: t.description,
          input: Object.fromEntries(Object.entries(t.params).map(([k, p]) => [k, inputType(p)])),
          changes: false,
          storedData: true,
          handler: async (args) => {
            const values = order.map((k) => args[k] ?? null);
            await checkCost(text, values);
            const r = await readOnlyQuery(text, values);
            return { rowCount: r.rowCount, rows: r.rows };
          },
        });
      }
      console.error(`Pack loaded: ${pack.name}`);
    } catch (e) {
      const detail = e instanceof z.ZodError ? e.issues.map((i) => `${i.path.join('.') || 'file'}: ${i.message}`).join('; ') : e.message;
      throw new Error(`pack ${file} could not be loaded: ${detail}`);
    }
  }
}
