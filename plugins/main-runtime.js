// ============================================================
// AHMED XMD — plugins/main-runtime.js
// ============================================================
// ============================================
// 🕐 AHMED XMD - RUNTIME WITH BUTTONS
// 👑 Developer: AHMED X
// 🔥 EXACT SAME STYLE AS MENU
// Interactive Buttons + Single Select
// ============================================

const { xmd, commands } = require('../xmd');
const { sendInteractiveMessage } = require('gifted-btns');
const moment = require('moment-timezone');
const config = require('../config');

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

// ============================================
// 📌 HELPERS
// ============================================
function formatUptime(seconds) {
    const d = Math.floor(seconds / (3600 * 24));
    const h = Math.floor((seconds % (3600 * 24)) / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = Math.floor(seconds % 60);
    return `${d}d ${h}h ${m}m ${s}s`;
}

function getGreeting() {
    const time = moment().tz('Asia/Karachi').format('HH:mm:ss');
    if (time < '05:00:00') return 'ɢᴏᴏᴅ ɴɪɢʜᴛ 🌌';
    if (time < '12:00:00') return 'ɢᴏᴏᴅ ᴍᴏʀɴɪɴɢ 🌄';
    if (time < '15:00:00') return 'ɢᴏᴏᴅ ᴀғᴛᴇʀɴᴏᴏɴ 🌅';
    if (time < '18:00:00') return 'ɢᴏᴏᴅ ᴇᴠᴇɴɪɴɢ 🌃';
    if (time < '20:00:00') return 'ɢᴏᴏᴅ ᴇᴠᴇɴɪɴɢ 🌃';
    return 'ɢᴏᴏᴅ ɴɪɢʜᴛ 🌌';
}

// ============================================
// 🕐 RUNTIME COMMAND - WITH GIFTED-BTNS
// ============================================
xmd({
    pattern: "runtime",
    alias: ["uptime", "alive", "status", "botinfo", "ping"],
    desc: "🕐 Check bot runtime and status with buttons",
    category: "main",
    react: "🕐",
    filename: __filename
}, async (xmd, mek, m, { from, reply, pushname }) => {
    try {
        // ── Reactions ──────────────────────────────────────────
        const reactions = ['⏳', '🔄', '✅'];
        for (const emoji of reactions) {
            await xmd.sendMessage(from, { react: { text: emoji, key: mek.key } }).catch(() => {});
            await new Promise(resolve => setTimeout(resolve, 200));
        }

        // ── Stats ──────────────────────────────────────────────
        const totalCommands = commands ? commands.length : 0;
        const uptime = formatUptime(process.uptime());
        const memory = (process.memoryUsage().heapUsed / 1024 / 1024).toFixed(2);
        const botName = config.BOT_NAME || "AHMED XMD";
        const ownerName = config.OWNER_NAME || "AHMED X ";
        const prefix = config.PREFIX || ".";
        const pushName = pushname || 'User';
        const pakTime = moment().tz('Asia/Karachi').format('hh:mm:ss A');
        const pakDate = moment().tz('Asia/Karachi').format('DD/MM/YYYY');
        const greeting = getGreeting();

        // ── Build Text ─────────────────────────────────────────
        const text = `${xmdBox('RUNTIME', [
            `│ ◦ 👤 *User:* ${pushName}`,
            `│ ◦ 👑 *Owner:* ${ownerName}`,
            `│ ◦ ⏰ *Time:* ${pakTime}`,
            `│ ◦ 📅 *Date:* ${pakDate}`,
            `│ ◦ ⏳ *Uptime:* ${uptime}`,
            `│ ◦ 📊 *Commands:* ${totalCommands}`,
            `│ ◦ 💾 *Memory:* ${memory} MB`,
            `│ ◦ 🔧 *Prefix:* ${prefix}`,
            `│ ◦ 🌟 ${greeting}`
        ])}

 *Tap a button below for quick actions*`;

        // ── Context Info ───────────────────────────────────────
        const contextInfo = {
            mentionedJid: [m.sender]
        };

        // ── SEND WITH GIFTED-BTNS ─────────────────────────────
        await sendInteractiveMessage(xmd, from, {
            text: text,
            footer: ` ${botName} | ${uptime}`,
            interactiveButtons: [
                {
                    name: 'single_select',
                    buttonParamsJson: JSON.stringify({
                        title: '🔖 ᴛᴀᴘ ᴛᴏ ᴏᴘᴇɴ ᴍᴇɴᴜ 💻',
                        sections: [{
                            title: '📌 Qᴜɪᴄᴋ Aᴄᴛɪᴏɴs',
                            highlight_label: '🔍 sᴇʟᴇᴄᴛ',
                            rows: [
                                {
                                    title: '📜 ᴏᴘᴇɴ ᴍᴇɴᴜ',
                                    description: 'View all commands with categories',
                                    id: 'menu'
                                },
                                {
                                    title: '🕐 ʀᴇғʀᴇsʜ sᴛᴀᴛᴜs',
                                    description: 'Update runtime information',
                                    id: 'runtime'
                                },
                                {
                                    title: '👑 ᴏᴡɴᴇʀ ɪɴғᴏ',
                                    description: 'Contact bot owner',
                                    id: 'owner'
                                },
                                {
                                    title: '🚀 ᴘɪɴɢ',
                                    description: 'Check bot latency',
                                    id: 'ping'
                                }
                            ]
                        }]
                    })
                },
                // ── Quick Reply Buttons ──────────────────────────
                {
                    name: 'quick_reply',
                    buttonParamsJson: JSON.stringify({
                        display_text: '🚀 Ping',
                        id: `${prefix}ping`
                    })
                },
                {
                    name: 'quick_reply',
                    buttonParamsJson: JSON.stringify({
                        display_text: '👑 Owner',
                        id: `${prefix}owner`
                    })
                },
                {
                    name: 'quick_reply',
                    buttonParamsJson: JSON.stringify({
                        display_text: '📜 Menu',
                        id: `${prefix}menu`
                    })
                },
                {
                    name: 'quick_reply',
                    buttonParamsJson: JSON.stringify({
                        display_text: '🕐 Refresh',
                        id: `${prefix}runtime`
                    })
                },
                // ── URL Buttons ──────────────────────────
                {
                    name: 'cta_url',
                    buttonParamsJson: JSON.stringify({
                        display_text: '🄶🅁🄾🅄🄿',
                        url: config.GROUP_LINK || 'https://chat.whatsapp.com/IVh7TBHhueX64Gz4TAOdVM'
                    })
                },
                {
                    name: 'cta_url',
                    buttonParamsJson: JSON.stringify({
                        display_text: '🄲🄷🄰🄽🄽🄴🄻',
                        url: config.CHANNEL_LINK || 'https://whatsapp.com/channel/0029VbBm71D2975HgGcaZ53W'
                    })
                },
                {
                    name: 'cta_url',
                    buttonParamsJson: JSON.stringify({
                        display_text: '👑 🄾🅆🄽🄴🅁',
                        url: config.OWNER_LINK || 'https://wa.me/923714628395'
                    })
                }
            ]
        });

        // ── LISTENER FOR SINGLE SELECT ─────────────────────────
        const menuHandler = async (update) => {
            const incoming = update.messages?.[0];
            if (!incoming?.message || incoming.key.remoteJid !== from) return;

            const msg = incoming.message;
            let selectedId = null;

            if (msg.listResponseMessage?.singleSelectReply?.selectedRowId) {
                selectedId = msg.listResponseMessage.singleSelectReply.selectedRowId;
            }

            if (!selectedId) return;

            xmd.ev.off("messages.upsert", menuHandler);

            if (selectedId === 'menu') {
                await xmd.sendMessage(from, {
                    text: `📜 *Opening Menu...*\n\nType \`${prefix}menu\` to see full menu.`
                }, { quoted: incoming });
            } else if (selectedId === 'runtime') {
                await xmd.sendMessage(from, {
                    text: `🕐 *Refreshing...*\n\n⏳ Uptime: ${uptime}\n🕰️ Time: ${pakTime}\n📅 Date: ${pakDate}`
                }, { quoted: incoming });
            } else if (selectedId === 'owner') {
                await xmd.sendMessage(from, {
                    text: `👑 *Owner Info*\n\n📱 Number: 923714628395\n Name: AHMED X`
                }, { quoted: incoming });
            } else if (selectedId === 'ping') {
                const start = Date.now();
                await xmd.sendMessage(from, { text: '🏓 Pinging...' }, { quoted: incoming });
                const latency = Date.now() - start;
                await xmd.sendMessage(from, {
                    text: `🏓 *Pong!*\n\n⚡ Latency: ${latency}ms\n⏱️ Uptime: ${uptime}`
                }, { quoted: incoming });
            }
        };

        xmd.ev.on("messages.upsert", menuHandler);
        setTimeout(() => xmd.ev.off("messages.upsert", menuHandler), 60000);

        // ── Reaction ───────────────────────────────────────────
        await xmd.sendMessage(from, { react: { text: '', key: mek.key } });

    } catch (error) {
        console.error('🕐 Runtime Error:', error);
        
        // ── Fallback: Simple message ──────────────────────────
        try {
            const uptime = formatUptime(process.uptime());
            const pakTime = moment().tz('Asia/Karachi').format('hh:mm:ss A');
            const botName = config.BOT_NAME || "AHMED XMD ";
            
            const fallbackText = xmdBox('RUNTIME', [
                `│ ◦ ⏳ *Uptime:* ${uptime}`,
                `│ ◦ 🕰️ *Time:* ${pakTime}`,
                `│ ◦ 📊 *Commands:* ${commands ? commands.length : 0}`,
                `│ ◦ 📌 *Prefix:* ${config.PREFIX || '.'}`
            ]);
            await reply(fallbackText);
        } catch (fallbackError) {
            await reply(`🕐 Could not load the bot status right now. Please try again.`);
        }
    }
});

console.log('🕐 AHMED XMD - Runtime with Gifted Buttons Loaded!');
