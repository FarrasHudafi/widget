import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import pino from "pino";
import QRCode from "qrcode";
import makeWASocket, {
  Browsers,
  DisconnectReason,
  fetchLatestBaileysVersion,
  isJidBroadcast,
  isJidGroup,
  isJidNewsletter,
  isJidStatusBroadcast,
  jidNormalizedUser,
  useMultiFileAuthState,
} from "@whiskeysockets/baileys";

const DATA_DIR = process.argv[2] || path.join(process.cwd(), ".wa-data");
const AUTH_DIR = path.join(DATA_DIR, "auth");
const STORE_PATH = path.join(DATA_DIR, "store.json");

const MAX_CHATS = 60;
const MAX_MESSAGES_PER_CHAT = 70;

fs.mkdirSync(AUTH_DIR, { recursive: true });

// Keep stdout 100% reserved for single-line JSON protocol frames
const silentLogger = pino({ level: "silent" });
const writeLine = (obj) => {
  try {
    process.stdout.write(`${JSON.stringify(obj)}\n`);
  } catch {
    // ignore broken pipe on shutdown
  }
};

// Redirect any stray console.log inside third-party dependencies to stderr
console.log = (...args) => {
  process.stderr.write(`[wa-bridge] ${args.map(String).join(" ")}\n`);
};

let sock = null;
let status = "disconnected"; // disconnected | connecting | qr | connected
let qrDataUrl = null;
let lastError = null;
let accountName = "";
let phoneNumber = "";
let reconnectTimer = null;
let reconnectAttempts = 0;
let manualDisconnect = false;
let socketGeneration = 0;

// Lightweight persisted store
const store = {
  contacts: {}, // jid -> { name, notify, avatarUrl }
  aliases: {}, // lid -> pn jid
  chats: {}, // canonicalJid -> { jid, name, isGroup, unreadCount, lastMessage, lastTimestamp, lastFromMe, avatarUrl }
  messages: {}, // canonicalJid -> Array<{ id, jid, fromMe, senderName, text, timestamp, status, rawKey }>
  mutes: {}, // canonicalJid -> number (-1 = forever, >0 = unix ms expiry)
  archives: {}, // canonicalJid -> boolean
  mutesHydrated: false,
};

let saveTimer = null;
let stateEmitTimer = null;

function loadStoreFromDisk() {
  try {
    if (!fs.existsSync(STORE_PATH)) return;
    const raw = fs.readFileSync(STORE_PATH, "utf8");
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object") {
      if (parsed.contacts && typeof parsed.contacts === "object") store.contacts = parsed.contacts;
      if (parsed.aliases && typeof parsed.aliases === "object") store.aliases = parsed.aliases;
      if (parsed.chats && typeof parsed.chats === "object") store.chats = parsed.chats;
      if (parsed.messages && typeof parsed.messages === "object") store.messages = parsed.messages;
      if (parsed.mutes && typeof parsed.mutes === "object") store.mutes = parsed.mutes;
      if (parsed.archives && typeof parsed.archives === "object") store.archives = parsed.archives;
      if (typeof parsed.mutesHydrated === "boolean") store.mutesHydrated = parsed.mutesHydrated;
    }
  } catch {
    // start fresh if store file was corrupted
  }
}

function scheduleSaveStore() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      pruneStore();
      fs.mkdirSync(DATA_DIR, { recursive: true });
      fs.writeFileSync(STORE_PATH, JSON.stringify(store), "utf8");
    } catch {
      // ignore disk write failures
    }
  }, 1500);
}

function pruneStore() {
  const sortedJids = Object.values(store.chats)
    .sort((a, b) => (b.lastTimestamp || 0) - (a.lastTimestamp || 0))
    .slice(0, MAX_CHATS)
    .map((c) => c.jid);
  const keepSet = new Set(sortedJids);
  for (const jid of Object.keys(store.chats)) {
    if (!keepSet.has(jid)) {
      delete store.chats[jid];
      delete store.messages[jid];
    }
  }
  for (const jid of Object.keys(store.messages)) {
    if (!keepSet.has(jid)) {
      delete store.messages[jid];
    } else if (store.messages[jid].length > MAX_MESSAGES_PER_CHAT) {
      store.messages[jid] = store.messages[jid].slice(-MAX_MESSAGES_PER_CHAT);
    }
  }
}

function isIgnoredJid(jid) {
  if (!jid || typeof jid !== "string") return true;
  if (jid === "status@broadcast") return true;
  if (isJidStatusBroadcast(jid) || isJidBroadcast(jid) || isJidNewsletter(jid)) return true;
  return false;
}

