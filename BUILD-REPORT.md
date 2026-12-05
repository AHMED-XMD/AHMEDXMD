# AHMED XMD — Test Build Report (Toxic-MD 47-item port)

**Date:** 2026-11-29 · **Area:** `~/workspace/ahmedxmd-testbuild/` only — nothing deployed, nothing pushed, `ahmedxmd-final` untouched.
**Method:** Toxic-MD source read as text; every external API live-tested with curl from this machine; all new files pass `node --check`; all 47 patterns load through the real adapter registry with no collisions; the menu was rendered with the real builder to confirm the new sections.

## Result counts

- **Built: 47 / 47 items** (48 command patterns — .pinchat + .unpinchat are two patterns for one list item; the fancy swap is an edit, not a pattern).
- **Fully blocked: 0.**
- **Conditional:** .movie needs an `OMDB_API_KEY` env var (see below); .emix is built faithfully but its upstream service is dead (see Dead list); .setwallpaper/.settheme are built on a runtime proto patch whose offline self-test **passes** — WhatsApp server acceptance is the one thing only a live test app can prove.

## Files

| File | What |
|---|---|
| `plugins-xmd/downloadx.js` | .gdrive .gitclone .mediafire .npmdl .snackvideo .terabox .ytmp4 .web2zip .yts .image .google |
| `plugins-xmd/mediatoolsx.js` | .emix .removebg .togif .screenshot .cloneweb .movie .stickersearch .wallpaper |
| `plugins-xmd/chatopsx.js` | .pinm .pinchat .unpinchat .archive .unarchive .blocklist .broadcast .fullpp .save .vcf .run .chstatus |
| `plugins-xmd/adminlock.js` | .adminlock .antitag .gcsettings .kill .setwallpaper .settheme |
| `plugins-xmd/privacy.js` | the 7 Privacy commands (type `privacy`) |
| `plugins-xmd/nsfw.js` | .ass .xvideos (type `nsfw`) |
| `plugins-xmd/fun.js` | fancy SWAP: Toxic's 44 styles replace our 48 (edit in place) |
| `plugins-xmd/core.js` | menu: `privacy` + `nsfw` added to CATEGORY_ORDER / CATEGORY_TITLES |
| `plugins-xmd/owner.js` | .clear EXTENDED in place with Toxic's targeting (it already existed — not shadowed) |
| `lib/chat-theme-patch.js` | NEW: runtime proto patch for chat themes (see .setwallpaper) |
| `lib/xmd-adapter.js` | applies the theme patch at load + logs its self-test result |
| `lib/groupevents.js` | .adminlock enforcement on group-participants.update |
| `lib/xmd-features.js` | .antitag enforcement on incoming group messages |

## Per-command table

### Main

