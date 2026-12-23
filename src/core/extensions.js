import { isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';
import { ALLOW_WRITE, APPROVE_WRITE, readOnlyQuery } from '../db.js';
import { registry } from './registry.js';

// Raised only when an existing extension could stop working.
export const API_VERSION = 1;

const NAME = /^[a-z][a-z0-9_]{1,30}$/;
const need = (ok, message) => { if (!ok) throw new Error(message); };
const isFunction = (f) => typeof f === 'function';

export function validateSource(source) {
  need(source && NAME.test(source.id ?? ''), 'a source needs an id made of lower-case letters, digits and _');
  need(typeof source.kind === 'string' && source.kind, `source ${source.id} needs a kind, such as "sqlite"`);
  for (const f of ['listTables', 'describeTable', 'query']) need(isFunction(source[f]), `source ${source.id} needs a ${f}() function`);
}

// The only object an extension receives. It has no write access to PostgreSQL.
function hostFor(name) {
  return Object.freeze({
    apiVersion: API_VERSION,
    // For describing tool inputs, so an extension needs no packages of its own.
    z,
    mode: ALLOW_WRITE ? 'write' : APPROVE_WRITE ? 'approve' : 'read-only',

    // Runs one read-only statement and returns its rows.
    readQuery: async (sql, params) => (await readOnlyQuery(sql, params)).rows,

    // handler(args) returns any JSON value. Set changes: true if the tool
    // changes anything anywhere: it is then left out in read-only mode, and a
    // person has to agree to each call in approve mode.
    addTool({ name: tool, description, input = {}, changes = false, storedData = false, handler }) {
      need(NAME.test(tool ?? ''), 'a tool needs a name made of lower-case letters, digits and _');
      need(typeof description === 'string' && description, `tool ${tool} needs a description`);
      need(isFunction(handler), `tool ${tool} needs a handler`);
      const full = `${name}_${tool}`;
      need(!registry.tools.some((t) => t.name === full), `tool ${full} is defined twice`);
      registry.tools.push({ name: full, description, input, changes, storedData, handler });
    },

    // Another database or service that can be read. See docs/extending.md.
    addSource(source) {
      validateSource(source);
      need(!registry.sources.has(source.id), `source ${source.id} is defined twice`);
      registry.sources.set(source.id, source);
    },

    // text => text. Runs after the built-in masks, when MASK_PII=true.
    addMask(fn) {
      need(isFunction(fn), 'a mask must be a function');
      registry.masks.push(fn);
    },

    // Called with every audit entry. If it throws, the tool result is withheld.
    addAuditSink(fn) {
      need(isFunction(fn), 'an audit sink must be a function');
      registry.auditSinks.push(fn);
    },

    // ({ title, message, client }) => boolean. Replaces the question in the MCP
    // client, for example with a chat message. Only true approves.
    setApprover(fn) {
      need(isFunction(fn), 'an approver must be a function');
      need(!registry.approver, 'only one extension can set the approver');
      registry.approver = fn;
    },
  });
}

export async function loadExtensions(list = process.env.EXTENSIONS || '') {
  for (const item of list.split(',').map((s) => s.trim()).filter(Boolean)) {
    try {
      need(isAbsolute(item), 'use an absolute path');
      const extension = (await import(pathToFileURL(item).href)).default;
      need(extension && NAME.test(extension.name ?? ''), 'the default export needs a name made of lower-case letters, digits and _');
      need(extension.apiVersion === API_VERSION, `it is written for API version ${extension.apiVersion}, and this server has version ${API_VERSION}`);
      need(isFunction(extension.setup), 'the default export needs a setup(host) function');
      await extension.setup(hostFor(extension.name));
      console.error(`Extension loaded: ${extension.name}`);
    } catch (e) {
      throw new Error(`extension ${item} could not be loaded: ${e.message}`);
    }
  }
}
