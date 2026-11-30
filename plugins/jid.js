// ============================================================
// AHMED XMD — plugins/jid.js
// ============================================================
// ============================================
// JID - AHMED XMD
// 👑 Developer: AHMED X
// Girl Power Mode: ON
// ============================================

const { xmd } = require('../xmd');

xmd({
    pattern: "jid",
    alias: ["id", "chatid", "gjid"],
    desc: "Get full JID of current chat (Owner Only)",
    category: "owner",
    react: "",
    filename: __filename
}, async (xmd, mek, m, { from, isGroup, isOwner, isCreator, reply, sender }) => {
    try {
        if (!isOwner && !isCreator) {
            return reply(`🔒 This command is for the bot owner only.`);
        }

        if (isGroup) {
            return reply(`👥 *Group JID:*\n\`\`\`${from}\`\`\``);
        } else {
            return reply(`👤 *User JID:*\n\`\`\`${sender}\`\`\``);
        }

    } catch (e) {
        console.error("JID Error:", e);
        reply(`⚠️ Error: ${e.message}`);
    }
});

console.log('AHMED XMD - JID plugin loaded!');