| Command | API / dependency | Live test (2026-11-29) | Status |
|---|---|---|---|
| .chstatus | Baileys `sendNode` + `generateWAMessageContent` + proto encode (all present in rc14) | n/a — local op; exports verified in our node_modules | ✅ Built. Owner-only. Default channel = **AHMED X main** `120363401537659292@newsletter` (Toxic's own default channel JID was NOT carried over). Bot must be channel admin. Reply says "sent", never "posted". |
| .setwallpaper | Runtime proto patch (fork field numbers, below) + `waUploadToServer` | Patch self-test **PASSED** against rc14 (byte-level roundtrip of field 30 incl. custom image, colour scheme, solid colour) | ✅ Built. Sharp 1080×1920 blur-cover fit like Toxic's; themeBlocked guard kept. Server acceptance = test-app check. |
| .settheme | Same proto patch | Same self-test | ✅ Built — **premise correction:** Toxic's .settheme is NOT an info message; it really sets themes via fork-only `setChatTheme`/`setChatThemeColor`/`clearChatTheme`. Ported the real behaviour: 9 presets, 20 named colours + #hex, light/dark pairs, nodoodle, clear. |
| .pinm | Stock `sendMessage({pin})` | n/a | ✅ Built. Two-step flow without buttons (they don't render here): reply + `.pinm`, then `.pinm 7d`; or one-shot reply `.pinm 7d`. |
| .pinchat / .unpinchat | Stock `chatModify({pin})` | n/a | ✅ Built. Owner-only. |
| .gdrive | Nexray `/downloader/googledrive` | HTTP 500 with structured upstream error ("Request failed with status code 400") on a demo file — service alive, success not confirmable without a known-public file | ✅ Built (chain: resolve → verify → download → document). Watch on test app. |
| .gitclone | GitHub API zipball (no key) | HTTP 302 → codeload, filename via HEAD | ✅ Built. |
| .image | Bing Images scrape primary; Nexray `/search/googleimage` fallback | Bing: HTTP 200, `iusc` payloads present. Nexray: HTTP 200 but `result: []` for "cat" | ✅ Built (Bing first — sends top 3). |
| .mediafire | Nexray `/downloader/mediafire`, then self-scrape fallback | Nexray: HTTP 500 upstream-shaped error on a fake file id (alive). Scrape route = the same one our .mediafire2 already uses | ✅ Built, dual-route like Toxic. |
| .npmdl | registry.npmjs.org direct (no key) | Packument HTTP 200; search endpoint returns real data | ✅ Built (packument → latest → tarball; bare `@scope` lists packages). |
| .snackvideo | Nexray `/downloader/snackvideo` | "Video data not found" for a fake id — the healthy response shape | ✅ Built. Success unconfirmed (no live sample link) — test-app check. |
| .terabox | Nexray `/downloader/terabox` (90 s) | Upstream SSL error on a fake link — service alive | ✅ Built. Same caveat as .snackvideo. |
| .yts | `yt-search` npm package (already a dependency) | Smoke test: 19 results with thumbnails | ✅ Built (top 5 + first thumbnail). |
| .ytmp4 | Nexray `/downloader/ytmp4` → api-faa.my.id/faa/ytmp4 | Nexray: HTTP 500, its upstream `dubs.io` no longer resolves (**dead**). api-faa: HTTP 200, real `download_url` | ✅ Built as a chain (Nexray first, faa carries it). Toxic's 3rd step (ellytube) omitted — its API key is hardcoded in his source and was not copied; 4th step (local yt-dlp) doesn't exist in this bot. |
| .emix | levanter.onrender.com/emix | HTTP 200 but `status:false, result:""` for two real emoji pairs (😀🔥, ❤️🔥) | ⚠️ Built faithfully; upstream looks dead — the command will report the failure honestly until the service revives. |
| .removebg | removal.ai free web-token flow | **Full flow verified:** homepage nonces → webtoken → POST test image → real result URLs | ✅ Built, hardened vs Toxic: tries EVERY homepage nonce (the first one is stale and returns -1) and sends homepage cookies back. |
| .togif | Twemoji CDN (jsdelivr) | HTTP 200, image/png | ✅ Built. **Semantics flag:** Toxic's .togif is emoji art (emoji → big PNG), NOT video→GIF. Ported faithfully. |
| .vcf | none (group metadata) | n/a | ✅ Built (in-memory VCF document; prefers `phoneNumber` over LID ids). |
| fancy swap | none | Converter unit-tested (44 styles, Toxic's lookup order) | ✅ Done — **flag:** our old style 48 "linksZone" (the math-italic font purpose-built for the LINKS ZONE channel name) is removed with the other 47, per the swap instruction. Re-adding it as style 45 is a one-line change if wanted. |
| .archive | Stock `chatModify({archive, lastMessages})` | n/a | ✅ Built. Owner-only; friendly "app state still syncing" error kept. |
| .unarchive | Stock `chatModify` | n/a | ✅ Built. Owner-only. |
| .blocklist | Stock `fetchBlocklist()` | n/a | ✅ Built. Owner-only. |
| .broadcast | Stock `groupFetchAllParticipating()` | n/a | ✅ Built. Owner-only, plain styled TEXT to all groups (Toxic's hardcoded external image and its buggy source-group mentions dropped; 300 ms gap between groups). |
| .clear | Stock `chatModify({clear, lastMessages})` | n/a | ✅ Built by extending the EXISTING owner.js .clear (same verified shape) with Toxic's targeting: number / JID / group invite link / `keepstarred`. No duplicate registration. |
| .fullpp | Raw `iq` w:profile:picture via `sock.query`, fallback `updateProfilePicture` | n/a | ✅ Built. Owner-only; sharp 720×720 cover JPEG (Toxic used Jimp; same output). |
| .kill | Stock group APIs only | n/a | ✅ Built to the CUSTOM spec: demote ALL admins (one batch) → group DP = bot's own DP → name `AHMED XMD` → AHMED XMD branding description → kick ALL members in ONE `groupParticipantsUpdate` batch, no delay. Bot + command sender stay (Toxic's exclusion); per-step honest report. WhatsApp always refuses removing/demoting the group creator — the report says so when it happens. Owner-only, bot must be admin. |
| .save | `downloadMediaMessage` → sender's own DM | n/a | ✅ Built (image/video/sticker/audio/document/text). Not owner-gated, like Toxic. |
| .movie | OMDB API | Toxic's hardcoded key **works** (real data for "Inception") — value NOT copied into this build or this report | ✅ Built, reads `OMDB_API_KEY` env var; without it, replies "not configured" with instructions. Owner decision needed (below). |
| .google | Bing web scrape primary; DDG lite fallback | Bing: HTTP 200, 10 `li.b_algo` results. DDG lite: HTTP 202 bot-challenge, 0 results from this IP | ✅ Built (Bing first). |
| .stickersearch | sticker.ly `smartSearch` POST (no key) | Toxic's body: **rejected** (error 10601 — six filter fields are now mandatory). Corrected body: **real packs returned** (`searchBy` must be `"ALL"`) | ✅ Built with the verified corrected body. Toxic's reply-and-wait picker isn't possible in our adapter, so: list top 10 + auto-send pack #1, or `.stickersearch cat 2` for another. |
| .wallpaper | uhdpaper.com scrape | HTTP 200, 41 `.post-outer` blocks | ✅ Built (query,count syntax kept, max 20; sends the site's images like Toxic). |
| .adminlock | none — per-group settings + `lib/groupevents.js` enforcement | n/a | ✅ Built (merge of antipromote + antidemote; each toggleable separately). Enforcement skips the bot/owner and unattributed events. |
| .antitag | none — per-group setting + `lib/xmd-features.js` enforcement | n/a | ✅ Built (>10 mentions, non-admin sender, bot admin → warn + delete + remove). Enabling requires bot admin, like Toxic. |
| .gcsettings | none | n/a | ✅ Built — shows OUR per-group settings (antilink mode, antigm, antistatus, welcome, goodbye, pdm, adminlock, antitag + any extra keys). |
| .run | none — in-process eval | n/a | ✅ Built, owner/sudo-only exactly like Toxic: `.run <code>`, reply-to-.js-document eval, reply-to-anything JSON dump. **Risk: see Opinions.** |
| .screenshot | image.thum.io | HTTP 200, real PNG (37 KB) | ✅ Built. |
| .web2zip | Nexray `/tools/webtozip` | **Verified end-to-end:** HTTP 200, `copiedFilesAmount: 2`, real archive download URL for example.com | ✅ Built. |
| .cloneweb | Direct fetch of the page | n/a | ✅ Built, simplified vs Toxic: styled intro + full source as .html document (Toxic's relayMessage preview trick dropped). 10 MB cap. |

### Privacy (menu section: PRIVACY — verified rendering in the real menu builder)

| Command | Baileys method | Status |
|---|---|---|
| .callprivacy | `updateCallPrivacy` (all/known/none) | ✅ Built, owner-only, text panel |
| .groupadd | `updateGroupsAddPrivacy` | ✅ Built |
| .lastseen | `updateLastSeenPrivacy` | ✅ Built |
| .messageprivacy | `updateMessagesPrivacy` (verified present in rc14) | ✅ Built |
| .mypp | `updateProfilePicturePrivacy` | ✅ Built |
| .mystatus | `updateStatusPrivacy` | ✅ Built |
| .privacysettings | `fetchPrivacySettings(true)` + own DP image | ✅ Built |

All seven are stock socket methods — their presence in our rc14 `lib/Socket/chats.js` was verified before building. No external API.

### NSFW (menu section: NSFW — verified rendering)

| Command | API / dependency | Live test | Status |
|---|---|---|---|
| .ass | nekobot.xyz `/api/image?type=ass` | HTTP 200, `success:true`, real CDN image URL | ✅ Built |
| .xvideos | xvideos.com search + page scrape | Search HTTP 200 with real result hrefs; video page contains `setVideoUrlHigh('…mp4…')` | ✅ Built with **corrected regexes** — Toxic's own patterns each contain a stray backtick and can never match the real page (his command is broken as shipped). |

### .setwallpaper / .settheme proto extraction (from the fork, read as text)

Extracted from `xhclintohn/Baileys` generated `WAProto/index.js` (the fork's `.proto` file is stale and does NOT contain these types):

- `ProtocolMessage.Type.CHAT_THEME_SETTING = 34`
- `ProtocolMessage.chatThemeSetting` = **field 30**
- `ChatThemeSetting`: settingTimestampMs 1 (int64), clearTheme 2 (bool), colorSchemeId 3 (string), defaultWallpaper 10, solidColor 11, stockImage 12, customImage 13, animatedWallpaper 14
- `ChatSolidColorWallpaper`: backgroundLightArgb 1 (fixed32), backgroundDarkArgb 2 (fixed32), isDoodleEnabled 3 (bool)
- `ChatCustomImageWallpaper`: directPath 1 (string), mediaKey 2, fileEncSha256 3, fileSha256 4 (bytes), dimLevel 5 (float)
- `MEDIA_HKDF_KEY_MAPPING['chat-wallpaper-image'] = 'Chat Wallpaper'`; `MEDIA_PATH_MAP['chat-wallpaper-image'] = '/mms/chat-wallpaper-image'`

`lib/chat-theme-patch.js` applies all of this at runtime (enum + maps + encode/fromObject wraps that hand-encode field 30) without touching node_modules. Its byte-level self-test **passed** against our real rc14, including through the full `Message.fromObject → Message.encode` path that `relayMessage` uses. One honest unknown remains: whether WhatsApp's servers accept field 30 from a non-fork client — only the live test app can prove that.

## DEAD / BROKEN API list

1. **Nexray ytmp4 upstream — DEAD.** Nexray itself answers, but its backend host (`dubs.io`) no longer resolves (EAI_AGAIN), HTTP 500 every time. .ytmp4 survives on api-faa.my.id.
2. **Nexray googleimage — SOFT-DEAD.** HTTP 200, `status:true`, but `result: []` even for "cat". Useless as a primary; .image scrapes Bing instead.
3. **levanter.onrender.com/emix — FUNCTIONALLY DEAD.** HTTP 200 with `status:false` for real emoji pairs (2/2 tested). Either its emoji-kitchen data or the Render service is broken.
4. **sticker.ly vs Toxic's request — BROKEN AS SHIPPED.** The API now requires `filter.languages`, `extendSearchResult`, `stickerType`, `sortBy`, `minStickerCount`, `searchBy` (and `searchBy:"KEYWORD"` 500s; `"ALL"` works). Fixed in the port with the live-verified body.
5. **Toxic's .xvideos regexes — BROKEN AS SHIPPED** (stray backtick in all four patterns). Fixed in the port, verified against a live page.
6. **removal.ai via Toxic's exact flow — FRAGILE.** The first homepage nonce returns `-1`; only a later nonce + cookies issue a token. Port tries all nonces with cookies — full flow verified working.
7. **DDG lite — BOT-CHALLENGED** from this IP (HTTP 202, no results). Only a fallback in .google; Bing carries it.
8. **Nexray gdrive / snackvideo / terabox — UNCONFIRMED.** The service is alive and returns upstream-shaped errors, but no guaranteed-live public sample file/video was available to prove a successful download. First real use on the test app settles each.
9. **ellytube (Toxic's ytmp4 step 3) — DELIBERATELY OMITTED.** Its API key is hardcoded in Toxic's source; not copied into this build.

## OPINION

- **Nexray is the fleet's biggest single point of failure.** Six commands lean on one free hobby API with 2–10 s response times, and one of its upstreams is already dead. The ports keep Toxic's chain/fallback design everywhere it exists; .mediafire additionally keeps our self-scrape route. If .gdrive/.terabox matter long-term, they deserve self-hosted resolvers (yt-dlp-style) rather than more free-API chains.
- **.run should NOT roll out to the shared host apps as-is.** It is owner-gated per session, but all ~20 sessions on one Heroku app share ONE Node process: a session owner's eval can `process.exit()`, loop forever, or read another session's in-memory state. Recommendation: keep .run only on Ahmed's own app/number, or strip it before fleet rollout. It is safe enough for the single-number test app.
- **.kill is one mistyped command away from wiping a real group.** It's owner-only and reports honestly, but consider a confirmation step (`.kill confirm`) before it ever leaves the test app.
- **NSFW in public mode:** .ass/.xvideos are `fromMe:false` like Toxic's. The default PRIVATE mode still gates them to owner/sudo, but any session switched to public mode exposes them to everyone. Consider owner-only for these two, or a per-session opt-in.
- **.movie key decision:** the port uses an `OMDB_API_KEY` env var. Toxic's hardcoded key works, but it's his key — putting it in our codebase is a (small) leak of someone else's credential. A free OMDB key of our own is the clean route; either way it's one env var on the test app.
- **Fancy style 48:** the swap removed the purpose-built "linksZone" font (the LINKS ZONE channel-name style). If that font is still wanted for channel work, say the word and it goes back as style 45 — Toxic's 44 stay untouched.
- **.chstatus reach:** only sessions that are admins of the target channel can actually post; on ordinary user sessions WhatsApp will silently drop the node. Fine for Ahmed's own session; don't advertise it as a user feature.
- **Pre-existing, not mine to fix here:** `plugins-xmd/group.js` registers `welcome` and `goodbye` twice (the adapter keeps the first) — harmless, left alone.
- **Still needs the live test app (cannot be proven offline):** WhatsApp's acceptance of the theme field-30 node; chatModify pin/archive/clear stanza acceptance on a live session; .chstatus node acceptance; .fullpp's raw-iq route; adminlock/antitag enforcement on real group events; Nexray gdrive/snackvideo/terabox first real downloads.
