/**
 * WhatsApp Baileys Service
 * Handles WebSocket connection to WhatsApp Web, PostgreSQL database-backed
 * authentication persistence (survives Render restarts/sleeps), QR code generation,
 * auto-reconnection, and sending OTP messages.
 */

let baileysPromise;
function loadBaileys() {
  if (!baileysPromise) {
    baileysPromise = import('@whiskeysockets/baileys');
  }
  return baileysPromise;
}

const crypto = require('crypto');
const pino = require('pino');
const qrcodeTerminal = require('qrcode-terminal');
const path = require('path');
const fs = require('fs');
const { createPostgresPool, usePostgresAuthState } = require('./postgres-auth-state');

const AUTH_FOLDER = process.env.AUTH_FOLDER || path.join(__dirname, 'auth_info_baileys');
const silentLogger = pino({ level: 'silent' });
const SENT_MESSAGE_TTL_MS = 15 * 60 * 1000;
const MAX_SENT_CACHE = 500;
const JID_CACHE_TTL_MS = 10 * 60 * 1000;
const instanceId = crypto.randomBytes(4).toString('hex');

let sock = null;
let currentQr = null;
let isConnected = false;
let userJid = null;
let reconnectAttempts = 0;
let consecutiveConflicts = 0;
let socketSeq = 0;
let stabilityTimer = null;
let isShuttingDown = false;
let pgPool = null;
let activeAuthStore = null;
let startPromise = null;
let reconnectTimer = null;
let lastDisconnectCode = null;
let lastDisconnectError = null;
let activeWaVersion = null;

// Cache recently sent messages so Baileys can answer Signal decryption retry receipts
const sentMessages = new Map();
// Cache resolved WhatsApp JIDs to avoid redundant onWhatsApp lookups
const jidCache = new Map();
// Serialize consecutive OTP sends per recipient JID so Signal ratchet updates never race
const sendQueues = new Map();

function rememberSentMessage(messageId, messageContent) {
  if (!messageId || !messageContent) return;
  const now = Date.now();
  for (const [id, entry] of sentMessages.entries()) {
    if (now - entry.ts > SENT_MESSAGE_TTL_MS || sentMessages.size >= MAX_SENT_CACHE) {
      sentMessages.delete(id);
    } else {
      break;
    }
  }
  sentMessages.set(messageId, { message: messageContent, ts: now });
}

function getRememberedMessage(key) {
  const id = key?.id;
  if (!id) return undefined;
  const entry = sentMessages.get(id);
  if (!entry) return undefined;
  if (Date.now() - entry.ts > SENT_MESSAGE_TTL_MS) {
    sentMessages.delete(id);
    return undefined;
  }
  return entry.message;
}

/**
 * Initializes authentication state adapter.
 * Prefers PostgreSQL (DATABASE_URL) for Render/cloud persistence.
 * Gracefully falls back to local filesystem if PostgreSQL is not available.
 */
async function getAuthState() {
  const dbUrl = process.env.DATABASE_URL;

  if (dbUrl) {
    try {
      if (!pgPool) {
        // Mask credentials in logs for security
        const safeUrl = dbUrl.replace(/:[^:@]+@/, ':****@');
        console.log(`[WhatsApp Service] Connecting to PostgreSQL database (${safeUrl})...`);
        pgPool = await createPostgresPool(dbUrl);
      }
      const pgStore = await usePostgresAuthState(pgPool);
      return pgStore;
    } catch (err) {
      console.error('[WhatsApp Service] ❌ Failed to connect to PostgreSQL database:', err.message);
      console.error('[WhatsApp Service] Falling back to local filesystem storage.');
    }
  } else {
    console.log('[WhatsApp Service] ℹ️ DATABASE_URL not detected. Using local filesystem auth store.');
  }

  const { useMultiFileAuthState } = await loadBaileys();
  // Filesystem fallback
  if (!fs.existsSync(AUTH_FOLDER)) {
    fs.mkdirSync(AUTH_FOLDER, { recursive: true });
  }
  const fileStore = await useMultiFileAuthState(AUTH_FOLDER);
  return {
    type: 'filesystem',
    state: fileStore.state,
    saveCreds: fileStore.saveCreds,
    clearSession: async () => {
      try {
        fs.rmSync(AUTH_FOLDER, { recursive: true, force: true });
        console.log('[WhatsApp Service] Local auth folder cleared.');
      } catch (_) {}
    },
    hasExistingSession: async () => {
      return fs.existsSync(path.join(AUTH_FOLDER, 'creds.json'));
    },
  };
}

