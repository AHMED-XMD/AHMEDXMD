// ============================================================
// AHMED XMD — plugins/audio-editor.js
// ============================================================
// ============================================
// AUDIO EFFECTS - AHMED XMD (FULLY FIXED)
// 👑 Developer: AHMED X
// ============================================

const { fakevCard } = require('../lib/fakevCard');
const { xmd } = require('../xmd');
const audioEditor = require('../data/audioeditor');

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
function failBox(title) {
    return xmdBox(title, [
        '│ ◦ ❌ Something went wrong while running that command.',
        '│ ◦ Please try again in a moment.'
    ]);
}

async function handleAudioEffect(client, mek, m, { from, reply, effect, emoji, name }) {
    try {
        // ── FIXED: Multiple ways to check quoted ──
        const quotedMsg = mek.quoted || m?.quoted || mek.message?.extendedTextMessage?.contextInfo?.quotedMessage;
        
        if (!quotedMsg) {
            return reply(xmdBox(`${name} EFFECT`, [
                '│ ◦ 📌 *Usage:* Reply to an audio/video message with:',
                `│ ◦ \`.${effect}\``
            ]));
        }

        // ── FIXED: Get mtype ──
        let mtype = quotedMsg.type || quotedMsg.mtype || '';
        
        // Check if quoted message is audio or video
        const isAudio = mtype === 'audio' || 
                       quotedMsg?.msg?.mimetype?.includes('audio') ||
                       quotedMsg?.audioMessage ||
                       quotedMsg?.mimetype?.includes('audio');
        
        const isVideo = mtype === 'video' || 
                       quotedMsg?.msg?.mimetype?.includes('video') ||
                       quotedMsg?.videoMessage ||
                       quotedMsg?.mimetype?.includes('video');

        if (!isAudio && !isVideo) {
            return reply(xmdBox(`${name} EFFECT`, [
                '│ ◦ ❌ Please reply to an *audio* or *video* message.',
                `│ ◦ 📌 *Usage:* reply to audio/video with \`.${effect}\``
            ]));
        }

        // ── Download ──
        let buffer;
        try {
            if (typeof quotedMsg.download === 'function') {
                buffer = await quotedMsg.download();
            } else if (mek.quoted && typeof mek.quoted.download === 'function') {
                buffer = await mek.quoted.download();
            } else {
                // Try to download from quotedMessage
                const qMsg = mek.message?.extendedTextMessage?.contextInfo?.quotedMessage;
                if (qMsg) {
                    const msgType = qMsg.audioMessage ? 'audio' : 
                                   qMsg.videoMessage ? 'video' : null;
                    if (msgType) {
                        const stream = await downloadContentFromMessage(
                            qMsg.audioMessage || qMsg.videoMessage, 
                            msgType
                        );
                        let buf = Buffer.from([]);
                        for await (const chunk of stream) {
                            buf = Buffer.concat([buf, chunk]);
                        }
                        buffer = buf;
                    }
                }
            }
        } catch (e) {
            console.error('[Download] Error:', e.message);
            return reply('❌ Failed to download that media. Please try again.');
        }

        if (!buffer || buffer.length === 0) {
            return reply('❌ Failed to download media. Please try again.');
        }

        // ── Send processing reaction ──
        await client.sendMessage(from, { react: { text: '⏳', key: mek.key } });

        const ext = isVideo ? 'mp4' : 'mp3';
        const audio = await audioEditor[effect](buffer, ext);

        const caption = xmdBox(`${name} EFFECT`, [
            `│ ◦ ${emoji} *Effect:* Applied`,
            '│ ◦ 🎵 *Audio:* Processed'
        ]);

        await client.sendMessage(from, {
            audio: audio,
            mimetype: 'audio/mpeg',
            caption: caption
        }, { quoted: fakevCard });

        await client.sendMessage(from, { react: { text: '', key: mek.key } });

    } catch (error) {
        console.error(`${name} effect error:`, error);
        reply(failBox(`${name} EFFECT`));
        await client.sendMessage(from, { react: { text: '❌', key: mek.key } });
    }
}

