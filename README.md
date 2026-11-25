# AHMED XMD

**AHMED XMD** is a multi-device, multi-session WhatsApp bot by **AHMED X**. One app hosts many users' bots at the same time — each user pairs their own number and gets a full bot with their own settings.

🌐 Website: https://ahmedxmd.com
🔗 Pair your number: https://ahmedxmd-final-c554da59203b.herokuapp.com

## Features

- **Multi-session** — up to 50 bots in a single app, sessions stored in a database so bots reconnect after a restart without re-pairing
- **Pairing code + QR** pairing from the web pair page
- **300+ commands** — downloaders, group management, fun, tools, media and more, all listed in the bot's own menu
- **Per-user settings** — every paired number has its own mode, prefix and feature toggles
- **Anti-delete / Anti-edit** — deleted and edited messages are recovered and reported to the owner's own chat
- **Group moderation** — anti-link, anti-group-mention and anti-status with delete / warn / kick modes
- **Sound stickers** — turn any video into a sticker with its voice in a single message
- **Telegram sticker packs** — import a whole Telegram pack to WhatsApp with one command
- **Presence controls** — always online, auto typing, auto recording, auto react and auto status view toggles
- **Channel tools** — auto-follow and auto-react for the AHMED X channels

## How to use

1. Open the pair page and enter your WhatsApp number
2. Enter the pairing code in WhatsApp (Linked devices), or scan the QR code
3. Your bot goes live on your number — send `.menu` to see every command

## Tech

- Node.js + Baileys (WhatsApp Web API)
- PostgreSQL session storage
- Deployed on Heroku

---

> Developed by **AHMED X** — https://ahmedxmd.com