async function startWhatsApp() {
  if (isShuttingDown) return null;
  if (startPromise) return startPromise;
  startPromise = (async () => {
    try {
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      if (sock) {
        try {
          sock.ev.removeAllListeners();
          sock.end?.(undefined);
          sock.ws?.close?.();
        } catch (_) {}
        sock = null;
      }
      socketSeq += 1;

      const baileys = await loadBaileys();
      const makeWASocket = baileys.default || baileys.makeWASocket;
      const { DisconnectReason, makeCacheableSignalKeyStore } = baileys;

      if (!globalThis.__waDiagnostics) {
        globalThis.__waDiagnostics = {
          previousDisconnect: null,
          lastSendTrace: null,
          lastFatalError: null,
          baileysLogs: [],
        };
      }
      if (!globalThis.__waProcessHooks) {
        globalThis.__waProcessHooks = true;
        process.on('uncaughtException', (err) => {
          console.error('❌ [WhatsApp Service] uncaughtException:', err);
          if (globalThis.__waDiagnostics) {
            globalThis.__waDiagnostics.lastFatalError = {
              type: 'uncaughtException',
              message: String(err?.message || err),
              stack: String(err?.stack || '').slice(0, 800),
              at: new Date().toISOString(),
            };
          }
        });
        process.on('unhandledRejection', (reason) => {
          console.error('❌ [WhatsApp Service] unhandledRejection:', reason);
          if (globalThis.__waDiagnostics) {
            globalThis.__waDiagnostics.lastFatalError = {
              type: 'unhandledRejection',
              message: String(reason?.message || reason),
              stack: String(reason?.stack || '').slice(0, 800),
              at: new Date().toISOString(),
            };
          }
        });
      }

      const recordBaileysLog = (level, args) => {
        try {
          const text = args
            .map((a) => {
              if (typeof a === 'string') return a;
              if (a instanceof Error) return `${a.name}: ${a.message}`;
              try {
                return JSON.stringify(a);
              } catch {
                return String(a);
              }
            })
            .join(' ')
            .slice(0, 500);
          if (level === 'error' || level === 'fatal' || level === 'warn') {
            console.warn(`[Baileys:${level}]`, text);
          }
          const logs = globalThis.__waDiagnostics.baileysLogs;
          logs.push({ level, text, at: new Date().toISOString() });
          if (logs.length > 20) logs.shift();
        } catch {
          // ignore logging errors
        }
      };
      const createDiagLogger = (bindings = {}) => ({
        level: 'info',
        child(extra) {
          return createDiagLogger({ ...bindings, ...(extra || {}) });
        },
        trace() {},
        debug() {},
        info(...args) {
          if (globalThis.__waDiagVerbose) recordBaileysLog('info', [bindings, ...args]);
        },
        warn(...args) {
          recordBaileysLog('warn', [bindings, ...args]);
        },
        error(...args) {
          recordBaileysLog('error', [bindings, ...args]);
        },
        fatal(...args) {
          recordBaileysLog('fatal', [bindings, ...args]);
        },
      });
      const diagLogger = createDiagLogger();

      activeAuthStore = await getAuthState();
      const { state, saveCreds } = activeAuthStore;
      // Use Baileys 7.2.3's bundled protococktail-matched WhatsApp Web version to avoid protocol mismatch
      activeWaVersion = undefined;
      if (typeof baileys.fetchLatestWaWebVersion === 'function') {
        try {
          const { version, isLatest } = await baileys.fetchLatestWaWebVersion();
          if (Array.isArray(version) && version.length === 3) {
            activeWaVersion = version;
          }
        } catch (_) {}
      }

      console.log(
        `[WhatsApp Service] Starting Baileys 7.2.3 (${activeAuthStore.type.toUpperCase()} auth${activeWaVersion ? `, WA version: ${activeWaVersion.join('.')}` : ''})...`
      );

      sock = makeWASocket({
        ...(activeWaVersion ? { version: activeWaVersion } : {}),
        logger: diagLogger,
        printQRInTerminal: false,
        auth: {
          creds: state.creds,
          keys: makeCacheableSignalKeyStore(state.keys, diagLogger),
        },
        getMessage: async (key) => getRememberedMessage(key),
        markOnlineOnConnect: false,
        syncFullHistory: false,
        generateHighQualityLinkPreview: false,
        connectTimeoutMs: 60000,
        defaultQueryTimeoutMs: 60000,
        keepAliveIntervalMs: 25000,
      });

      sock.ev.on('connection.update', async (update) => {
        const { connection, lastDisconnect, qr } = update;

        if (qr) {
          currentQr = qr;
          console.log('\n======================================================');
          console.log('[WhatsApp Service] Scan this QR code with WhatsApp (Linked Devices):');
          console.log('======================================================\n');
          qrcodeTerminal.generate(qr, { small: true });
          console.log('======================================================\n');
        }

        if (connection === 'open') {
          isConnected = true;
          currentQr = null;
          lastDisconnectCode = null;
          lastDisconnectError = null;
          userJid = sock.user ? sock.user.id : null;
          if (stabilityTimer) clearTimeout(stabilityTimer);
          stabilityTimer = setTimeout(() => {
            reconnectAttempts = 0;
            consecutiveConflicts = 0;
          }, 20000);
          stabilityTimer.unref?.();
          console.log(`\n✅ [WhatsApp Service:${instanceId}] Connected successfully as ${userJid} (${activeAuthStore.type} session persisted)`);
        }

        if (connection === 'close') {
          isConnected = false;
          if (stabilityTimer) {
            clearTimeout(stabilityTimer);
            stabilityTimer = null;
          }
          if (isShuttingDown) return;
          const statusCode = lastDisconnect?.error?.output?.statusCode;
          lastDisconnectCode = statusCode ?? null;
          lastDisconnectError = lastDisconnect?.error?.message || null;
          globalThis.__waDiagnostics.previousDisconnect = {
            code: lastDisconnectCode,
            error: lastDisconnectError,
            data: lastDisconnect?.error?.data ?? null,
            payload: lastDisconnect?.error?.output?.payload ?? null,
            stack: String(lastDisconnect?.error?.stack || '').slice(0, 600),
            at: new Date().toISOString(),
          };
          console.error('❌ [WhatsApp Service] connection.close detail:', globalThis.__waDiagnostics.previousDisconnect);
          const shouldReconnect = statusCode !== DisconnectReason.loggedOut;

          console.log(
            `⚠️ [WhatsApp Service:${instanceId}] Connection closed. Reason code: ${statusCode} (${lastDisconnectError}). Reconnecting: ${shouldReconnect}`
          );

          if (shouldReconnect) {
            reconnectAttempts++;
            if (statusCode === 440) {
              consecutiveConflicts++;
            } else {
              consecutiveConflicts = 0;
            }
            const delay = statusCode === 440
              ? Math.min(7000 + Math.floor(Math.random() * 5000) + 4000 * Math.min(consecutiveConflicts - 1, 5), 35000)
              : Math.min(3000 + 3000 * Math.max(0, reconnectAttempts - 1), 20000);
            console.log(`[WhatsApp Service:${instanceId}] Reconnecting in ${Math.round(delay / 1000)}s...`);
            if (!reconnectTimer) {
              reconnectTimer = setTimeout(() => {
                reconnectTimer = null;
                startWhatsApp().catch(() => {});
              }, delay);
            }
          } else {
            console.log('❌ [WhatsApp Service] Logged out. Clearing stored credentials to request new QR...');
            currentQr = null;
            if (activeAuthStore?.clearSession) {
              await activeAuthStore.clearSession();
            }
            if (!reconnectTimer) {
              reconnectTimer = setTimeout(() => {
                reconnectTimer = null;
                startWhatsApp().catch(() => {});
              }, 2000);
            }
          }
        }
      });

      sock.ev.on('creds.update', saveCreds);

      return sock;
    } catch (err) {
      console.error('[WhatsApp Service] Fatal error starting WhatsApp service:', err.message);
      throw err;
    } finally {
      startPromise = null;
    }
  })();
  return startPromise;
}

