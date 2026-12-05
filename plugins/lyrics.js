// ============================================================
// AHMED XMD — plugins/lyrics.js
// ============================================================
// ============================================
// LYRICS - AHMED XMD
// 👑 Developer: AHMED X
// Girl Power Mode: ON
// 📌 Category: Music
// ============================================

const axios = require('axios');
const { xmd } = require('../xmd');
const { fakevCard } = require('../lib/fakevCard');

// ============================================
// 🎨 AHMED XMD HOUSE STYLE (banner + section box + footer)
// ============================================
const XMD_BANNER = `┏━━━━━━━━━━━━━━━━━━┓\n┃ ✨ 𝗔𝗛𝗠𝗘𝗗 𝗫𝗠𝗗 ✨ ┃\n┗━━━━━━━━━━━━━━━━━━┛`;
const XMD_FOOTER = `> ᴅᴇᴠᴇʟᴏᴘᴇᴅ ʙʏ ᴀʜᴍᴇᴅ !`;
const _SC = { A: 'ᴀ', B: 'ʙ', C: 'ᴄ', D: 'ᴅ', E: 'ᴇ', F: 'ꜰ', G: 'ɢ', H: 'ʜ', I: 'ɪ', J: 'ᴊ', K: 'ᴋ', L: 'ʟ', M: 'ᴍ', N: 'ɴ', O: 'ᴏ', P: 'ᴘ', Q: 'ǫ', R: 'ʀ', S: 's', T: 'ᴛ', U: 'ᴜ', V: 'ᴠ', W: 'ᴡ', X: 'x', Y: 'ʏ', Z: 'ᴢ' };
function xmdBox(title, lines) {
    const t = String(title).normalize('NFKC').split('').map((c) => (/[a-z]/i.test(c) ? _SC[c.toUpperCase()] : c)).join('');
    return `${XMD_BANNER}\n┌──── *${t}* ────┐\n${lines.join('\n')}\n└──────────────┘\n${XMD_FOOTER}`;
}

// API Base URL
// Lyrics source: LRCLIB (free, no key) — the old discardapi provider is
// dead (503 Service Suspended, verified 2026-11-26).
async function fetchLyrics(query) {
    const { data } = await axios.get('https://lrclib.net/api/search', {
        params: { q: query },
        timeout: 15000,
        headers: { 'User-Agent': 'AHMEDXMD/1.0 (WhatsApp bot)' },
    });
    const hit = Array.isArray(data) ? data.find((r) => r && r.plainLyrics) : null;
    if (!hit) return null;
    return { artist: hit.artistName || 'Unknown Artist', title: hit.trackName || query, lyrics: hit.plainLyrics, image: null, url: null };
}

xmd({
    pattern: "lyrics",
    alias: ["lyric", "songlyrics", "getlyrics", "lirik", "songtext"],
    desc: "Get lyrics of a song with artist and image",
    category: "music",
    react: "",
    filename: __filename
},
async (xmd, mek, m, { from, reply, text }) => {
    try {
        // Check if song name provided
        if (!text) {
            return reply(xmdBox('LYRICS FINDER', [
                `│ ◦ 🎵 Find song lyrics`,
                `│ ◦ 👤 Artist included`,
                `│ ◦ ⚡ Fast & accurate`,
                `│`,
                `│ ◦ *Usage:* .lyrics <song name>`,
                `│ ◦ *Example:* .lyrics Blinding Lights`
            ]));
        }

        // Send processing reaction
        await xmd.sendMessage(from, {
            react: { text: "🎵", key: mek.key }
        });

        // ✅ STEP 1: Fetch lyrics from API
        const messageData = await fetchLyrics(text);
        if (!messageData?.lyrics) {
            return reply(`Sorry, I couldn't find any lyrics for "${text}".`);
        }

        const { artist, lyrics, image, title } = messageData;

        // ✅ STEP 2: Clean and format lyrics
        const maxChars = 4000;
        const lyricsOutput = lyrics.length > maxChars
            ? `${lyrics.slice(0, maxChars - 3)}...`
            : lyrics;

        // ✅ STEP 3: Create the house-style caption with details
        const lyricLines = lyricsOutput.split('\n').map((l) => `│ ${l}`.replace(/\s+$/, ''));
        const caption = xmdBox(title || 'Unknown Song', [
            `│ ◦ 👩‍🎤 *Artist:* ${artist || 'Unknown Artist'}`,
            `│`,
            ...lyricLines
        ]);

        // ✅ STEP 4: Send with image if available
        if (image) {
            await xmd.sendMessage(from, {
                image: { url: image },
                caption: caption
            }, { quoted: fakevCard });
        } else {
            // ✅ Send as text if no image
            await xmd.sendMessage(from, {
                text: caption
            }, { quoted: fakevCard });
        }

        // Success reaction
        await xmd.sendMessage(from, {
            react: { text: "", key: mek.key }
        });

    } catch (err) {
        console.error('Lyrics Command Error:', err);
        
        let errorMsg = `An error occurred while fetching lyrics for "${text}".`;
        
        if (err.code === 'ECONNABORTED' || err.message.includes('timeout')) {
            errorMsg = "⏳ API timeout. Please try again in a few seconds.";
        } else if (err.response?.status === 404) {
            errorMsg = `Song "${text}" not found. Please check the spelling.`;
        }
        
        reply(errorMsg);
        await xmd.sendMessage(from, {
            react: { text: "❌", key: mek.key }
        });
    }
});