// ============================================
// 🗣️ DEEP EFFECT
// ============================================
xmd({
    pattern: 'deep',
    alias: ['deeper', 'bassvoice'],
    desc: 'Make audio sound deeper',
    category: 'audio',
    react: '🗣️',
    filename: __filename
}, async (client, mek, m, { from, reply }) => {
    await handleAudioEffect(client, mek, m, { from, reply, effect: 'deep', emoji: '🗣️', name: 'Deep' });
});

// ── All other effects (same pattern) ──
xmd({
    pattern: 'smooth',
    alias: ['smoothvoice', 'soft'],
    desc: 'Smooth out audio',
    category: 'audio',
    react: '🌀',
    filename: __filename
}, async (client, mek, m, { from, reply }) => {
    await handleAudioEffect(client, mek, m, { from, reply, effect: 'smooth', emoji: '🌀', name: 'Smooth' });
});

xmd({
    pattern: 'fat',
    alias: ['bassy', 'heavybass'],
    desc: 'Make audio sound fat/bassy',
    category: 'audio',
    react: '🍔',
    filename: __filename
}, async (client, mek, m, { from, reply }) => {
    await handleAudioEffect(client, mek, m, { from, reply, effect: 'fat', emoji: '🍔', name: 'Fat Bass' });
});

xmd({
    pattern: 'tupai',
    alias: ['squirrel', 'chipmunk2'],
    desc: 'Special tupai effect',
    category: 'audio',
    react: '🐿️',
    filename: __filename
}, async (client, mek, m, { from, reply }) => {
    await handleAudioEffect(client, mek, m, { from, reply, effect: 'tupai', emoji: '🐿️', name: 'Tupai' });
});

xmd({
    pattern: 'blown',
    alias: ['blownout', 'distort'],
    desc: 'Make audio sound blown out',
    category: 'audio',
    react: '💥',
    filename: __filename
}, async (client, mek, m, { from, reply }) => {
    await handleAudioEffect(client, mek, m, { from, reply, effect: 'blown', emoji: '💥', name: 'Blown' });
});

xmd({
    pattern: 'radio',
    alias: ['oldradio', 'vintage'],
    desc: 'Make audio sound like old radio',
    category: 'audio',
    react: '📻',
    filename: __filename
}, async (client, mek, m, { from, reply }) => {
    await handleAudioEffect(client, mek, m, { from, reply, effect: 'radio', emoji: '📻', name: 'Radio' });
});

xmd({
    pattern: 'robot',
    alias: ['robotic', 'cyborg'],
    desc: 'Make audio sound robotic',
    category: 'audio',
    react: '🤖',
    filename: __filename
}, async (client, mek, m, { from, reply }) => {
    await handleAudioEffect(client, mek, m, { from, reply, effect: 'robot', emoji: '🤖', name: 'Robot' });
});

xmd({
    pattern: 'chipmunk',
    alias: ['highpitch', 'helium'],
    desc: 'Make audio sound high-pitched',
    category: 'audio',
    react: '🐿️',
    filename: __filename
}, async (client, mek, m, { from, reply }) => {
    await handleAudioEffect(client, mek, m, { from, reply, effect: 'chipmunk', emoji: '🐿️', name: 'Chipmunk' });
});

xmd({
    pattern: 'nightcore',
    alias: ['night'],
    desc: 'Apply nightcore effect',
    category: 'audio',
    react: '🎶',
    filename: __filename
}, async (client, mek, m, { from, reply }) => {
    await handleAudioEffect(client, mek, m, { from, reply, effect: 'nightcore', emoji: '🎶', name: 'Nightcore' });
});

xmd({
    pattern: 'earrape',
    alias: ['maxvolume', 'loud'],
    desc: 'Max volume (use with caution)',
    category: 'audio',
    react: '📢',
    filename: __filename
}, async (client, mek, m, { from, reply }) => {
    await handleAudioEffect(client, mek, m, { from, reply, effect: 'earrape', emoji: '📢', name: 'Earrape' });
});

