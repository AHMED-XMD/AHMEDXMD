'use strict';

const { timingSafeEqual } = require('node:crypto');

const SESSION_ROUTES = new Set([
  '/disconnect', '/pause', '/resume', '/release', '/logout',
  '/force-code', '/force-reset', '/check-session', '/pair-status',
]);
const PUBLIC_AGGREGATE = new Set(['/active', '/users']);

function matchingToken(actual, expected) {
  if (typeof actual !== 'string' || typeof expected !== 'string' || !expected) return false;
  const a = Buffer.from(actual);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

function sessionNumber(value) {
  if (typeof value !== 'string' || !/^\+?[0-9]{7,15}$/.test(value)) return null;
  return value.replace(/^\+/, '');
}

function serviceAuthorized(req, expected) {
  const header = req.get('authorization');
  return typeof header === 'string' && header.startsWith('Bearer ') &&
    matchingToken(header.slice('Bearer '.length), expected);
}

function isSessionOwner(req, token) {
  if (!serviceAuthorized(req, token)) return false;
  const target = sessionNumber(req.query?.number);
  const owner = sessionNumber(req.get('x-session-owner'));
  return target !== null && target === owner;
}

function count(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : 0;
}

function statusPayload(route, body, single) {
  if (route === '/active') return { count: count(body?.count) };
  if (route === '/users') return { status: 'success', data: { totalUsers: count(body?.data?.totalUsers) } };
  if (route === '/status' && !single) return { totalActive: count(body?.totalActive) };
  if (route === '/status') {
    return { isConnected: body?.isConnected === true, sessionStatus: body?.sessionStatus || 'unknown' };
  }
  if (route === '/check-session' || route === '/pair-status') {
    const d = body?.data || {};
    return { status: 'success', data: {
      isActive: d.isActive === true,
      sessionStatus: d.sessionStatus || 'unknown',
      canPair: d.canPair === true,
      canForce: d.canForce === true,
    } };
  }
  return body;
}

// The gateway must authenticate its user, resolve the session owner using its
// own account records and set x-session-owner itself. Never forward that header
// from browser input. With no server-side token configured this fails closed.
function sessionAccessPolicy(getToken = () => process.env.SESSION_MANAGEMENT_TOKEN) {
  return (req, res, next) => {
    const route = req.path.toLowerCase().replace(/\/+$/, '');
    const single = route === '/status' && Object.hasOwn(req.query || {}, 'number');
    if (!SESSION_ROUTES.has(route) && !PUBLIC_AGGREGATE.has(route) && route !== '/status' && route !== '/pair-events') return next();

    res.set('Cache-Control', 'private, no-store');
    const deny = () => res.status(403).json({ error: 'forbidden' });

    // The old fleet-wide event stream has no session owner scope. Leave it
    // disabled until Ahmed approves a separate admin service contract.
    if (route === '/pair-events') return deny();
    if (SESSION_ROUTES.has(route) || single) {
      if (!isSessionOwner(req, getToken())) return deny();
      res.locals.sessionOwnerVerified = true;
    }
    const json = res.json.bind(res);
    res.json = (body) => {
      if (res.statusCode >= 500) return json({ error: 'request_failed' });
      if (res.statusCode >= 400) return json({ error: 'request_rejected' });
      return json(statusPayload(route, body, single));
    };
    return next();
  };
}

module.exports = { sessionAccessPolicy };
