// ============================================================
// AHMED XMD — lib/groupevents.js
// ============================================================
// ============================================
// 📁 lib/groupevents.js - FIXED
// ============================================

// ========== FIX: Check if config exists ==========
const config = require('../config');
const { sms } = require('./msg');

// ========== FIX: Safely require ==========
let GroupEvents = {};

try {
    // Your group events logic here
    GroupEvents = async (conn, update) => {
        try {
            // Owner order 2026-11-27: the bot sends NO group announcements
            // on its own — the old global GROUP_WELCOME default fired
            // welcome/goodbye notes for strangers joining/leaving groups
            // all morning in a link group and got the bot removed.
            const { id, participants, action } = update;

            // Per-group toggles (owner order 2026-11-27): welcome/goodbye
            // fire ONLY in a group where they were turned on in THAT group
            // (.welcome on / .goodbye on). Default OFF in every group —
            // the global GROUP_WELCOME config no longer applies.
            let gs = null;
            try {
                const { getFacade } = require('./xmd-adapter');
                const num = String(conn.user?.id || '').split('@')[0].split(':')[0].replace(/\D/g, '');
                const facade = num ? getFacade(num) : null;
                gs = facade?.settings?.groups?.[id] || null;
            } catch (e) {}
            const welcomeOn = !!(gs && gs.welcome === true);
            const goodbyeOn = !!(gs && gs.goodbye === true);
            if (action === 'add' && !welcomeOn) return;
            if (action === 'remove' && !goodbyeOn) return;
            if ((action === 'promote' || action === 'demote') && !welcomeOn) return;
            
            if (!id || !participants) return;
            
            // Get group metadata
            let groupMetadata;
            try {
                groupMetadata = await conn.groupMetadata(id);
            } catch (e) {
                return;
            }
            
            // Get group admins
            const admins = groupMetadata.participants
                .filter(p => p.admin === 'admin' || p.admin === 'superadmin')
                .map(p => p.id);
            
            // Bot JID
            const botJid = conn.user.id.split(':')[0] + '@s.whatsapp.net';
            
            // Check if bot is admin
            const isBotAdmin = admins.includes(botJid);
            
            // Process each participant
            for (const participant of participants) {
                const userJid = participant.id || participant;
                
                if (action === 'add') {
                    // New member added — only when THIS group opted in.
                    if (welcomeOn) {
                        const welcomeMsg = config.WELCOME_MESSAGE || 'Welcome to the group!';
                        await conn.sendMessage(id, {
                            text: `┌─── ❖ *𝐖𝐄𝐋𝐂𝐎𝐌𝐄* ❖ ───┐\n│ 👋 @${userJid.split('@')[0]}\n│ 🏰 *${groupMetadata.subject || 'Group'}*\n│ ${welcomeMsg}\n└━━━━━━━━━━━━━━━━━━━━━━━━┘`,
                            mentions: [userJid]
                        });
                    }
                } else if (action === 'remove') {
                    // Member removed — only when THIS group opted in.
                    if (goodbyeOn) {
                        const goodbyeMsg = config.GOODBYE_MESSAGE || 'Goodbye!';
                        await conn.sendMessage(id, {
                            text: `┌─── ❖ *𝐆𝐎𝐎𝐃𝐁𝐘𝐄* ❖ ───┐\n│ 👋 @${userJid.split('@')[0]}\n│ ${goodbyeMsg}\n└━━━━━━━━━━━━━━━━━━━━━━━━┘`,
                            mentions: [userJid]
                        });
                    }
                } else if (action === 'promote') {
                    // Member promoted to admin
                    if (isBotAdmin) {
                        await conn.sendMessage(id, {
                            text: `@${userJid.split('@')[0]} is now an admin! 👑`,
                            mentions: [userJid]
                        });
                    }
                } else if (action === 'demote') {
                    // Member demoted from admin
                    if (isBotAdmin) {
                        await conn.sendMessage(id, {
                            text: `@${userJid.split('@')[0]} is no longer an admin.`,
                            mentions: [userJid]
                        });
                    }
                }
            }
            
        } catch (error) {
            console.error('[GroupEvents] Error:', error.message);
        }
    };
    
} catch (error) {
    console.error('[GroupEvents] Load error:', error.message);
    GroupEvents = async () => {};
}

module.exports = GroupEvents;