function normalizePhoneDigits(phoneNumber) {
  let cleaned = String(phoneNumber || '').replace(/\D/g, '');
  if (cleaned.startsWith('00') && cleaned.length > 10) {
    cleaned = cleaned.slice(2);
  }
  if (cleaned.length === 11 && cleaned.startsWith('0')) {
    cleaned = cleaned.slice(1);
  }
  if (cleaned.length === 10) {
    cleaned = '91' + cleaned;
  }
  return cleaned;
}

async function resolveTargetJid(cleaned, bypassCache = false) {
  if (!bypassCache) {
    const cached = jidCache.get(cleaned);
    if (cached && Date.now() - cached.ts < JID_CACHE_TTL_MS) {
      return cached.jid;
    }
  } else {
    jidCache.delete(cleaned);
  }
  const fallbackJid = `${cleaned}@s.whatsapp.net`;
  if (typeof sock?.onWhatsApp === 'function') {
    try {
      const results = await sock.onWhatsApp(cleaned);
      const match = Array.isArray(results) ? results.find((r) => r?.exists) : null;
      if (match?.jid) {
        const resolved = match.jid.endsWith('@lid') ? fallbackJid : match.jid;
        jidCache.set(cleaned, { jid: resolved, ts: Date.now() });
        return resolved;
      }
      // Note: WhatsApp USync occasionally returns empty lists for valid numbers due to privacy/throttling.
      // Fall back to standard @s.whatsapp.net JID and let actual message delivery validate reachability.
    } catch (err) {
      console.warn(`[WhatsApp Service] onWhatsApp lookup failed for ${cleaned}: ${err.message}`);
    }
  }
  return fallbackJid;
}

