// LINKS ZONE submission queue — MongoDB store + handlers (2026-12-02).
//
// Why this lives in the BOT app: the website (ahmedxmd.com/submit-link)
// proxies all queue operations here because its own database access
// from Vercel is broken (env config) — this app holds MONGODB_URI and
// can reach the cluster. The channel forwarder bot keeps talking to
// the WEBSITE exactly as before; the website passes its calls through
// with the owner key plus the bot-secret header, and the secret is
// verified HERE against this app's SUBMIT_LINK_BOT_SECRET env.
//
// Storage: database 'ahmedx_links' on the shared cluster —
//   link_submissions: { invite_code, link, ip, status, created_at, posted_at }
//   counters:         { _id: 'channel', total, today, blocked, updated_at }
// Ahmed's rules kept: same link blocked for 5h after a submission,
// max 3 pending per IP, max 50 posted per day, queue rows older
// than 24h are purged (links are not kept; only counters survive).
const { MongoClient, ObjectId } = require('mongodb');

const DB_NAME = 'ahmedx_links';
const LINK_TTL_MS = 24 * 60 * 60 * 1000;
const RESUBMIT_MS = 5 * 60 * 60 * 1000;
const MAX_PENDING_PER_IP = 3;
const MAX_POSTED_PER_DAY = 50;

let clientPromise = null;

function getDb() {
    const uri = process.env.MONGODB_URI;
    if (!uri) return Promise.resolve(null);
    if (!clientPromise) {
        const client = new MongoClient(uri, {
            maxPoolSize: 5,
            serverSelectionTimeoutMS: 8000,
        });
        clientPromise = client.connect().catch((e) => {
            clientPromise = null;
            throw e;
        });
    }
    return clientPromise.then((c) => c.db(DB_NAME));
}

let indexesReady = false;
async function getColl() {
    const db = await getDb();
    if (!db) return null;
    const coll = db.collection('link_submissions');
    if (!indexesReady) {
        indexesReady = true;
        coll.createIndexes([
            { key: { invite_code: 1, created_at: -1 } },
            { key: { status: 1, created_at: 1 } },
            { key: { ip: 1, status: 1 } },
            { key: { created_at: 1 } },
        ]).catch(() => { indexesReady = false; });
    }
    return coll;
}

async function purgeOld(coll) {
    try {
        await coll.deleteMany({ created_at: { $lt: new Date(Date.now() - LINK_TTL_MS) } });
    } catch (e) { /* purge must never break a request */ }
}

async function submitLink({ code, ip }) {
    const coll = await getColl();
    if (!coll) return { ok: false, reason: 'server' };
    purgeOld(coll);
    const resubmitCutoff = new Date(Date.now() - RESUBMIT_MS);
    const recent = await coll.findOne({
        invite_code: code,
        status: { $in: ['pending', 'posted', 'duplicate'] },
        created_at: { $gte: resubmitCutoff },
    });
    if (recent) return { ok: false, reason: 'already_submitted' };
    const pendingCount = await coll.countDocuments({ ip, status: 'pending' });
    if (pendingCount >= MAX_PENDING_PER_IP) return { ok: false, reason: 'too_many_pending' };
    const dayStart = new Date();
    dayStart.setHours(0, 0, 0, 0);
    const postedToday = await coll.countDocuments({ status: 'posted', posted_at: { $gte: dayStart } });
    if (postedToday >= MAX_POSTED_PER_DAY) return { ok: false, reason: 'daily_full' };
    await coll.insertOne({
        invite_code: code,
        link: `https://chat.whatsapp.com/${code}`,
        ip,
        status: 'pending',
        created_at: new Date(),
    });
    return { ok: true };
}

async function getQueue() {
    const coll = await getColl();
    if (!coll) return null;
    purgeOld(coll);
    const rows = async (status) => {
        const docs = await coll.find({ status }).sort({ created_at: 1 }).limit(5).toArray();
        return docs.map((d) => ({
            id: d._id.toString(),
            invite_code: d.invite_code,
            link: d.link,
            created_at: d.created_at.toISOString(),
            status: d.status,
        }));
    };
    const approved = await rows('approved');
    const pending = await rows('pending');
    return { ok: true, submissions: [...approved, ...pending] };
}

async function mark({ id, result }) {
    if (!id || !ObjectId.isValid(id) || !['posted', 'rejected', 'duplicate'].includes(result)) {
        return { ok: false, reason: 'bad_request' };
    }
    const coll = await getColl();
    if (!coll) return { ok: false, reason: 'server' };
    const patch = { status: result };
    if (result === 'posted') patch.posted_at = new Date();
    await coll.updateOne({ _id: new ObjectId(id) }, { $set: patch });
    return { ok: true };
}

async function getStats() {
    const db = await getDb();
    if (!db) return null;
    const counters = await db.collection('counters').findOne({ _id: 'channel' });
    const coll = await getColl();
    const waiting = coll ? await coll.countDocuments({ status: 'pending' }) : 0;
    return {
        total: counters?.total || 0,
        today: counters?.today || 0,
        blocked: counters?.blocked || 0,
        waiting,
    };
}

async function reportStats({ total, today, blocked }) {
    const db = await getDb();
    if (!db) return false;
    await db.collection('counters').updateOne(
        { _id: 'channel' },
        {
            $set: {
                total: Math.max(0, Math.floor(Number(total) || 0)),
                today: Math.max(0, Math.floor(Number(today) || 0)),
                blocked: Math.max(0, Math.floor(Number(blocked) || 0)),
                updated_at: new Date(),
            },
        },
        { upsert: true }
    );
    return true;
}

module.exports = { submitLink, getQueue, mark, getStats, reportStats };
