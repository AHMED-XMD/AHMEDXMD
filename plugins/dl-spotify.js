// ============================================================
// AHMED XMD — plugins/dl-spotify.js
// ============================================================
// Spotify-style song search + download. Search/info via
// yt-search; audio via the X CASPER engine (same as .play2) —
// the old DavidCyril API is dead. All replies in the AHMED XMD
// menu style. The handler never throws: failures get an honest
// menu-style box.
// ============================================================

const { xmd } = require('../xmd');
const axios = require('axios');
const yts = require('yt-search');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Transform } = require('stream');
const { fakevCard } = require('../lib/fakevCard');

const CASPER = 'https://ytm.xcasper.space';
const MAX_BYTES = 20 * 1024 * 1024; // 20MB
const MIN_BYTES = 50 * 1024; // a real song is never smaller
const MAX_SECONDS = 15 * 60; // 15 minutes
const DL_TIMEOUT = 120000;

const inFlightUsers = new Set();
let inFlightGlobal = 0;
const MAX_GLOBAL = 2;

// ---- house style helpers (same as .menu / .play2) ----
function boldSans(str) {
  const A = 0x1d5d4, a = 0x1d5ee, n = 0x1d7ec;
  return String(str).replace(/[A-Za-z0-9]/g, (c) => {
    if (c >= 'A' && c <= 'Z') return String.fromCodePoint(A + c.charCodeAt(0) - 65);
    if (c >= 'a' && c <= 'z') return String.fromCodePoint(a + c.charCodeAt(0) - 97);
    return String.fromCodePoint(n + c.charCodeAt(0) - 48);
  });
}
function boldSerif(str) {
  const A = 0x1d400, a = 0x1d41a, n = 0x1d7ce;
  return String(str).replace(/[A-Za-z0-9]/g, (c) => {
    if (c >= 'A' && c <= 'Z') return String.fromCodePoint(A + c.charCodeAt(0) - 65);
    if (c >= 'a' && c <= 'z') return String.fromCodePoint(a + c.charCodeAt(0) - 97);
    return String.fromCodePoint(n + c.charCodeAt(0) - 48);
  });
}
function menuCard(botName, section, rows) {
  const title = `✨ ${boldSans(String(botName || 'AHMED XMD').toUpperCase())} ✨`;
  const inner = ('      ' + title).padEnd(28, ' ');
  let out = '┏━━━━━━━━━━━━━━━━━━━━━━━━┓\n';
  out += `┃${inner}┃\n`;
  out += '┗━━━━━━━━━━━━━━━━━━━━━━━━┛\n\n';
  out += `┌─── ❖ *${boldSerif(section)}* ❖ ───┐\n`;
  for (const [emoji, label, value] of rows) out += `│ ${emoji} *${label}:* ${value}\n`;
  out += '└━━━━━━━━━━━━━━━━━━━━━━━━┘\n\n';
  out += '> ᴅᴇᴠᴇʟᴏᴘᴇᴅ ʙʏ ᴀʜᴍᴇᴅ !';
  return out;
}

function isMp3(file) {
  try {
    const fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(3);
    fs.readSync(fd, buf, 0, 3, 0);
    fs.closeSync(fd);
    if (buf[0] === 0x49 && buf[1] === 0x44 && buf[2] === 0x33) return true; // "ID3"
    return buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0; // MPEG frame sync
  } catch (e) {
    return false;
  }
}

async function downloadToFile(url, dest) {
  const res = await axios.get(url, { responseType: 'stream', timeout: DL_TIMEOUT });
  let bytes = 0;
  const counter = new Transform({
    transform(chunk, enc, cb) {
      bytes += chunk.length;
      if (bytes > MAX_BYTES) return cb(new Error('too_big'));
      cb(null, chunk);
    },
  });
  await new Promise((resolve, reject) => {
    res.data.on('error', reject);
    counter.on('error', reject);
    const ws = fs.createWriteStream(dest);
    ws.on('error', reject);
    ws.on('finish', resolve);
    res.data.pipe(counter).pipe(ws);
  });
  return bytes;
}