async function waitForWhatsAppReady(maxWaitMs = 20000) {
  const deadline = Date.now() + maxWaitMs;
  while (Date.now() < deadline) {
    if (sock && isConnected) return true;
    if (currentQr && !isConnected) return false;
    await new Promise((resolve) => setTimeout(resolve, 400));
  }
  return Boolean(sock && isConnected);
}

/**
 * Send WhatsApp OTP to customer's phone number
 * @param {string} phoneNumber - 10-digit Indian mobile number or international number
 * @param {string|number} otpCode - 6-digit numeric OTP code
 */
async function sendWhatsAppOtp(phoneNumber, otpCode) {
  if (!sock || !isConnected) {
    const ready = await waitForWhatsAppReady(20000);
    if (!ready) {
      const err = new Error('WhatsApp service is not connected. Please scan QR or wait for connection.');
      err.code = 'WHATSAPP_DISCONNECTED';
      throw err;
    }
  }

  const cleaned = normalizePhoneDigits(phoneNumber);
  if (!cleaned || cleaned.length < 11) {
    const err = new Error('Enter a valid 10-digit mobile number.');
    err.code = 'INVALID_PHONE';
    err.statusCode = 400;
    throw err;
  }

  const runSend = async () => {
    const diag = (globalThis.__waDiagnostics = globalThis.__waDiagnostics || {
      previousDisconnect: null,
      lastSendTrace: null,
      lastFatalError: null,
      baileysLogs: [],
    });
    diag.lastSendTrace = {
      at: new Date().toISOString(),
      step: 'resolveTargetJid',
      cleaned,
      userJid,
      isConnected,
    };
    globalThis.__waDiagVerbose = true;
    const jid = await resolveTargetJid(cleaned);
    const messageText = `Your verification code is: ${otpCode}. Valid for 5 minutes. Please do not share this code.`;

    const attemptSend = async (targetJid) => {
      diag.lastSendTrace = {
        at: new Date().toISOString(),
        step: 'sendMessage',
        targetJid,
        isConnected,
        hasSockUser: Boolean(sock?.user),
      };
      const sent = await sock.sendMessage(targetJid, { text: messageText });
      diag.lastSendTrace = {
        at: new Date().toISOString(),
        step: 'sent',
        targetJid,
        keyId: sent?.key?.id || null,
      };
      if (sent?.key?.id && sent?.message) {
        rememberSentMessage(sent.key.id, sent.message);
      }
      return {
        success: true,
        messageId: sent?.key?.id,
        jid: targetJid,
        timestamp: Date.now(),
      };
    };

    try {
      return await attemptSend(jid);
    } catch (error) {
      const errText = String(error?.message || '');
      diag.lastSendTrace = {
        at: new Date().toISOString(),
        step: 'error',
        targetJid: jid,
        errorName: error?.name || null,
        errorMessage: errText,
        boomCode: error?.output?.statusCode ?? null,
        boomPayload: error?.output?.payload ?? null,
        data: error?.data ?? null,
        stack: String(error?.stack || '').slice(0, 800),
      };
      console.error('❌ [WhatsApp Service] attemptSend error:', diag.lastSendTrace);
      const isConnectionClosed = /connection closed|timed out|not authenticated/i.test(errText);
      if (isConnectionClosed) {
        console.warn(`[WhatsApp Service] Transient socket error sending to ${jid}: ${errText}. Waiting for reconnect...`);
        const recovered = await waitForWhatsAppReady(12000);
        if (recovered) {
          try {
            return await attemptSend(jid);
          } catch (retryConnErr) {
            console.error(`[WhatsApp Service] Retry after reconnect to ${jid} failed:`, retryConnErr);
          }
        }
      }
      const isBadRequest = error?.output?.statusCode === 400 || /bad-request/i.test(errText);
      const fallbackJid = `${cleaned}@s.whatsapp.net`;
      if (isBadRequest) {
        jidCache.delete(cleaned);
        if (jid !== fallbackJid) {
          try {
            return await attemptSend(fallbackJid);
          } catch (retryErr) {
            console.error(`[WhatsApp Service] Retry send OTP to ${fallbackJid} failed:`, retryErr);
          }
        }
        const cleanErr = new Error('Unable to deliver OTP to this WhatsApp number. Please confirm this number is active on WhatsApp and try again.');
        cleanErr.code = 'WHATSAPP_BAD_REQUEST';
        cleanErr.statusCode = 400;
        throw cleanErr;
      }
      console.error(`[WhatsApp Service] Failed to send OTP to ${jid}:`, error);
      throw error;
    } finally {
      globalThis.__waDiagVerbose = false;
    }
  };

  const prev = sendQueues.get(cleaned) || Promise.resolve();
  const next = prev.then(runSend, runSend);
  const cleanup = next.finally(() => {
    if (sendQueues.get(cleaned) === cleanup) {
      sendQueues.delete(cleaned);
    }
  });
  sendQueues.set(cleaned, cleanup);
  return next;
}