// ============================================
// 🎀 LYRICS WITH QUICK REPLY
// ============================================
xmd({
    pattern: "lyricsshort",
    alias: ["lshort", "quicklyrics"],
    desc: "Get quick lyrics (short format)",
    category: "music",
    react: "🎀",
    filename: __filename
},
async (xmd, mek, m, { from, reply, text }) => {
    try {
        if (!text) {
            return reply(xmdBox('QUICK LYRICS', [
                '│ ◦ 📌 *Usage:* .lyricsshort <song name>',
                '│ ◦ 📌 *Example:* .lyricsshort Pasoori'
            ]));
        }

        await xmd.sendMessage(from, {
            react: { text: "🎵", key: mek.key }
        });

        const messageData = await fetchLyrics(text);
        if (!messageData?.lyrics) {
            return reply(`Sorry, I couldn't find any lyrics for "${text}".`);
        }

        const { artist, lyrics, image, title } = messageData;

        const maxChars = 2000;
        const lyricsOutput = lyrics.length > maxChars
            ? `${lyrics.slice(0, maxChars - 3)}...`
            : lyrics;

        const lyricLines = lyricsOutput.split('\n').map((l) => `│ ${l}`.replace(/\s+$/, ''));
        const caption = xmdBox(title || 'Unknown Song', [
            `│ ◦ 👩‍🎤 *Artist:* ${artist || 'Unknown Artist'}`,
            '│',
            ...lyricLines
        ]);

        if (image) {
            await xmd.sendMessage(from, {
                image: { url: image },
                caption: caption
            }, { quoted: fakevCard });
        } else {
            await xmd.sendMessage(from, {
                text: caption
            }, { quoted: fakevCard });
        }

        await xmd.sendMessage(from, {
            react: { text: "", key: mek.key }
        });

    } catch (err) {
        console.error('Quick Lyrics Error:', err);
        reply('❌ Something went wrong while fetching the lyrics. Please try again.');
    }
});

// ============================================
// 👑 SAVE LYRICS AS DOCUMENT
// ============================================
xmd({
    pattern: "lyricsdoc",
    alias: ["lyrdoc", "savelyrics"],
    desc: "Save lyrics as text file",
    category: "music",
    react: "👑",
    filename: __filename
},
async (xmd, mek, m, { from, reply, text }) => {
    try {
        if (!text) {
            return reply(xmdBox('LYRICS DOC', [
                '│ ◦ 📌 *Usage:* .lyricsdoc <song name>',
                '│ ◦ 📌 *Example:* .lyricsdoc Pasoori'
            ]));
        }

        await xmd.sendMessage(from, {
            react: { text: "📄", key: mek.key }
        });

        const messageData = await fetchLyrics(text);
        if (!messageData?.lyrics) {
            return reply(`Sorry, I couldn't find any lyrics for "${text}".`);
        }

        const { artist, lyrics, title } = messageData;

        const docContent = `
LYRICS - ${title || 'Unknown Song'}
👩‍🎤 Artist: ${artist || 'Unknown Artist'}
📅 Date: ${new Date().toLocaleDateString()}

━━━━━━━━━━━━━━━━━━━━━━━━━━

${lyrics}

━━━━━━━━━━━━━━━━━━━━━━━━━━

 Powered by AHMED XMD
👑 Developer: AHMED X
        `.trim();

        const caption = xmdBox('LYRICS SAVED', [
            `│ ◦ 🎵 *Song:* ${title || 'Unknown Song'}`,
            `│ ◦ 👩‍🎤 *Artist:* ${artist || 'Unknown Artist'}`,
            '│ ◦ 📄 *Saved as:* Document'
        ]);

        await xmd.sendMessage(from, {
            document: Buffer.from(docContent, 'utf-8'),
            mimetype: 'text/plain',
            fileName: `Lyrics_${title || 'song'}_${Date.now()}.txt`,
            caption: caption
        }, { quoted: fakevCard });

        await xmd.sendMessage(from, {
            react: { text: "", key: mek.key }
        });

    } catch (err) {
        console.error('Lyrics Doc Error:', err);
        reply('❌ Something went wrong while saving the lyrics. Please try again.');
    }
});