function normalizeJid(jid) {
  if (!jid || typeof jid !== "string") return "";
  try {
    return jidNormalizedUser(jid);
  } catch {
    return jid;
  }
}

function canonicalizeJid(jid, altJid) {
  const norm = normalizeJid(jid);
  const alt = altJid ? normalizeJid(altJid) : "";

  // Record LID <-> PN alias mapping introduced in WhatsApp Multi-Device / Baileys v7
  if (norm.endsWith("@lid") && alt.endsWith("@s.whatsapp.net")) {
    store.aliases[norm] = alt;
    mergeAliasIntoCanonical(norm, alt);
    return alt;
  }
  if (alt.endsWith("@lid") && norm.endsWith("@s.whatsapp.net")) {
    store.aliases[alt] = norm;
    mergeAliasIntoCanonical(alt, norm);
    return norm;
  }
  if (norm.endsWith("@lid") && store.aliases[norm]) {
    return store.aliases[norm];
  }
  return norm;
}

function mergeAliasIntoCanonical(oldJid, newJid) {
  if (!oldJid || !newJid || oldJid === newJid) return;
  if (store.contacts[oldJid]) {
    store.contacts[newJid] = { ...store.contacts[oldJid], ...(store.contacts[newJid] || {}) };
    delete store.contacts[oldJid];
  }
  if (store.mutes[oldJid] !== undefined) {
    if (store.mutes[newJid] === undefined) store.mutes[newJid] = store.mutes[oldJid];
    delete store.mutes[oldJid];
  }
  if (store.archives[oldJid] !== undefined) {
    if (store.archives[newJid] === undefined) store.archives[newJid] = store.archives[oldJid];
    delete store.archives[oldJid];
  }
  if (store.chats[oldJid]) {
    const prev = store.chats[oldJid];
    const cur = store.chats[newJid];
    if (!cur) {
      store.chats[newJid] = { ...prev, jid: newJid };
    } else {
      store.chats[newJid] = {
        ...prev,
        ...cur,
        jid: newJid,
        unreadCount: Math.max(prev.unreadCount || 0, cur.unreadCount || 0),
        lastTimestamp: Math.max(prev.lastTimestamp || 0, cur.lastTimestamp || 0),
      };
    }
    delete store.chats[oldJid];
  }
  if (store.messages[oldJid]) {
    const combined = [...(store.messages[oldJid] || []), ...(store.messages[newJid] || [])];
    const seen = new Set();
    store.messages[newJid] = combined
      .filter((m) => {
        if (!m?.id || seen.has(m.id)) return false;
        seen.add(m.id);
        return true;
      })
      .sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0))
      .slice(-MAX_MESSAGES_PER_CHAT);
    delete store.messages[oldJid];
  }
}

function formatPhoneFromJid(jid) {
  const user = (jid || "").split("@")[0].split(":")[0].replace(/[^\d]/g, "");
  if (!user) return "Kontak WhatsApp";
  if (user.startsWith("62") && user.length >= 10) {
    return `+62 ${user.slice(2, 5)}-${user.slice(5, 9)}-${user.slice(9)}`;
  }
  return `+${user}`;
}

function resolveDisplayName(jid, fallbackPushName = "") {
  const canon = canonicalizeJid(jid);
  const contact = store.contacts[canon] || store.contacts[jid];
  const chat = store.chats[canon];
  const candidate =
    contact?.name ||
    chat?.customName ||
    contact?.notify ||
    fallbackPushName ||
    chat?.name;
  if (candidate && candidate.trim() && !candidate.includes("@")) {
    return candidate.trim();
  }
  return formatPhoneFromJid(canon || jid);
}

function toUnixMs(ts) {
  if (!ts) return Date.now();
  const num = typeof ts === "object" && typeof ts.toNumber === "function" ? ts.toNumber() : Number(ts);
  if (!Number.isFinite(num) || num <= 0) return Date.now();
  return num < 10_000_000_000 ? num * 1000 : num;
}

function unwrapMessageContent(raw) {
  if (!raw || typeof raw !== "object") return null;
  let content = raw;
  for (let i = 0; i < 4; i++) {
    if (content.ephemeralMessage?.message) {
      content = content.ephemeralMessage.message;
    } else if (content.viewOnceMessage?.message) {
      content = content.viewOnceMessage.message;
    } else if (content.viewOnceMessageV2?.message) {
      content = content.viewOnceMessageV2.message;
    } else if (content.viewOnceMessageV2Extension?.message) {
      content = content.viewOnceMessageV2Extension.message;
    } else if (content.documentWithCaptionMessage?.message) {
      content = content.documentWithCaptionMessage.message;
    } else if (content.editedMessage?.message) {
      content = content.editedMessage.message;
    } else {
      break;
    }
  }
  return content;
}

