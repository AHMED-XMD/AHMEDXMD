// ============================================================
// AHMED XMD — plugins/ai.js
// ============================================================
// Batch-8 fix (2026-12-05): all three old upstreams were dead
// (lance-frank-asta 404, vapis.my.id unreachable, ryzendesu behind
// a JS challenge) AND the handlers called a `react` helper the
// dispatcher context never provides — the TypeError escaped the
// handlers' own try/catch, so users only saw the dispatcher's
// generic "Something went wrong" line. All three names now ride
// the X Casper AI routes our other working commands already use
// (apiz.xcasper.space/api/ai/<route>?query=), verified live:
// deepseek -> DeepSeek, llama -> Llama 4 Scout, gemini -> Gemini.
const { xmd } = require('../xmd');
const axios = require('axios');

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

const AI_BASE = 'https://apiz.xcasper.space/api/ai';

async function askAI(route, question) {
    const { data } = await axios.get(`${AI_BASE}/${route}`, {
        params: { query: question },
        timeout: 60000,
        headers: { 'User-Agent': 'AHMEDXMD/1.0 (WhatsApp bot)' }
    });
    if (!data || data.success !== true || !data.data || !data.data.reply) return null;
    return { answer: String(data.data.reply).trim(), model: data.data.model || '' };
}

function aiCommand({ pattern, alias, desc, react, title, route, example }) {
    xmd({
        pattern,
        alias,
        desc,
        category: "ai",
        react,
        filename: __filename
    },
    async (xmd, mek, m, { q, reply }) => {
        try {
            if (!q) {
                return reply(xmdBox(title, [
                    '│ ◦ 📌 *Usage:* ' + example,
                    '│ ◦ 💬 Ask anything and get an instant answer.'
                ]));
            }

            const res = await askAI(route, q).catch(() => null);
            if (!res || !res.answer) {
                return reply(xmdBox(title, [
                    '│ ◦ ❌ The AI service is not responding right now.',
                    '│ ◦ Please try again in a moment.'
                ]));
            }

            const lines = [];
            if (res.model) lines.push(`│ ◦ 🤖 *Model:* ${res.model}`);
            lines.push('│');
            for (const line of res.answer.split('\n')) lines.push(`│ ${line}`);
            return reply(xmdBox(title, lines));
        } catch (e) {
            console.error(`Error in ${pattern} command:`, e);
            return reply(xmdBox(title, [
                '│ ◦ ❌ The AI service is not responding right now.',
                '│ ◦ Please try again in a moment.'
            ]));
        }
    });
}

aiCommand({
    pattern: "ai",
    alias: ["bot", "dj", "gpt", "gpt4", "bing"],
    desc: "Chat with an AI model",
    react: "🤖",
    title: "AI",
    route: "llama",
    example: ".ai Hello"
});

aiCommand({
    pattern: "openai",
    alias: ["chatgpt", "gpt3", "open-gpt"],
    desc: "Chat with OpenAI",
    react: "🧠",
    title: "OPENAI",
    route: "gemini",
    example: ".openai Hello"
});

aiCommand({
    pattern: "deepseek",
    alias: ["deep", "seekai"],
    desc: "Chat with DeepSeek AI",
    react: "🧠",
    title: "DEEPSEEK AI",
    route: "deepseek",
    example: ".deepseek Hello"
});