xmd({
    pattern: 'bass',
    alias: ['bassboost', 'boost'],
    desc: 'Add heavy bass boost to audio',
    category: 'audio',
    react: '🔊',
    filename: __filename
}, async (client, mek, m, { from, reply }) => {
    await handleAudioEffect(client, mek, m, { from, reply, effect: 'bass', emoji: '🔊', name: 'Bass Boost' });
});

xmd({
    pattern: 'reverse',
    alias: ['backwards', 'rev'],
    desc: 'Reverse audio',
    category: 'audio',
    react: '⏪',
    filename: __filename
}, async (client, mek, m, { from, reply }) => {
    await handleAudioEffect(client, mek, m, { from, reply, effect: 'reverse', emoji: '⏪', name: 'Reverse' });
});

xmd({
    pattern: 'slow',
    alias: ['slowdown', 'slomo'],
    desc: 'Slow down audio',
    category: 'audio',
    react: '🐌',
    filename: __filename
}, async (client, mek, m, { from, reply }) => {
    await handleAudioEffect(client, mek, m, { from, reply, effect: 'slow', emoji: '🐌', name: 'Slow' });
});

xmd({
    pattern: 'fast',
    alias: ['speedup', 'faster'],
    desc: 'Speed up audio',
    category: 'audio',
    react: '⚡',
    filename: __filename
}, async (client, mek, m, { from, reply }) => {
    await handleAudioEffect(client, mek, m, { from, reply, effect: 'fast', emoji: '⚡', name: 'Fast' });
});

xmd({
    pattern: 'baby',
    alias: ['babyvoice', 'child'],
    desc: 'Make audio sound like a baby',
    category: 'audio',
    react: '👶',
    filename: __filename
}, async (client, mek, m, { from, reply }) => {
    await handleAudioEffect(client, mek, m, { from, reply, effect: 'baby', emoji: '👶', name: 'Baby' });
});

xmd({
    pattern: 'demon',
    alias: ['demonic', 'devil'],
    desc: 'Make audio sound demonic',
    category: 'audio',
    react: '👹',
    filename: __filename
}, async (client, mek, m, { from, reply }) => {
    await handleAudioEffect(client, mek, m, { from, reply, effect: 'demon', emoji: '👹', name: 'Demon' });
});

// ============================================
// 🎵 EFFECTS LIST COMMAND
// ============================================
xmd({
    pattern: 'audioeffects',
    alias: ['effects', 'audiofx', 'fxlist'],
    desc: 'Show all audio effects',
    category: 'audio',
    react: '🎵',
    filename: __filename
}, async (client, mek, m, { from, reply }) => {
    const effectsList = xmdBox('AUDIO EFFECTS', [
        '│ ◦ 🗣️ *.deep* - Deep Voice',
        '│ ◦ 🌀 *.smooth* - Smooth',
        '│ ◦ 🍔 *.fat* - Fat Bass',
        '│ ◦ 🐿️ *.tupai* - Tupai',
        '│ ◦ 💥 *.blown* - Blown Out',
        '│ ◦ 📻 *.radio* - Old Radio',
        '│ ◦ 🤖 *.robot* - Robotic',
        '│ ◦ 🐿️ *.chipmunk* - High Pitch',
        '│ ◦ 🎶 *.nightcore* - Nightcore',
        '│ ◦ 📢 *.earrape* - Max Volume',
        '│ ◦ 🔊 *.bass* - Bass Boost',
        '│ ◦ ⏪ *.reverse* - Reverse',
        '│ ◦ 🐌 *.slow* - Slow Down',
        '│ ◦ ⚡ *.fast* - Speed Up',
        '│ ◦ 👶 *.baby* - Baby Voice',
        '│ ◦ 👹 *.demon* - Demonic',
        '│',
        '│ ◦ 📌 *Usage:* Reply to audio/video with `.effect`'
    ]);
    reply(effectsList);
});