function extractMessageText(rawMessage) {
  const content = unwrapMessageContent(rawMessage);
  if (!content) return null;

  if (typeof content.conversation === "string" && content.conversation.trim()) {
    return content.conversation.trim();
  }
  if (content.extendedTextMessage?.text) {
    return content.extendedTextMessage.text.trim();
  }
  if (content.imageMessage) {
    const cap = content.imageMessage.caption?.trim();
    return cap ? `[Foto] ${cap}` : "[Foto]";
  }
  if (content.videoMessage) {
    const cap = content.videoMessage.caption?.trim();
    return cap ? `[Video] ${cap}` : "[Video]";
  }
  if (content.audioMessage) {
    return content.audioMessage.ptt ? "[Pesan Suara]" : "[Audio]";
  }
  if (content.documentMessage) {
    const fname = content.documentMessage.fileName?.trim();
    return fname ? `[Dokumen] ${fname}` : "[Dokumen]";
  }
  if (content.stickerMessage) {
    return "[Stiker]";
  }
  if (content.locationMessage || content.liveLocationMessage) {
    return "[Lokasi]";
  }
  if (content.contactMessage || content.contactsArrayMessage) {
    return "[Kontak]";
  }
  if (content.pollCreationMessage || content.pollCreationMessageV3) {
    const pollName =
      content.pollCreationMessage?.name || content.pollCreationMessageV3?.name || "";
    return pollName ? `[Polling] ${pollName}` : "[Polling]";
  }
  // Ignore silent protocol/reaction/senderKey distribution frames
  return null;
}

