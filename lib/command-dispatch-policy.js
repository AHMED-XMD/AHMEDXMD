'use strict';

function parseCommandHead(body, cmdPrefix) {
  if (typeof body !== 'string') body = '';
  const pfxUsed = cmdPrefix === '' && body.startsWith('.') ? '.' : cmdPrefix;
  const isCmd = cmdPrefix === '' ? Boolean(body.trim()) : body.startsWith(cmdPrefix);
  const [name = '', ...args] = body.slice(pfxUsed.length).trim().split(/\s+/u);
  return { isCmd, pfxUsed, cmdName: name.toLowerCase(), args };
}

function registeredCommand(commands, token) {
  return commands.find((cmd) =>
    cmd.pattern === token || (Array.isArray(cmd.alias) && cmd.alias.includes(token)));
}

function normalizeInteractiveBody(body, responseId, cmdPrefix, commands) {
  const input = typeof responseId === 'string' && responseId.trim() ? responseId.trim() : body;
  if (!responseId || typeof input !== 'string') return typeof body === 'string' ? body : '';
  const parsed = parseCommandHead(input, cmdPrefix);
  if (parsed.isCmd && registeredCommand(commands, parsed.cmdName)) return input;
  const bare = parseCommandHead(input, '');
  if (!registeredCommand(commands, bare.cmdName)) return '';
  return cmdPrefix + input;
}

function effectiveAliases(commands, pattern, aliases) {
  const owner = registeredCommand(commands, pattern);
  if (!owner || !Array.isArray(aliases)) return [];
  return [...new Set(aliases)].filter((alias) => registeredCommand(commands, alias) === owner);
}

// Bounded fan-out: one slow provider must not park every later message
// in the same WhatsApp event. Each entry still uses the same policy/dedup.
async function dispatchBatch(event, handle, concurrency = 4) {
  let cursor = 0;
  const error = [];
  await Promise.all(Array.from({ length: Math.min(concurrency, event.messages.length) }, async () => {
    while (cursor < event.messages.length) {
      const message = event.messages[cursor++];
      try { await handle({ ...event, messages: [message] }); }
      catch (e) { if (!error.length) error.push(e); }
    }
  }));
  if (error.length) throw error[0];
}

function commandMode(value) {
  if (value === 'private' || value === 'self') return 'self';
  return ['public', 'groups', 'inbox'].includes(value) ? value : 'self';
}
function allowsCommandMode(value, { isGroup, isPrivileged }) {
  if (isPrivileged) return true;
  switch (commandMode(value)) {
    case 'public': return true;
    case 'groups': return Boolean(isGroup);
    case 'inbox': return !isGroup;
    default: return false;
  }
}

function makeDispatchOnce(seen) {
  return (key, botNumber) => {
    if (!key?.id || !key.remoteJid) return true;
    const scope = String(botNumber || '').replace(/[^0-9]/g, '');
    const id = [scope, key.remoteJid, key.fromMe ? '1' : '0', key.id].join('|');
    if (seen.get(id)) return false;
    seen.set(id, true);
    return true;
  };
}
module.exports = { parseCommandHead, registeredCommand, normalizeInteractiveBody, effectiveAliases, dispatchBatch, makeDispatchOnce, commandMode, allowsCommandMode };