function getStatus() {
  return {
    isConnected,
    userJid,
    hasQr: !!currentQr,
    currentQr,
    reconnectAttempts,
    lastDisconnectCode,
    lastDisconnectError,
    waVersion: activeWaVersion || 'bundled',
    authStoreType: activeAuthStore?.type || 'unknown',
    instanceId,
    socketSeq,
    uptimeSec: Math.round(process.uptime()),
  };
}

async function reconnectWhatsApp({ resetSession = false } = {}) {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  reconnectAttempts = 0;
  consecutiveConflicts = 0;

  if (resetSession) {
    currentQr = null;
    isConnected = false;
    userJid = null;
    jidCache.clear();
    sentMessages.clear();
    try {
      await sock?.logout();
    } catch (_) {
      try {
        sock?.end(undefined);
      } catch (_) {}
    }
    if (activeAuthStore?.clearSession) {
      await activeAuthStore.clearSession();
    }
  } else {
    isConnected = false;
    try {
      sock?.ev?.removeAllListeners?.();
      sock?.end(undefined);
      sock?.ws?.close?.();
    } catch (_) {}
  }

  sock = null;
  await new Promise((resolve) => setTimeout(resolve, 300));
  startWhatsApp().catch((err) => {
    console.error('[WhatsApp Service] Manual reconnect error:', err);
  });

  if (resetSession) {
    const deadline = Date.now() + 5000;
    while (!currentQr && !isConnected && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  } else {
    await waitForWhatsAppReady(4000);
  }
  return getStatus();
}

async function shutdownWhatsApp() {
  isShuttingDown = true;
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  if (stabilityTimer) {
    clearTimeout(stabilityTimer);
    stabilityTimer = null;
  }
  if (sock) {
    try {
      sock.ev?.removeAllListeners?.();
      sock.end?.(undefined);
      sock.ws?.close?.();
    } catch (_) {}
    sock = null;
  }
  if (pgPool) {
    try {
      await pgPool.end();
    } catch (_) {}
    pgPool = null;
  }
}

async function sendWhatsAppMedia({ phone, caption = '', mediaBase64, fileName = 'doordrape-reel.mp4', mimetype = 'video/mp4' }) {
  const ready = await waitForWhatsAppReady(20000);
  if (!ready || !isConnected || !sock) {
    const err = new Error('WhatsApp socket is not connected. Scan QR or wait for reconnection.');
    err.code = 'WHATSAPP_DISCONNECTED';
    throw err;
  }

  const cleaned = normalizePhoneDigits(phone);
  if (!cleaned || cleaned.length < 10) {
    const err = new Error('Invalid recipient phone number.');
    err.statusCode = 400;
    throw err;
  }
  if (!mediaBase64) {
    const err = new Error('Media payload is required.');
    err.statusCode = 400;
    throw err;
  }

  const buffer = Buffer.from(mediaBase64, 'base64');
  const runSend = async () => {
    const jid = await resolveTargetJid(cleaned);
    const attemptSend = async (targetJid) => {
      const msgPayload = mimetype.startsWith('image/')
        ? { image: buffer, caption }
        : { video: buffer, caption, mimetype, fileName };
      const sent = await sock.sendMessage(targetJid, msgPayload);
      if (sent?.key?.id && sent?.message) {
        rememberSentMessage(sent.key.id, sent.message);
      }
      return {
        success: true,
        messageId: sent?.key?.id,
        jid: targetJid,
        bytes: buffer.length,
        timestamp: Date.now(),
      };
    };

    try {
      return await attemptSend(jid);
    } catch (error) {
      const errText = String(error?.message || '');
      if (/connection closed|timed out|not authenticated/i.test(errText)) {
        const recovered = await waitForWhatsAppReady(12000);
        if (recovered) {
          return await attemptSend(jid);
        }
      }
      const isBadRequest = error?.output?.statusCode === 400 || /bad-request/i.test(errText);
      const fallbackJid = `${cleaned}@s.whatsapp.net`;
      if (isBadRequest && jid !== fallbackJid) {
        jidCache.delete(cleaned);
        return await attemptSend(fallbackJid);
      }
      throw error;
    }
  };

  const prev = sendQueues.get(cleaned) || Promise.resolve();
  const next = prev.then(runSend, runSend);
  const cleanup = next.finally(() => {
    if (sendQueues.get(cleaned) === cleanup) {
      sendQueues.delete(cleaned);
    }
  });
  sendQueues.set(cleaned, cleanup);
  return next;
}

module.exports = {
  startWhatsApp,
  sendWhatsAppOtp,
  sendWhatsAppMedia,
  reconnectWhatsApp,
  shutdownWhatsApp,
  getStatus,
  getAuthState,
};