function parseLongNumber(val) {
  if (val === null || val === undefined) return null;
  if (typeof val === "object" && typeof val.toNumber === "function") {
    return val.toNumber();
  }
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

/**
 * Updates mute map from WhatsApp App State (`fromAppState = true`, where 0/-1 means muted forever and null means unmuted)
 * or Conversation History (`fromAppState = false`, where 0/undefined means not muted and -1/future ts means muted).
 */
function applyMuteEndTime(jid, rawVal, fromAppState) {
  if (!jid || isIgnoredJid(jid)) return;
  const canon = canonicalizeJid(jid);

  if (rawVal === null) {
    delete store.mutes[canon];
    return;
  }
  if (rawVal === undefined) return;

  const num = parseLongNumber(rawVal);
  if (num === null) return;

  if (num < 0) {
    store.mutes[canon] = -1;
    return;
  }
  if (num === 0) {
    if (fromAppState) {
      // Baileys sets muteEndTime = toNumber(undefined) = 0 when muteAction.muted === true with no end timestamp
      store.mutes[canon] = -1;
    } else {
      delete store.mutes[canon];
    }
    return;
  }

  const endMs = num < 10_000_000_000 ? num * 1000 : num;
  if (endMs > Date.now()) {
    store.mutes[canon] = endMs;
  } else {
    delete store.mutes[canon];
  }
}

function isChatMutedNow(jid) {
  const canon = canonicalizeJid(jid);
  const val = store.mutes[canon];
  if (val === undefined || val === null) return false;
  if (val < 0) return true;
  if (val > Date.now()) return true;
  delete store.mutes[canon];
  return false;
}

function isChatArchivedNow(jid) {
  const canon = canonicalizeJid(jid);
  return Boolean(store.archives[canon]);
}

function buildPublicState() {
  const chats = Object.values(store.chats)
    .filter((c) => !isIgnoredJid(c.jid))
    .map((c) => {
      const muted = isChatMutedNow(c.jid);
      const archived = isChatArchivedNow(c.jid);
      return {
        jid: c.jid,
        name: resolveDisplayName(c.jid),
        isGroup: Boolean(c.isGroup || isJidGroup(c.jid)),
        unreadCount: Math.max(0, Number(c.unreadCount || 0)),
        lastMessage: c.lastMessage || "",
        lastTimestamp: Number(c.lastTimestamp || 0),
        lastFromMe: Boolean(c.lastFromMe),
        avatarUrl: store.contacts[c.jid]?.avatarUrl || c.avatarUrl || null,
        muted,
        archived,
      };
    })
    .sort((a, b) => (b.lastTimestamp || 0) - (a.lastTimestamp || 0))
    .slice(0, 45);

  // Only count unread messages from unmuted, unarchived chats for notification badges
  const unreadTotal = chats.reduce(
    (sum, c) => sum + (c.muted || c.archived ? 0 : c.unreadCount || 0),
    0
  );

  return {
    status,
    accountName,
    phoneNumber,
    qrDataUrl: status === "qr" ? qrDataUrl : null,
    chats,
    unreadTotal,
    error: lastError,
  };
}

function emitStateNow() {
  if (stateEmitTimer) {
    clearTimeout(stateEmitTimer);
    stateEmitTimer = null;
  }
  writeLine({ type: "state", data: buildPublicState() });
}

function emitStateSoon() {
  if (stateEmitTimer) return;
  stateEmitTimer = setTimeout(() => {
    stateEmitTimer = null;
    writeLine({ type: "state", data: buildPublicState() });
  }, 160);
}

function getCleanMessagesForChat(jid) {
  const canon = canonicalizeJid(jid);
  const list = store.messages[canon] || [];
  return list.map((m) => ({
    id: m.id,
    jid: canon,
    fromMe: Boolean(m.fromMe),
    senderName: m.senderName || resolveDisplayName(canon),
    text: m.text,
    timestamp: m.timestamp,
    status: m.status || "sent",
  }));
}

function emitChatMessages(jid) {
  const canon = canonicalizeJid(jid);
  writeLine({
    type: "messages",
    jid: canon,
    messages: getCleanMessagesForChat(canon),
  });
}

function upsertContact(c) {
  if (!c?.id || isIgnoredJid(c.id)) return;
  const canon = canonicalizeJid(c.id, c.phoneNumber || c.jid);
  const prev = store.contacts[canon] || {};
  store.contacts[canon] = {
    name: c.name || c.verifiedName || prev.name || "",
    notify: c.notify || prev.notify || "",
    avatarUrl: c.imgUrl && c.imgUrl !== "changed" ? c.imgUrl : prev.avatarUrl || null,
  };
  if (store.chats[canon]) {
    store.chats[canon].name = resolveDisplayName(canon);
  }
}

function upsertMessageRecord(msg, isLiveNotify) {
  const rawRemote = msg?.key?.remoteJid;
  if (!rawRemote || isIgnoredJid(rawRemote)) return null;

  const text = extractMessageText(msg.message);
  if (!text) return null;

  const canonJid = canonicalizeJid(rawRemote, msg.key.remoteJidAlt);
  const isGroup = isJidGroup(canonJid);
  const fromMe = Boolean(msg.key.fromMe);
  const msgId = msg.key.id || `m-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const timestamp = toUnixMs(msg.messageTimestamp);

  // Learn contact pushName cleanly
  if (!fromMe && msg.pushName && !isGroup) {
    const prevContact = store.contacts[canonJid] || {};
    if (!prevContact.notify) {
      store.contacts[canonJid] = { ...prevContact, notify: msg.pushName };
    }
  }
  if (!fromMe && isGroup && msg.key.participant && msg.pushName) {
    const partJid = canonicalizeJid(msg.key.participant, msg.key.participantAlt);
    const prevPart = store.contacts[partJid] || {};
    if (!prevPart.notify) {
      store.contacts[partJid] = { ...prevPart, notify: msg.pushName };
    }
  }

  const senderName = fromMe
    ? "Anda"
    : isGroup
    ? resolveDisplayName(
        canonicalizeJid(msg.key.participant || "", msg.key.participantAlt),
        msg.pushName || ""
      )
    : resolveDisplayName(canonJid, msg.pushName || "");

  const list = store.messages[canonJid] || (store.messages[canonJid] = []);
  if (list.some((m) => m.id === msgId)) {
    return null;
  }

  const record = {
    id: msgId,
    jid: canonJid,
    fromMe,
    senderName,
    text,
    timestamp,
    status: fromMe ? "sent" : "received",
    rawKey: {
      remoteJid: rawRemote,
      id: msgId,
      fromMe,
      participant: msg.key.participant || undefined,
    },
  };

  list.push(record);
  list.sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));
  if (list.length > MAX_MESSAGES_PER_CHAT) {
    store.messages[canonJid] = list.slice(-MAX_MESSAGES_PER_CHAT);
  }

  const prevChat = store.chats[canonJid] || {
    jid: canonJid,
    name: resolveDisplayName(canonJid, !isGroup ? msg.pushName || "" : ""),
    isGroup,
    unreadCount: 0,
    lastMessage: "",
    lastTimestamp: 0,
    lastFromMe: false,
    avatarUrl: store.contacts[canonJid]?.avatarUrl || null,
  };

  const isNewer = timestamp >= (prevChat.lastTimestamp || 0);
  if (isNewer) {
    prevChat.lastMessage = text;
    prevChat.lastTimestamp = timestamp;
    prevChat.lastFromMe = fromMe;
  }
  if (isLiveNotify && !fromMe) {
    prevChat.unreadCount = (prevChat.unreadCount || 0) + 1;
  } else if (fromMe && isLiveNotify) {
    prevChat.unreadCount = 0;
  }
  prevChat.name = resolveDisplayName(canonJid, !isGroup ? msg.pushName || "" : "");
  store.chats[canonJid] = prevChat;

  scheduleSaveStore();
  return { record, chat: prevChat };
}

const avatarFetchInFlight = new Set();
async function fetchAvatarLazily(jid) {
  if (!sock || status !== "connected") return;
  const canon = canonicalizeJid(jid);
  if (!canon || isIgnoredJid(canon)) return;
  if (store.contacts[canon]?.avatarUrl || avatarFetchInFlight.has(canon)) return;
  avatarFetchInFlight.add(canon);
  try {
    const url = await sock.profilePictureUrl(canon, "image");
    if (url) {
      store.contacts[canon] = { ...(store.contacts[canon] || {}), avatarUrl: url };
      if (store.chats[canon]) store.chats[canon].avatarUrl = url;
      scheduleSaveStore();
      emitStateSoon();
    }
  } catch {
    // Contact may hide profile picture; ignore quietly
  } finally {
    avatarFetchInFlight.delete(canon);
  }
}

async function prefetchGroupSubjectIfNeeded(jid) {
  if (!sock || status !== "connected" || !isJidGroup(jid)) return;
  if (store.chats[jid]?.customName) return;
  try {
    const meta = await sock.groupMetadata(jid);
    if (meta?.subject) {
      store.chats[jid] = {
        ...(store.chats[jid] || { jid, isGroup: true }),
        customName: meta.subject,
        name: meta.subject,
      };
      scheduleSaveStore();
      emitStateSoon();
    }
  } catch {
    // ignore
  }
}

async function startSocket() {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }

  manualDisconnect = false;
  const myGen = ++socketGeneration;

  if (sock) {
    try {
      sock.end(undefined);
    } catch {
      // ignore
    }
    sock = null;
  }

  status = "connecting";
  qrDataUrl = null;
  lastError = null;
  emitStateNow();

  try {
    fs.mkdirSync(AUTH_DIR, { recursive: true });

    // One-time upgrade migration: if user linked WhatsApp before mute sync existed,
    // clear ONLY the regular_high/regular_low app-state version files so Baileys pulls a full
    // snapshot of existing WhatsApp muted & archived chats without needing a QR rescan!
    if (!store.mutesHydrated && fs.existsSync(path.join(AUTH_DIR, "creds.json"))) {
      for (const col of ["regular_high", "regular_low"]) {
        const verFile = path.join(AUTH_DIR, `app-state-sync-version-${col}.json`);
        try {
          if (fs.existsSync(verFile)) fs.unlinkSync(verFile);
        } catch {
          // ignore
        }
      }
    }

    const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);

    let version;
    try {
      const latest = await fetchLatestBaileysVersion();
      version = latest?.version;
    } catch {
      // fallback to Baileys bundled WA Web version if version check fails
    }

    if (myGen !== socketGeneration) return;

    const nextSock = makeWASocket({
      auth: state,
      ...(version ? { version } : {}),
      logger: silentLogger,
      browser: Browsers.windows("Orbit Notch"),
      syncFullHistory: false,
      markOnlineOnConnect: false,
      shouldSyncHistoryMessage: () => true,
      getMessage: async (key) => {
        const canon = canonicalizeJid(key.remoteJid || "");
        const found = (store.messages[canon] || []).find((m) => m.id === key.id);
        return found ? { conversation: found.text } : undefined;
      },
    });

    sock = nextSock;

    nextSock.ev.on("creds.update", saveCreds);

    nextSock.ev.on("connection.update", async (update) => {
      if (myGen !== socketGeneration) return;
      const { connection, lastDisconnect, qr } = update;

      if (qr) {
        try {
          qrDataUrl = await QRCode.toDataURL(qr, {
            width: 280,
            margin: 1,
            errorCorrectionLevel: "M",
            color: { dark: "#111116", light: "#ffffff" },
          });
          status = "qr";
          lastError = null;
          emitStateNow();
        } catch {
          lastError = "Gagal membuat gambar QR";
          emitStateNow();
        }
      }

      if (connection === "open") {
        reconnectAttempts = 0;
        status = "connected";
        qrDataUrl = null;
        lastError = null;
        const me = nextSock.user;
        accountName = me?.name || "WhatsApp";
        phoneNumber = me?.id ? formatPhoneFromJid(me.id) : "";
        emitStateNow();

        // Ensure WhatsApp mute & archive lists are synced right after connect
        if (!store.mutesHydrated && typeof nextSock.resyncAppState === "function") {
          void nextSock
            .resyncAppState(["regular_high", "regular_low"], false)
            .then(() => {
              store.mutesHydrated = true;
              scheduleSaveStore();
              emitStateSoon();
            })
            .catch(() => {});
        }

        // Quietly warm up avatars for top 8 recent chats
        const topChats = Object.values(store.chats)
          .sort((a, b) => (b.lastTimestamp || 0) - (a.lastTimestamp || 0))
          .slice(0, 8);
        for (const c of topChats) {
          void fetchAvatarLazily(c.jid);
          if (c.isGroup) void prefetchGroupSubjectIfNeeded(c.jid);
        }
      }

      if (connection === "close") {
        const statusCode =
          lastDisconnect?.error?.output?.statusCode ?? lastDisconnect?.error?.statusCode;
        const isLoggedOut = statusCode === DisconnectReason.loggedOut;

        if (manualDisconnect) {
          status = "disconnected";
          qrDataUrl = null;
          emitStateNow();
          return;
        }

        if (isLoggedOut) {
          clearAuthAndStore();
          status = "disconnected";
          qrDataUrl = null;
          accountName = "";
          phoneNumber = "";
          lastError = "Perangkat diputuskan dari HP. Scan ulang QR untuk terhubung.";
          emitStateNow();
          return;
        }

        // Restart required (happens right after scanning QR code!) -> reconnect immediately
        if (statusCode === DisconnectReason.restartRequired) {
          status = "connecting";
          qrDataUrl = null;
          emitStateNow();
          reconnectTimer = setTimeout(() => {
            void startSocket();
          }, 350);
          return;
        }

        reconnectAttempts += 1;
        const delayMs = Math.min(15_000, 1500 * Math.pow(1.6, Math.min(reconnectAttempts, 5)));
        status = "connecting";
        lastError = "Menghubungkan ulang ke WhatsApp...";
        emitStateNow();
        reconnectTimer = setTimeout(() => {
          void startSocket();
        }, delayMs);
      }
    });

    nextSock.ev.on("messaging-history.set", ({ chats, contacts, messages }) => {
      if (myGen !== socketGeneration) return;

      for (const c of contacts || []) {
        upsertContact(c);
      }

      for (const ch of chats || []) {
        if (!ch?.id || isIgnoredJid(ch.id)) continue;
        const canon = canonicalizeJid(ch.id, ch.pnJid);
        if (ch.muteEndTime !== undefined) {
          applyMuteEndTime(canon, ch.muteEndTime, false);
        }
        if (typeof ch.archived === "boolean") {
          store.archives[canon] = ch.archived;
        }
        const prev = store.chats[canon] || {};
        const convTs = ch.conversationTimestamp ? toUnixMs(ch.conversationTimestamp) : 0;
        store.chats[canon] = {
          jid: canon,
          customName: ch.name || prev.customName || "",
          name: ch.name || resolveDisplayName(canon),
          isGroup: isJidGroup(canon),
          unreadCount:
            typeof ch.unreadCount === "number" ? Math.max(0, ch.unreadCount) : prev.unreadCount || 0,
          lastMessage: prev.lastMessage || "",
          lastTimestamp: Math.max(prev.lastTimestamp || 0, convTs),
          lastFromMe: prev.lastFromMe || false,
          avatarUrl: store.contacts[canon]?.avatarUrl || prev.avatarUrl || null,
        };
      }

      for (const m of messages || []) {
        upsertMessageRecord(m, false);
      }

      scheduleSaveStore();
      emitStateSoon();
    });

    nextSock.ev.on("contacts.upsert", (contacts) => {
      if (myGen !== socketGeneration) return;
      for (const c of contacts || []) upsertContact(c);
      scheduleSaveStore();
      emitStateSoon();
    });

    nextSock.ev.on("contacts.update", (updates) => {
      if (myGen !== socketGeneration) return;
      for (const c of updates || []) upsertContact(c);
      scheduleSaveStore();
      emitStateSoon();
    });

    nextSock.ev.on("chats.update", (updates) => {
      if (myGen !== socketGeneration) return;
      for (const ch of updates || []) {
        if (!ch?.id || isIgnoredJid(ch.id)) continue;
        const canon = canonicalizeJid(ch.id);

        // Always persist mute & archive state even if chat isn't loaded into store.chats yet!
        if ("muteEndTime" in ch) {
          applyMuteEndTime(canon, ch.muteEndTime, true);
          store.mutesHydrated = true;
        }
        if (typeof ch.archived === "boolean") {
          store.archives[canon] = ch.archived;
          store.mutesHydrated = true;
        }

        const prev = store.chats[canon];
        if (!prev) continue;
        if (typeof ch.unreadCount === "number") {
          prev.unreadCount = Math.max(0, ch.unreadCount);
        }
        if (ch.name) {
          prev.customName = ch.name;
          prev.name = ch.name;
        }
      }
      scheduleSaveStore();
      emitStateSoon();
    });

    nextSock.ev.on("messages.upsert", async ({ messages, type }) => {
      if (myGen !== socketGeneration) return;
      const isLiveNotify = type === "notify";
      const touchedJids = new Set();

      for (const msg of messages || []) {
        const res = upsertMessageRecord(msg, isLiveNotify);
        if (!res) continue;
        const { record, chat } = res;
        touchedJids.add(chat.jid);

        void fetchAvatarLazily(chat.jid);
        if (chat.isGroup) void prefetchGroupSubjectIfNeeded(chat.jid);

        // Emit instant floating alert ONLY for unmuted, unarchived incoming messages (matches WhatsApp!)
        const silencedInWa = isChatMutedNow(chat.jid) || isChatArchivedNow(chat.jid);
        if (isLiveNotify && !record.fromMe && !silencedInWa) {
          writeLine({
            type: "incoming_message",
            data: {
              id: record.id,
              jid: chat.jid,
              senderName: chat.isGroup ? record.senderName : resolveDisplayName(chat.jid),
              chatName: resolveDisplayName(chat.jid),
              isGroup: Boolean(chat.isGroup),
              avatarUrl: store.contacts[chat.jid]?.avatarUrl || chat.avatarUrl || null,
              text: record.text,
              timestamp: record.timestamp,
            },
          });
        }
      }

      if (touchedJids.size > 0) {
        emitStateSoon();
        for (const jid of touchedJids) {
          emitChatMessages(jid);
        }
      }
    });

    nextSock.ev.on("call", (calls) => {
      if (myGen !== socketGeneration) return;
      for (const call of calls || []) {
        if (call.offline) continue;
        const canonJid = canonicalizeJid(call.from || call.chatId || "", call.callerPn);
        const callerName = resolveDisplayName(canonJid);
        const avatarUrl = store.contacts[canonJid]?.avatarUrl || null;

        writeLine({
          type: "incoming_call",
          data: {
            callId: call.id,
            jid: canonJid,
            rawFrom: call.from || call.chatId || canonJid,
            callerName,
            avatarUrl,
            isVideo: Boolean(call.isVideo),
            isGroup: Boolean(call.isGroup),
            status: call.status,
            timestamp: call.date ? new Date(call.date).getTime() : Date.now(),
          },
        });
      }
    });
  } catch (err) {
    status = "disconnected";
    qrDataUrl = null;
    lastError = err instanceof Error ? err.message : "Gagal menghubungkan ke WhatsApp";
    emitStateNow();
  }
}

function clearAuthAndStore() {
  try {
    fs.rmSync(AUTH_DIR, { recursive: true, force: true });
    fs.mkdirSync(AUTH_DIR, { recursive: true });
  } catch {
    // ignore
  }
  try {
    if (fs.existsSync(STORE_PATH)) fs.unlinkSync(STORE_PATH);
  } catch {
    // ignore
  }
  store.contacts = {};
  store.aliases = {};
  store.chats = {};
  store.messages = {};
  store.mutes = {};
  store.archives = {};
  store.mutesHydrated = false;
}

async function handleCommand(cmd) {
  if (!cmd || typeof cmd !== "object") return;

  switch (cmd.cmd) {
    case "get_state": {
      emitStateNow();
      break;
    }

    case "connect": {
      if (status === "connected" || status === "qr" || status === "connecting") {
        emitStateNow();
        return;
      }
      await startSocket();
      break;
    }

    case "disconnect": {
      manualDisconnect = true;
      socketGeneration += 1;
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      const curSock = sock;
      sock = null;
      if (curSock) {
        try {
          if (cmd.logout) {
            await curSock.logout();
          } else {
            curSock.end(undefined);
          }
        } catch {
          try {
            curSock.end(undefined);
          } catch {
            // ignore
          }
        }
      }
      if (cmd.logout) {
        clearAuthAndStore();
        accountName = "";
        phoneNumber = "";
      }
      status = "disconnected";
      qrDataUrl = null;
      lastError = null;
      emitStateNow();
      break;
    }

    case "get_messages": {
      if (typeof cmd.jid === "string" && cmd.jid) {
        emitChatMessages(cmd.jid);
        void fetchAvatarLazily(cmd.jid);
      }
      break;
    }

    case "send_message": {
      const jid = canonicalizeJid(cmd.jid || "");
      const text = String(cmd.text || "").trim();
      if (!sock || status !== "connected" || !jid || !text) {
        writeLine({
          type: "command_error",
          cmd: "send_message",
          error: "WhatsApp belum terhubung",
        });
        return;
      }
      try {
        const sent = await sock.sendMessage(jid, { text });
        if (sent) {
          upsertMessageRecord(sent, true);
        } else {
          const fakeId = `local-${Date.now()}`;
          const list = store.messages[jid] || (store.messages[jid] = []);
          list.push({
            id: fakeId,
            jid,
            fromMe: true,
            senderName: "Anda",
            text,
            timestamp: Date.now(),
            status: "sent",
          });
          if (store.chats[jid]) {
            store.chats[jid].lastMessage = text;
            store.chats[jid].lastTimestamp = Date.now();
            store.chats[jid].lastFromMe = true;
            store.chats[jid].unreadCount = 0;
          }
        }
        emitChatMessages(jid);
        emitStateSoon();
      } catch (err) {
        writeLine({
          type: "command_error",
          cmd: "send_message",
          error: err instanceof Error ? err.message : "Gagal mengirim pesan",
        });
      }
      break;
    }

    case "mark_read": {
      const jid = canonicalizeJid(cmd.jid || "");
      if (!jid) return;
      if (store.chats[jid]) {
        store.chats[jid].unreadCount = 0;
        scheduleSaveStore();
        emitStateNow();
      }
      if (sock && status === "connected") {
        const unreadKeys = (store.messages[jid] || [])
          .filter((m) => !m.fromMe && m.rawKey)
          .slice(-5)
          .map((m) => m.rawKey);
        if (unreadKeys.length > 0) {
          try {
            await sock.readMessages(unreadKeys);
          } catch {
            // ignore receipt errors
          }
        }
      }
      break;
    }

    case "reject_call": {
      const callId = String(cmd.callId || "");
      const from = String(cmd.from || "");
      if (sock && status === "connected" && callId && from) {
        try {
          await sock.rejectCall(callId, from);
        } catch {
          // ignore if call already ended
        }
      }
      break;
    }

    case "fetch_avatar": {
      if (typeof cmd.jid === "string" && cmd.jid) {
        void fetchAvatarLazily(cmd.jid);
      }
      break;
    }

    case "set_mute": {
      const jid = canonicalizeJid(cmd.jid || "");
      const muted = Boolean(cmd.muted);
      if (!jid) return;
      if (muted) {
        store.mutes[jid] = -1;
      } else {
        delete store.mutes[jid];
      }
      scheduleSaveStore();
      emitStateNow();

      if (sock && status === "connected" && typeof sock.chatModify === "function") {
        try {
          await sock.chatModify({ mute: muted ? -1 : null }, jid);
        } catch (err) {
          writeLine({
            type: "command_error",
            cmd: "set_mute",
            error: err instanceof Error ? err.message : "Gagal sinkron mute ke WhatsApp",
          });
        }
      }
      break;
    }

    case "sync_mutes": {
      if (sock && status === "connected" && typeof sock.resyncAppState === "function") {
        try {
          for (const col of ["regular_high", "regular_low"]) {
            const verFile = path.join(AUTH_DIR, `app-state-sync-version-${col}.json`);
            if (fs.existsSync(verFile)) fs.unlinkSync(verFile);
          }
          await sock.resyncAppState(["regular_high", "regular_low"], false);
          store.mutesHydrated = true;
          scheduleSaveStore();
          emitStateNow();
        } catch {
          // ignore transient sync error
        }
      }
      break;
    }
  }
}

loadStoreFromDisk();

const rl = readline.createInterface({
  input: process.stdin,
  crlfDelay: Infinity,
});

rl.on("line", (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  try {
    const parsed = JSON.parse(trimmed);
    void handleCommand(parsed);
  } catch {
    // ignore malformed input lines
  }
});

rl.on("close", () => {
  try {
    if (sock) sock.end(undefined);
  } catch {
    // ignore
  }
  process.exit(0);
});

process.on("SIGINT", () => process.exit(0));
process.on("SIGTERM", () => process.exit(0));

// Emit initial readiness + cached chats immediately on boot
writeLine({ type: "ready" });
emitStateNow();