function normTitle(t) {
  return String(t || '')
    .toLowerCase()
    .replace(/\(.*?\)|\[.*?\]/g, ' ')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\b(official|video|audio|lyrics|lyric|hd|hq|full|song|music)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
function titlesMatch(a, b) {
  const na = normTitle(a), nb = normTitle(b);
  if (!na || !nb) return false;
  if (na.includes(nb) || nb.includes(na)) return true;
  const wa = new Set(na.split(' ')), wb = new Set(nb.split(' '));
  let shared = 0;
  for (const w of wa) if (wb.has(w)) shared++;
  return shared >= 2 && shared / Math.max(wa.size, wb.size) >= 0.6;
}

// One download attempt for a video id. Returns the temp file path.
async function fetchAudio(videoId, tag) {
  const tmp = path.join(os.tmpdir(), `xmd-spotify-${tag}-${Date.now()}.mp3`);
  const bytes = await downloadToFile(`${CASPER}/api/download/${videoId}`, tmp);
  if (bytes < MIN_BYTES) throw new Error('file too small');
  if (!isMp3(tmp)) throw new Error('not an mp3');
  return tmp;
}

xmd({
    pattern: "spotify",
    alias: ["spoti", "spdl", "songsearch", "music"],
    desc: "Search and download a song as audio",
    category: "download",
    react: "🎵",
    filename: __filename
},
async (conn, mek, m, { from, reply, text, sender }) => {
    const botName = 'AHMED XMD';
    if (!text) {
      return reply(menuCard(botName, 'SPOTIFY', [
        ['⚠️', 'Status', 'No song name given'],
        ['💡', 'Usage', '.spotify faded alan walker'],
      ]));
    }

    const userKey = sender || from;
    if (inFlightUsers.has(userKey)) {
      return reply(menuCard(botName, 'SPOTIFY', [
        ['⏳', 'Status', 'Your previous download is still running'],
        ['💡', 'Note', 'Please wait for it to finish'],
      ]));
    }
    if (inFlightGlobal >= MAX_GLOBAL) {
      return reply(menuCard(botName, 'SPOTIFY', [
        ['⏳', 'Status', 'Downloads are busy right now'],
        ['💡', 'Note', 'Please try again in a moment'],
      ]));
    }

    inFlightUsers.add(userKey);
    inFlightGlobal++;
    let tmpFile = null;
    try {
      // A pasted Spotify link resolves to "Title Artist" via oEmbed.
      let query = text;
      if (/spotify\.com/i.test(text)) {
        try {
          const url = text.match(/https?:\/\/\S*spotify\.com\S*/i)[0];
          const oe = await axios.get('https://open.spotify.com/oembed?url=' + encodeURIComponent(url), { timeout: 15000 });
          if (oe.data && oe.data.title) query = `${oe.data.title} ${oe.data.author_name || ''}`.trim();
        } catch (e) { /* fall back to the raw text */ }
      }

      const search = await yts(query);
      const vid = (search.videos || [])[0];
      if (!vid) {
        return reply(menuCard(botName, 'SPOTIFY', [
          ['❌', 'Status', 'No results found'],
          ['🔍', 'Song', query],
        ]));
      }
      if (vid.seconds && vid.seconds > MAX_SECONDS) {
        return reply(menuCard(botName, 'SPOTIFY', [
          ['❌', 'Status', 'That track is too long'],
          ['🎧', 'Title', vid.title],
          ['⏱️', 'Duration', vid.timestamp || ''],
          ['💡', 'Limit', 'Songs up to 15 minutes only'],
        ]));
      }

      await conn.sendMessage(from, {
        image: { url: vid.thumbnail },
        caption: menuCard(botName, 'SPOTIFY', [
          ['🎧', 'Title', vid.title],
          ['👤', 'Artist', (vid.author && vid.author.name) || 'Unknown'],
          ['⏱️', 'Duration', vid.timestamp || 'N/A'],
          ['⏳', 'Status', 'Downloading...'],
        ]),
      }, { quoted: fakevCard });

      // Primary: the video yt-search found. One retry, then a
      // title-matched alternative from the Casper search only.
      try {
        tmpFile = await fetchAudio(vid.videoId, 'a');
      } catch (e1) {
        try {
          tmpFile = await fetchAudio(vid.videoId, 'b');
        } catch (e2) {
          const sr = await axios.get(`${CASPER}/api/search?q=${encodeURIComponent(query)}`, { timeout: 30000 });
          const results = (sr.data && sr.data.results) || [];
          const alt = results.find((r) => r.id && r.id !== vid.videoId && titlesMatch(r.title, vid.title));
          if (!alt) throw e2;
          tmpFile = await fetchAudio(alt.id, 'c');
        }
      }

      const audioBuffer = fs.readFileSync(tmpFile);
      await conn.sendMessage(from, {
        audio: audioBuffer,
        mimetype: 'audio/mpeg',
        fileName: `${vid.title}.mp3`,
      }, { quoted: fakevCard });
    } catch (err) {
      console.error('[SPOTIFY] download failed:', err && err.message);
      return reply(menuCard(botName, 'SPOTIFY', [
        ['❌', 'Status', 'Download failed'],
        ['💡', 'Note', 'Please try again in a moment'],
      ]));
    } finally {
      if (tmpFile) { try { fs.unlinkSync(tmpFile); } catch (e) {} }
      inFlightUsers.delete(userKey);
      inFlightGlobal--;
    }
});
