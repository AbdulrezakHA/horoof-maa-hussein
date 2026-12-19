/**
 * خادم حروف مع حسين.
 *
 *   node server/index.js            # يعمل على http://0.0.0.0:3000
 *   node server/index.js --port 8080
 *
 * بدون أي اعتمادات خارجية — Node 18+ فقط.
 *
 * الأدوار:
 *   /            صفحة اختيار الدور
 *   /screen      الشاشة الكبيرة (لل-projector أو التلفاز)
 *   /referee     واجهة الحكم (الهاتف)
 *   /buzzer      جرس اللاعب (الهاتف) — ?team=a أو ?team=b
 * يُربط الجهازان عبر WebSocket على /ws
 *
 * ملاحظة: إذا كان المنفذ المطلوب مشغولاً ينتقل الخادم تلقائياً للمنفذ التالي،
 * و /api/network يعيد المنفذ الفعلي (ACTIVE_PORT) الذي بُنيت عليه رموز QR.
 */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import net from "node:net";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

import { WsServer } from "./ws.js";
import { createHosting } from "./hosting.js";
import { createResultReview } from "./result-review.js";
import { createSuggestions } from "./suggestions.js";
import { newHuroof, runHuroof, letterView } from "./host-huroof.js";
import { createDrawChannel } from "./draw-channel.js";
import { pickDescriber, tabooVerdict, skipsLeft } from "../shared/taboo.js";
import { pickDrawPlayer, DRAW_ACTIVE } from "../shared/draw.js";
import { createDrawDealer, listDrawPacks, loadDrawPack, saveDrawPack, deleteDrawPack, parseDrawWords, loadDrawWords } from "./draw-words.js";
import { answerIndex, matchAnswer, answerKey, DRAW_ANSWER_LENGTH } from "../shared/answers.js";
import { listCodenamesPacks, loadCodenamesPack, saveCodenamesPack, deleteCodenamesPack, parseCodenamesWords, dealCodenames, loadCodenamesWords } from "./codenames-words.js";
import { isCodenamesSpy, codenamesLeft, CODENAMES_SIZE } from "../shared/codenames.js";
import { PHOTO_MODES, PHOTO_GAMES, PHOTO_ANSWER_LENGTH, photoDeadline, photoTiles, shiftPhotoGame, clonePhotos } from "../shared/photos.js";
import { createPhotosAdmin } from "./photos-admin.js";
import { PHOTOS_DIR, PHOTOS_IMAGES, photoAnswers, photoPacks, photoPool, photoQueue, photoPick, photoSelection, photoTileOrder, photoCredits } from "./photos-bank.js";
import { startTunnel } from "./tunnel.js";
import { UPDATE_EXIT, currentVersion, checkLatest, download as downloadUpdate, lastResult } from "./updater.js";
import { listTabooPacks, loadTaboo, saveTaboo, deleteTaboo, buildTabooDeck, parseTaboo } from "./taboo-packs.js";
import { listGhareebFields, loadGhareeb, saveGhareeb, deleteGhareeb, buildGhareebPairs, parseGhareeb } from "./ghareeb-words.js";
import { createGhareeb, ghareebPickTurn, validGhareebGuess } from "../shared/ghareeb.js";
import { listFibPacks, loadFib, saveFib, deleteFib, buildFibDeck, parseFib } from "./fib-questions.js";
import { fibDoubleOdds, FIB_ANSWER_MAX } from "../shared/fib.js";
import { listTruthPacks, loadTruth, saveTruth, deleteTruth, parseTruth, truthHands, buildTruthDeck } from "./truth-statements.js";
import { truthDeadline, shiftTruth, cloneTruth } from "../shared/truth.js";
import {
  createState,
  holdRefereeClock,
  applyAction,
  pickQuestion,
  hasQuestionsFor,
  findWinner,
  shuffleBoardLetters,
  normalizeBoardLetters,
  randomBoardLetters,
} from "../shared/engine.js";
import {
  listPresets,
  listPresetIds,
  loadPreset,
  savePreset,
  createPreset,
  duplicatePreset,
  deletePreset,
  presetExists,
  parseSheet,
  serializeSheet,
  buildBankFromPresets,
  countsFromBank,
  migrateLegacy,
  PRESETS_DIR,
} from "./presets.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, "..");

/* ------------------------------------------------------------------ */
/*  الإعدادات                                                           */
/* ------------------------------------------------------------------ */

const args = process.argv.slice(2);
const getArg = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};

const PORT = Number(getArg("port", process.env.PORT || 3000));
const HOST = getArg("host", process.env.HOST || "0.0.0.0");
// --open-screen: بعد بدء الخادم يفتح الشاشة الكبيرة على المنفذ الفعلي (يستخدمه ابدأ-اللعبة.bat)
const OPEN_SCREEN = args.includes("--open-screen");
// --no-save: لا يحفظ اللعبة على القرص (للاختبارات — حتى لا تُكتب فوق لعبتك الحقيقية)
const SAVE_STATE = !args.includes("--no-save");
const READ_ONLY_BANKS = args.includes("--read-only-banks");
// وضع الأونلاين (خادم خارجي مثل Render): كل سهرة في غرفتها برمز، ولا «main» مشتركة
const ONLINE = args.includes("--online") || process.env.ONLINE === "1" || Boolean(process.env.RENDER);
// كلمة سر صفحات الإدارة أونلاين (تعديل الأسئلة والكلمات)
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "";
const PUBLIC_URL = getArg("public-url", process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || "").replace(/\/$/, "");
// --no-tunnel: بلا رابط الإنترنت (الشبكة المحلية فقط — للاختبارات)
const USE_TUNNEL = !args.includes("--no-tunnel") && !PUBLIC_URL && !ONLINE;
// حالة الطريق الثاني (رابط الإنترنت): off | downloading | starting | ok | error
let TUNNEL = { status: USE_TUNNEL ? "starting" : "off", url: null, error: null };

// المنفذ الفعلي بعد الاستماع — يختلف عن PORT إذا كان مشغولاً
// (لازم نستخدمه في /api/network وإلا توجّه رموز QR إلى منفذ خاطئ)
let ACTIVE_PORT = PORT;
let serverStarted = false;

// المنفذ القصير (80): يكتب صاحب التلفاز رقم عنوان الكمبيوتر وحده، فيُحوَّل إلى منفذ اللعبة.
// إن كان مشغولاً ببرنامج آخر يبقى الرابط الأطول (…:3000/tv).
const SHORT_PORT = Number(getArg("short-port", HOST === "0.0.0.0" && !ONLINE ? 80 : 0));
let ACTIVE_SHORT_PORT = null;

const PATHS = {
  "/": "public/index.html",
  "/index.html": "public/index.html",
  "/screen": "public/screen.html",
  "/screen.html": "public/screen.html",
  // رابط قصير يُكتب بالريموت على التلفاز
  "/tv": "public/screen.html",
  "/referee": "public/referee.html",
  "/referee.html": "public/referee.html",
  "/buzzer": "public/buzzer.html",
  // صفحة اللاعب: رمز QR واحد للجميع — يكتب اسمه ويختار فريقه
  "/play": "public/buzzer.html",
  "/play.html": "public/buzzer.html",
  "/buzzer.html": "public/buzzer.html",
  "/presets": "public/presets.html",
  "/taboo-packs": "public/taboo-packs.html",
  "/draw-words": "public/draw-words.html",
  "/draw-words.html": "public/draw-words.html",
  "/codenames-words": "public/codenames-words.html",
  "/codenames-words.html": "public/codenames-words.html",
  "/ghareeb-words": "public/ghareeb-words.html",
  "/ghareeb-words.html": "public/ghareeb-words.html",
  "/fib-questions": "public/fib-questions.html",
  "/fib-questions.html": "public/fib-questions.html",
  "/truth-statements": "public/truth-statements.html",
  "/truth-statements.html": "public/truth-statements.html",
  "/design": "public/design.html",
  "/photo-credits": "public/photo-credits.html",
  "/photos-bank": "public/photos-bank.html",
  "/photo-credits.html": "public/photo-credits.html",
  "/presets.html": "public/presets.html",
};

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
};

/* ------------------------------------------------------------------ */
/*  البيانات                                                            */
/* ------------------------------------------------------------------ */

function readJson(rel, fallback) {
  try {
    return JSON.parse(fs.readFileSync(path.join(ROOT, rel), "utf8"));
  } catch (err) {
    console.error(`[تحذير] تعذّر قراءة ${rel}: ${err.message}`);
    return fallback;
  }
}

const DEFAULT_BOARD = readJson("data/board.json", {
  rows: 5,
  cols: 5,
  teams: {
    a: { name: "الفريق الأول", color: "#6965ae", goals: [["top"], ["bottom"]] },
    b: { name: "الفريق الثاني", color: "#4b9cbf", goals: [["left"], ["right"]] },
  },
  edges: { top: [], bottom: [], left: [], right: [] },
  cells: [],
});

const BANK = readJson("data/questions.json", {});

// نُهاجر الملف القديم إلى presets/ مرة واحدة (إن لم توجد مجموعات بعد)
try {
  if (!READ_ONLY_BANKS) {
    const mig = migrateLegacy();
    if (mig.migrated) console.log(`[مجموعات] تم تحويل data/questions.json إلى presets/${mig.id}.tsv (${mig.total} سؤال)`);
  }
} catch (err) {
  console.error("[تحذير] تعذّر ترحيل الأسئلة القديمة:", err.message);
}

/* ------------------------------------------------------------------ */
/*  الغرف (Rooms)                                                       */
/* ------------------------------------------------------------------ */

const rooms = new Map();

/* ---------------- حفظ اللعبة على القرص ---------------- */
// كل تغيير يُحفظ في data/state.json، فإغلاق الخادم (أو انقطاع الكهرباء) لا يضيّع اللوحة والنقاط.

const STATE_FILE = path.resolve(
  getArg("state-file", path.join(path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), "data", "state.json"))
);
const RECOVERY_FILES = [STATE_FILE + ".pending.tmp", STATE_FILE + ".pending2.tmp"];
const fileBusy = err => ["EPERM", "EBUSY", "EACCES"].includes(err.code);
let saveTimer = null;
let saveRetry = null;
let shuttingDown = false;

// كلمات «خربشة» التي رُسمت (مع ملف الحالة، ولا تُكتب مع --no-save)
const drawDealer = createDrawDealer({ file: SAVE_STATE ? path.join(path.dirname(STATE_FILE), "draw-used.json") : null });

function saveStateSoon(room) {
  // نجمع التغييرات من أول خط مكتمل، فلا يؤخّر الرسم المتواصل الحفظ إلى نهاية الدور.
  if (!SAVE_STATE || shuttingDown || room.id !== "main" || saveTimer) return;
  clearTimeout(saveRetry);
  saveTimer = setTimeout(() => saveState(room), 250);
}

function saveState(room, retry = 0) {
  saveTimer = null;
  clearTimeout(saveRetry);
  try {
    const d = room.state.draw;
    const drawing = d.card && d.phase !== "over" && d.turn === room.drawTurn ? room.drawChannel.log.ops : undefined;
    fs.writeFileSync(STATE_FILE + ".tmp", JSON.stringify({ savedAt: room.recoveryAt || Date.now(), mode: room.mode, state: room.state,
      review: room.recoveryAt ? room.savedReview : room.review.snapshot(), drawing, rotation: room.hosting.rotation() }));
    // قد يحجز ويندوز ملف الحالة وملف الاسترداد أثناء قراءتهما معاً.
    // جرّب اسماً آخر للّقطة المكتملة بدلاً من فقد آخر قرار عند الإغلاق.
    let saved;
    for (const target of [STATE_FILE, ...RECOVERY_FILES]) {
      try {
        fs.renameSync(STATE_FILE + ".tmp", target);
        saved = target;
        break;
      } catch (err) {
        if (!fileBusy(err) || target === RECOVERY_FILES.at(-1)) throw err;
      }
    }
    if (saved !== STATE_FILE) {
      if (!shuttingDown && retry < 5) saveRetry = setTimeout(() => saveState(room, retry + 1), 40 * 2 ** retry);
      else console.warn("حُفظت الجلسة في ملف الاسترداد لحين إتاحة ملف الحالة.");
    } else {
      for (const file of RECOVERY_FILES) {
        if (!fs.existsSync(file)) continue;
        try { fs.unlinkSync(file); } catch (err) {
          if (err.code !== "ENOENT" && !fileBusy(err)) console.warn("تعذّر تنظيف ملف الاسترداد:", err.message);
        }
      }
    }
    // لا نعيد كتابة سجلّي الصور والمعلومات مع كل دفعة من خطوط الرسم.
    if (room.photosSeenChanged) {
      fs.writeFileSync(PHOTOS_SEEN_FILE, JSON.stringify([...room.photosSeen]));
      room.photosSeenChanged = false;
    }
    if (room.truthSeenChanged) {
      fs.writeFileSync(TRUTH_SEEN_FILE, JSON.stringify([...room.truthSeen]));
      room.truthSeenChanged = false;
    }
  } catch (err) {
    console.log("  [!]  تعذّر حفظ اللعبة:", err.message);
  }
}

// صور عُرضت (بترتيب العرض): لا تعود حتى تنفد، ولو أُغلقت اللعبة أو حُدّثت
const PHOTOS_SEEN_FILE = path.join(path.dirname(STATE_FILE), "photos-seen.json");
function loadPhotosSeen() {
  if (!SAVE_STATE) return new Set();
  try {
    return new Set(JSON.parse(fs.readFileSync(PHOTOS_SEEN_FILE, "utf8")).map(String));
  } catch {
    return new Set();
  }
}

// ومعلومات «كذبة ولا حقيقة؟» التي ظهرت: لا تعود حتى تنفد
const TRUTH_SEEN_FILE = path.join(path.dirname(STATE_FILE), "truth-seen.json");
function loadTruthSeen() {
  if (!SAVE_STATE) return new Set();
  try {
    return new Set(JSON.parse(fs.readFileSync(TRUTH_SEEN_FILE, "utf8")).map(String));
  } catch {
    return new Set();
  }
}

/** ثبّت آخر تغييرات الجلسة والوقت المتبقي قبل الإغلاق العادي أو التحديث. */
function flushState() {
  clearTimeout(saveTimer);
  const room = rooms.get("main");
  if (!SAVE_STATE || !room) return;
  if (shuttingDown && room.drawChannel.log.live) room.drawChannel.settle();
  saveState(room);
}

// خزّن الحالة مرة واحدة قبل أن تتحول مغادرة الأجهزة عند الإغلاق إلى أحداث لعب.
function finishSession() {
  if (shuttingDown) return;
  shuttingDown = true;
  flushState();
}

/** يقرأ آخر لعبة محفوظة (إن وُجدت) ويجهّزها للاستئناف بأمان. */
function loadSavedState(board) {
  if (!SAVE_STATE) return null;
  try {
    const read = file => {
      try {
        const data = JSON.parse(fs.readFileSync(file, "utf8"));
        if (data?.state?.teams && board.cells.every(c => data.state.cells?.[c.id])) return data;
      } catch { /* ملف غائب أو غير مكتمل: جرّب اللقطة الأخرى */ }
      return null;
    };
    let snapshot = read(STATE_FILE);
    for (const file of RECOVERY_FILES) {
      const pending = fs.existsSync(file) && read(file);
      if (pending && (!snapshot || Number(pending.savedAt) > (Number(snapshot.savedAt) || 0))) snapshot = pending;
    }
    if (!snapshot) return null;
    const savedAt = Number(snapshot?.savedAt) || Date.now();
    const saved = snapshot?.state;
    const fresh = createState(board);
    const st = { ...fresh, ...saved, current: { ...fresh.current, ...saved.current } };
    st.current.timer = { ...fresh.current.timer, ...saved.current?.timer };
    st.current.buzz = { ...fresh.current.buzz, ...saved.current?.buzz };
    // ساعة المضيف مستقلة (huroof.until). في نظام الحكم نجمّد الدور حتى الرجوع للّوحة.
    if (snapshot.mode !== "host") holdRefereeClock(st.current, savedAt);
    st.screen = { ...fresh.screen, ...(saved.screen || {}), lobby: true };
    st.players = saved.players || {};
    st.night = { a: 0, b: 0, ...(saved.night || {}) };
    st.taboo = { ...fresh.taboo, ...(saved.taboo || {}) };
    st.ghareeb = { ...fresh.ghareeb, ...(saved.ghareeb || {}) };
    st.fib = { ...fresh.fib, ...(saved.fib || {}) };
    st.draw = { ...fresh.draw, ...(saved.draw || {}) };
    st.codenames = { ...fresh.codenames, ...(saved.codenames || {}) };
    st.photos = clonePhotos(saved.photos);
    st.truth = cloneTruth(saved.truth);
    // دور «كذبة ولا حقيقة؟» كان جارياً: يُستأنف موقوفاً
    if (st.truth.phase === "turn" && !st.truth.pausedAt) {
      st.truth.pausedAt = savedAt;
      st.truth.autoPause = false;
    }
    // مباراة صور كانت تجري: تُستأنف موقوفة (الحكم يضغط «استئناف»)
    {
      for (const m of PHOTO_MODES) {
        const g = st.photos[m];
        if (!g.pausedAt && ["rapid", "reveal", "answer"].includes(g.phase)) g.pausedAt = savedAt;
      }
    }
    // وقت جاسوس «الأسماء السرّية» كان يجري: يُستأنف موقوفاً بما تبقّى منه
    if (st.codenames.timer?.running) {
      st.codenames.timer = { running: false, total: st.codenames.timer.total, endsAt: 0, remaining: Math.max(st.codenames.participants ? 0 : 1000, st.codenames.timer.endsAt - savedAt) };
    }
    if (snapshot.mode === "host") {
      for (const game of [st.codenames, st.ghareeb]) {
        // الاستعداد فاصل محفوظ أصلاً، لا تحوّله إلى إيقاف يحجب نتيجة الدور السابق.
        if (!game.participants || game.phase === "over" || game.paused || game.awaiting || game === st.codenames && snapshot.review?.ballot) continue;
        game.paused = true;
        if (game.until) {
          game.remaining = Math.max(0, game.until - savedAt);
          game.until = 0;
        }
      }
    }
    // دور «خربشة» كان جارياً: يُستأنف موقوفاً بما تبقّى من وقته
    if (st.draw.timer?.running) {
      st.draw.timer = { running: false, total: st.draw.timer.total, endsAt: 0, remaining: Math.max(st.draw.participants ? 0 : 1000, st.draw.timer.endsAt - savedAt) };
      st.draw.pausedFrom = st.draw.phase;
      st.draw.phase = "paused";
    }
    // سؤال «الجواب المخادع» كان جارياً: يُستأنف موقوفاً بما تبقّى من وقته
    if (st.fib.timer?.running) {
      st.fib.timer = { running: false, total: st.fib.timer.total, endsAt: 0, remaining: Math.max(snapshot.mode === "host" ? 0 : 1000, st.fib.timer.endsAt - savedAt) };
      st.fib.paused = true;
    }
    // دور «الكلمة الممنوعة» كان جارياً: يُستأنف موقوفاً بما تبقّى من وقته
    if (st.taboo.phase === "turn" && st.taboo.timer?.endsAt) {
      const remaining = Math.max(st.taboo.participants ? 0 : 1000, st.taboo.timer.endsAt - savedAt);
      st.taboo.timer = { running: false, total: st.taboo.timer.total, endsAt: 0, remaining };
      st.taboo.phase = "paused";
    }
    return { state: st, savedAt, mode: snapshot.mode === "host" ? "host" : null, review: snapshot.review, drawing: snapshot.drawing, rotation: snapshot.rotation };
  } catch {
    return null;
  }
}

function getRoom(id = "main") {
  if (!rooms.has(id)) {
    // كل غرفة تبدأ بلوحة عشوائية: ٢٥ حرفاً من الحروف الأساسية الـ٢٨ (بلا تكرار) في مواقع عشوائية.
    const board = randomBoardLetters(normalizeBoardLetters(structuredClone(DEFAULT_BOARD)));
    const snapshot = id === "main" ? loadSavedState(board) : null;
    const saved = snapshot?.state;
    if (saved) console.log("  [OK] استُؤنفت آخر لعبة محفوظة (اللوحة والنقاط واللاعبون).");
    rooms.set(id, {
      id,
      board,
      bank: buildBankFromPresets(saved?.presets?.active || []),
      bankKey: JSON.stringify(saved?.presets?.active || []),
      pools: {},
      state: saved || createState(board),
      mode: snapshot?.mode || null,
      hostId: null,
      drawChannel: createDrawChannel(() => saveStateSoon(room)),
      drawTurn: saved?.draw?.turn || 0, // آخر دور فُتحت له ورقة
      clients: new Set(),
      playerKeys: new Map(), // سرّ كل جوال لاعب، كي لا ينتحل أحد هويته
      emptySince: Date.now(),
      // يتغير عند إعادة تشغيل الخادم؛ لا يُرسل إلا إلى شاشة العرض.
      pairCode: String(crypto.randomInt(100000, 1000000)),
      timerHandle: null,
      undo: [], // نسخ سابقة من الحالة للتراجع عن آخر قرار
      undoAt: new WeakMap(), // متى أُخذت كل نسخة
      photosSeen: id === "main" ? loadPhotosSeen() : new Set(),
      truthSeen: id === "main" ? loadTruthSeen() : new Set(),
    });
    const room = rooms.get(id);
    if (saved?.draw?.card && saved.draw.phase !== "over" && Array.isArray(snapshot.drawing)) room.drawChannel.log.ops = snapshot.drawing;
    if (room.mode === "host") {
      room.recoveryAt = snapshot.savedAt;
      room.savedReview = snapshot.review;
    }
    room.state.huroof ||= newHuroof();
    if (room.mode === "host" && room.state.game === "huroof" && room.state.huroof.phase !== "result" && room.state.huroof.until && !room.state.huroof.paused) {
      room.state.huroof.paused = snapshot.savedAt || Date.now();
    }
    room.hosting = createHosting(room, {
      rotation: snapshot?.rotation,
      recover() {
        if (!room.recoveryAt) return;
        const delta = Math.max(0, Date.now() - room.recoveryAt);
        const st = room.state;
        const g = st.photos[PHOTO_GAMES[st.game]] || st[st.game];
        if (g?.nextAt) g.nextAt += delta;
        if (st.game === "taboo" && g.trial) g.trial.until += delta;
        if (st.game === "huroof" && g.phase === "result" && !g.paused) g.until += delta;
        room.recoveryAt = 0;
        room.review.restore(room.savedReview, delta);
        room.savedReview = null;
      },
      onlineIds: onlinePlayerIds, apply: handleAction, checkContent,
      publish(r) { broadcast(r); saveStateSoon(r); },
      rotatePairCode(r) { r.pairCode = String(crypto.randomInt(100000, 1000000)); },
    });
    room.review = createResultReview(room, {
      online: onlinePlayerIds,
      update() {
        // قد يبدأ تصويت النتيجة بينما طلب إداري معلّق. لا يُستأنف طلب قديم بأصوات سابقة.
        if (room.review.active()) room.hosting.clearConsent();
        // عند رفض الاعتراض يبقى التخمين في الدور نفسه، وقد غاب كل المخمّنين أثناء الاقتراع.
        if (!room.review.active() && room.state.game === "codenames") room.hosting.presence();
        scheduleTimer(room);
        broadcast(room);
        saveStateSoon(room);
      },
      pass() { handleAction(room, { type: "codenamesPass", payload: { disputed: true } }); },
      suggest(item) { if (!ONLINE) suggestions.add(item); },
    });
    room.review.sync();
  }
  return rooms.get(id);
}

// لا نسحب بطاقة أو نسجّل استعمالها عند فحص الجاهزية.
function checkContent(game, t) {
  if (game === "draw") {
    const levels = new Set(loadDrawWords(t.packs).map(c => c.level));
    const missing = [1, 2, 3].filter(level => !levels.has(level));
    if (missing.length) return `تنقص كلمات رسم للدرجات: ${missing.join("، ")}`;
  }
  if (game === "taboo" && distinctTabooCards(buildTabooDeck(t.packs)).length < 2) return "أضيفوا كلمتين مختلفتين على الأقل لتوفير بديل عند تعادل المحاكمة";
  if (game === "ghareeb" && !buildGhareebPairs(t.fields).length) return "أضيفوا زوج كلمات للغريب";
  if (game === "codenames" && loadCodenamesWords().length < CODENAMES_SIZE) return `تحتاج الخريطة إلى ${CODENAMES_SIZE} كلمة مختلفة`;
  if (game === "fib" && !buildFibDeck(t.packs).length) return "أضيفوا أسئلة للجواب المخادع";
  if (game === "truth" && buildTruthDeck(t.config.packs).length < 4) return "يلزم توفر أربع معلومات على الأقل";
  const mode = PHOTO_GAMES[game];
  if (mode === "rapid" && t.phase === "handoff") {
    // اليد الثانية مقرّرة من بداية المباراة. لا تُستبدل بصور اليد الأولى عند غياب ملف.
    const available = photoSelection(mode, t.config.packs, t.config.audience);
    return t.second.every(id => available.has(id)) ? "" : "تعذّر تحميل صورة من دور الفريق الثاني · أعيدوا الملفات المفقودة ثم استعدّوا من جديد";
  }
  if (mode && photoPool(mode, t.config.packs, t.config.audience).length < (mode === "rapid" ? 2 : 1)) {
    return mode === "rapid" ? "يلزم توفر إجابتين مختلفتين لهما صور" : "لا توجد صور متاحة للعب";
  }
  return "";
}

/** الغرفة المطلوبة. محلياً تُنشأ عند الطلب؛ أونلاين لا توجد إلا ما أُنشئ من شاشة البداية. */
function findRoom(id = "main") {
  return ONLINE ? rooms.get(String(id)) || null : getRoom(id);
}

const MAX_ROOMS = 100;
const ROOM_IDLE_MS = 2 * 60 * 60 * 1000;

/** غرفة أونلاين جديدة: رمز من ٥ أرقام، ومفتاح سري يبقى عند منشئها وحده. */
function createOnlineRoom() {
  if (rooms.size >= MAX_ROOMS) sweepRooms(0);
  if (rooms.size >= MAX_ROOMS) return null;
  let id;
  do id = String(crypto.randomInt(10000, 100000));
  while (rooms.has(id));
  const room = getRoom(id);
  room.hostKey = crypto.randomBytes(18).toString("base64url");
  return room;
}

/** يحذف الغرف التي لا متصل بها منذ مدّة. */
function sweepRooms(idleMs = ROOM_IDLE_MS) {
  for (const [id, room] of rooms) {
    if (room.clients.size || Date.now() - room.emptySince < idleMs) continue;
    clearTimeout(room.timerHandle);
    clearTimeout(room.tabooHandle);
    clearTimeout(room.drawHandle);
    clearTimeout(room.ghareebHandle);
    clearTimeout(room.codenamesHandle);
    clearTimeout(room.fibHandle);
    room.hosting.cancel();
    room.review.clear();
    clearTimeout(room.photosHandle);
    clearTimeout(room.truthHandle);
    rooms.delete(id);
  }
}
if (ONLINE) setInterval(sweepRooms, 10 * 60 * 1000).unref();

function sameSecret(given, secret) {
  if (!secret || typeof given !== "string") return false;
  const hash = (x) => crypto.createHash("sha256").update(x).digest();
  return crypto.timingSafeEqual(hash(given), hash(secret));
}

/** عنوان صاحب الطلب (خلف وسيط الاستضافة يأتي في X-Forwarded-For). */
function clientIp(req) {
  const forwarded = ONLINE ? String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() : "";
  return forwarded || req.socket.remoteAddress || "?";
}

/* حدّ للمحاولات (تخمين الرموز وكلمة السر، وإغراق الخادم بالغرف) */
const attempts = new Map();
const ATTEMPT_WINDOW_MS = 10 * 60 * 1000;
function attemptsOf(key) {
  let a = attempts.get(key);
  if (!a || Date.now() - a.since > ATTEMPT_WINDOW_MS) {
    a = { n: 0, since: Date.now() };
    attempts.set(key, a);
  }
  return a;
}
const tooMany = (key, max) => attemptsOf(key).n >= max;
const countAttempt = (key) => void attemptsOf(key).n++;

/**
 * محلياً: هل الاتصال من الكمبيوتر المشغِّل للعبة نفسه؟ شاشته وحدها ترى رمز الحكم.
 * رابط الإنترنت (cloudflared) يصل من 127.0.0.1 أيضاً لكنه يحمل ترويسات التمرير.
 * وصفحة من موقع آخر مفتوحة في متصفح هذا الكمبيوتر تفضحها ترويسة Origin.
 */
function isHostComputer(req) {
  if (req.headers["x-forwarded-for"] || req.headers["cf-connecting-ip"]) return false;
  const own = new Set(["127.0.0.1", "::1", "localhost"]);
  for (const list of Object.values(os.networkInterfaces())) for (const n of list || []) own.add(n.address);
  if (!own.has(String(req.socket.remoteAddress || "").replace(/^::ffff:/, ""))) return false;
  if (!req.headers.origin) return true;
  try {
    return own.has(new URL(req.headers.origin).hostname.replace(/^\[|\]$/g, ""));
  } catch {
    return false;
  }
}

/** صفحات الإدارة أونلاين: كلمة سر (يطلبها المتصفح بنفسه). القوائم بلا محتوى تبقى للحكم. */
const OPEN_ADMIN_LISTS = new Set(["/api/presets", "/api/taboo/packs", "/api/ghareeb/packs", "/api/fib/packs", "/api/draw/packs", "/api/codenames/packs", "/api/truth/packs"]);
function adminAllowed(req, res, pathname) {
  if (req.method === "GET" && OPEN_ADMIN_LISTS.has(pathname)) return true;
  // بنك المعلومات مشترك على الخادم. لا نعرض الحلول أو نعدّلها أثناء مباراة مضيف.
  if ([...rooms.values()].some(r => r.hosting.locked() && pathname.startsWith(`/api/${PHOTO_GAMES[r.state.game] ? "photos" : r.state.game === "huroof" ? "presets" : r.state.game}/`))) {
    json(res, 403, { ok: false, error: "تتاح إدارة المعلومات بعد انتهاء المباراة." });
    return false;
  }
  if (!ONLINE) return true;
  if (!ADMIN_PASSWORD) {
    json(res, 403, { ok: false, error: "الإدارة مقفلة: لم تُضبط ADMIN_PASSWORD على الخادم" });
    return false;
  }
  const key = `admin:${clientIp(req)}`;
  if (tooMany(key, 15) || tooMany("admin:*", 200)) {
    json(res, 429, { ok: false, error: "محاولات كثيرة — انتظر قليلاً" });
    return false;
  }
  const header = String(req.headers.authorization || "");
  if (header.startsWith("Basic ")) {
    const decoded = Buffer.from(header.slice(6), "base64").toString("utf8");
    if (sameSecret(decoded.slice(decoded.indexOf(":") + 1), ADMIN_PASSWORD)) return true;
    countAttempt(key);
    countAttempt("admin:*");
  }
  res.writeHead(401, {
    "Content-Type": "application/json; charset=utf-8",
    "WWW-Authenticate": 'Basic realm="admin", charset="UTF-8"',
  });
  res.end(JSON.stringify({ ok: false, error: "تلزم كلمة سر الإدارة" }));
  return false;
}

/** المتصلون الآن من اللاعبين (وأجراس الفرق القديمة). */
function onlinePlayerIds(room) {
  const ids = new Set();
  for (const c of room.clients) {
    if (c.meta.role === "player" && c.meta.playerId) ids.add(c.meta.playerId);
    if (c.meta.role === "buzzer") ids.add(`team:${c.meta.team || "a"}`);
  }
  return [...ids];
}

/**
 * سرّية «الكلمة الممنوعة»: الكلمة تصل لجوال الشارح والحكم فقط،
 * والكلمات الممنوعة (بلا الكلمة) تصل للفريق الآخر فقط، وفريق الشارح والشاشة لا يرون إلا الموضوع.
 */
function tabooFor(st, client) {
  let t = st.taboo;
  if (t?.participants) {
    const id = client?.meta?.playerId;
    const q = t.trial;
    const trial = q ? { reason: q.reason, until: q.until, count: Object.keys(q.votes).length, total: q.eligible.length,
      canVote: q.eligible.includes(id) && !Object.hasOwn(q.votes, id) } : null;
    const failures = t.failures[id] || 0;
    t = { ...t, trial, failures: undefined, myFailures: failures, canChallenge: t.phase === "turn" && !t.challenged &&
      t.participants.includes(id) && t.describer?.id !== id && failures < 3 };
    if (["paused", "trial", "ready"].includes(t.phase)) return { ...t, card: null };
  }
  if (!t?.card || client?.meta?.role === "referee") return t;
  if (t.phase === "ready") return { ...t, card: null }; // بطاقة الدور القادم: للحكم فقط
  if (!["turn", "paused"].includes(t.phase)) return t; // بعد انتهاء الدور: الكلمات مكشوفة للجميع
  const topicOnly = { id: t.participants ? t.cardNo : t.card.id, topic: t.card.topic, icon: t.card.icon };
  let card = topicOnly;
  if (client?.meta?.role === "player") {
    const me = client.meta.playerId;
    const myTeam = st.players?.[me]?.team;
    if (me && me === t.describer?.id) card = t.card;
    else if (myTeam && myTeam !== t.turnTeam && (!t.participants || t.participants.includes(me))) card = { ...topicOnly, forbidden: t.card.forbidden };
  }
  return { ...t, card };
}

/**
 * سرّية «في بينا غريب»:
 *  - الهوية (من الغريب) وكلمته تصل للحكم وحده — لا للشاشة ولا للاعبين ولا حتى للغريب نفسه.
 *  - أوراق التصويت وسجلها لا تُكشف أثناء الجولة؛ تُكشف للجميع حين تُحسم الجولة وعند نهاية اللعبة.
 */
function ghareebFor(st, client) {
  const g = st.ghareeb;
  if (!g) return g;
  const role = client?.meta?.role || "";
  if (role === "referee") return g;
  if (g.phase === "over") return g;

  // حُسمت الجولة: يُكشف للجميع من الغريب وكل التصويتات السابقة
  const reveal = g.phase === "result";

  const pid = client?.meta?.playerId || null;
  const me = pid ? st.players?.[pid] : null;
  const team = me?.team === "a" || me?.team === "b" ? me.team : null;

  // كلمة كل لاعب على حدة: الغريب يرى كلمته المختلفة ويظنّها هي الكلمة المشتركة،
  // ولا أحد — ولا الغريب نفسه — يعرف أنه الغريب؛ الحكم وحده يرى ذلك.
  let myWord = "";
  if (me && g.word && !g.paused && !g.awaiting && (!g.participants || g.participants.includes(pid))) {
    const oddId = g.mode === "ffa" ? g.odd?.a : team ? g.odd?.[team] : null;
    const oddWord = g.mode === "ffa" ? g.oddWord?.a : team ? g.oddWord?.[team] : "";
    myWord = oddId && oddId === pid && oddWord ? oddWord : g.word;
  }

  const myVote =
    (g.phase === "p2" ? (team && g.ballots?.[team]?.[pid]) || "" : g.ballots?.all?.[pid] || "") ||
    (team ? g.ballots?.[team]?.[pid] || "" : "");

  if (reveal) return { ...g, requestsBy: {}, myWord, myTeam: team };

  // الانتقال التلقائي يطوي آخر نتيجة. أعلن السبب وحده، دون السجل أو أهداف الأصوات.
  const ballot = g.history?.at(-1);
  const announce = g.participants && !g.paused && ballot && !ballot.p2 && (
    (g.phase === "turn" && g.awaiting && ballot.turn === g.n - 1) || (g.phase === "p2" && ballot.turn === g.n));

  return {
    ...g,
    // الكلمة الأساسية وهويات الغريب لا تُرسل لأي جهاز غير جهاز الحكم.
    word: "",
    odd: { a: null, b: null },
    oddWord: { a: "", b: "" },
    ballots: { a: {}, b: {}, all: {} },
    voted: {
      a: Object.keys(g.ballots?.a || {}),
      b: Object.keys(g.ballots?.b || {}),
      all: Object.keys(g.ballots?.all || {}),
    },
    rounds: (g.rounds || []).map((r) => ({ n: r.n, winner: r.winner, reason: r.reason })),
    history: [],
    voteReason: announce ? ballot.reason : "",
    bag: null,
    canGuess: !g.paused && !g.awaiting && g.phase === "guess" && g.guessOpen && g.until > Date.now() && g.odd.a === pid,
    requestsBy: {},
    myWord,
    myTeam: team,
    myVote: g.paused ? "" : myVote,
    lastResult: g.lastResult
      ? { ...g.lastResult, word: "", odd: { a: null, b: null }, oddWord: { a: "", b: "" } }
      : null,
  };
}

/**
 * سرّية «الجواب المخادع» لغير الحكم:
 *  - الجواب الصحيح ومزيفات اللعبة لا تغادر الخادم قبل الكشف.
 *  - أثناء الكتابة: يُعرف من قدّم لا ما كتب. من وجد الصحيح يعرف ذلك وحده.
 *  - أثناء الاختيار: الأجوبة بلا أصحابها، ويُعرف من اختار لا ماذا اختار.
 */
function fibFor(st, client, hosted) {
  const f = st.fib;
  if (!f || client?.meta?.role === "referee") return f;
  const me = client?.meta?.role === "player" ? client.meta.playerId : null;
  if (hosted && f.paused) return {
    ...f, used: [], packs: [], question: null, writes: {}, found: {}, rejected: {}, options: [], votes: {},
    submitted: [], voted: [], myText: "", myVote: "", myFound: false, gains: {}, winners: [],
  };
  const reveal = ["reveal", "score", "over"].includes(f.phase);
  const q = f.question;
  return {
    ...f,
    used: [],
    packs: [],
    question: q && f.phase !== "intro" ? { text: q.text, ...(reveal ? { answer: q.answer } : {}) } : null,
    writes: {},
    submitted: Object.keys(f.writes),
    found: {},
    rejected: {},
    myRejected: me && f.phase === "write" && !f.paused ? f.rejected?.[me] || "" : "",
    myText: (me && f.writes[me]?.text) || "",
    myFound: !!(me && f.found[me]),
    options: reveal ? f.options : f.phase === "vote" ? f.options.map((o) => ({ id: o.id, text: o.text })) : [],
    votes: reveal ? f.votes : {},
    voted: Object.keys(f.votes),
    myVote: (me && f.votes[me]) || "",
  };
}

/**
 * سرّية «خربشة»: الكلمة (والكلمات الثلاث) للرسّام والحكم وحدهما حتى ينتهي الدور.
 * غيرهم يرى درجة الكلمة المختارة، وما كُشف من تلميحات.
 */
function drawFor(st, client) {
  let d = st.draw;
  if (d?.participants) {
    const mine = d.guesses.filter(g => g.playerId === client?.meta?.playerId);
    d = { ...d, guesses: mine.slice(-8), retried: d.answerer?.id === client?.meta?.playerId && d.retried };
    if (d.phase === "paused") return { ...d, guesses: [], hints: [], choices: [], card: null };
  }
  if (!d || !DRAW_ACTIVE.includes(d.phase) || client?.meta?.role === "referee") return d;
  if (client?.meta?.role === "player" && client.meta.playerId === d.drawer?.id) return d;
  return { ...d, choices: [], card: d.card ? { level: d.card.level } : null };
}

/**
 * سرّية «الأسماء السرّية»: نوع البطاقة المخفية (المفتاح) للحكم وللجاسوسين وحدهم.
 * غيرهم يرى نوع ما كُشف فقط. بعد نهاية اللعبة يُكشف المفتاح للجميع.
 */
function codenamesFor(st, client) {
  const c = st.codenames;
  if (c?.participants && (c.paused || c.awaiting)) {
    const previous = c.history?.at(-1);
    let turnResult = null;
    if (c.awaiting && !c.paused && c.phase === "clue" && previous?.turn === c.turn - 1) {
      // آخر بطاقة مكشوفة فقط، ولا تُرسل كلمة التلميح أو بقية الخريطة.
      const pick = previous.picks.at(-1);
      turnResult = { team: previous.team, end: previous.end, pick: previous.end ? null : pick };
    }
    return { ...c, cards: [], votes: {}, history: [], clue: null, last: null, left: codenamesLeft(c), turnResult };
  }
  if (!c?.cards?.length || c.phase === "over" || client?.meta?.role === "referee") return c;
  if (client?.meta?.role === "player" && isCodenamesSpy(st, client.meta.playerId)) return c;
  // عدد الكلمات الباقية لكل فريق معلن (يُرى على البطاقات المطبوعة أيضاً)، والمواقع سرّية
  return { ...c, left: codenamesLeft(c), cards: c.cards.map((k) => (k.open ? k : { word: k.word, kind: null, open: false, by: null })) };
}

// تأكيد العرض يخصّ هذه الصورة فقط، وليس جزءاً من الحفظ أو من صلاحية المضيف اللاعب.
function rapidShown(room, g) {
  return room.rapidShown?.n === g.n && room.rapidShown.since === g.since;
}

// لا نحتفظ إلا بآخر مصغّرة معروضة، ولا نحفظها ضمن حالة المباراة.
function currentPicture(room, frame) {
  const mode = PHOTO_GAMES[room.state.game];
  const g = room.state.photos[mode];
  return g && mode !== "rapid" && mode === frame.mode && !g.pausedAt &&
    ["answer", "reveal", "result"].includes(g.phase) && g.n === frame.n && g.since === frame.since;
}

function sendPicture(room, client) {
  const frame = room.pictureFrame;
  if (!frame || !client.open || client.meta.role !== "player" || client.meta.picture !== frame.mode || client.picturePending) return;
  if (client.socket.writableLength < 65536) return client.send(frame.text);
  // عند بطء الجوال ننتظر تفريغ الإرسال مرة واحدة، ثم نأخذ أحدث لقطة لا المتأخرة.
  client.picturePending = true;
  client.socket.once("drain", () => {
    client.picturePending = false;
    sendPicture(room, client);
  });
}

/** الجوال يتلقى لقطات الكشف من التلفاز. في سمّيها ينتظر تأكيد العرض حتى المصحّح. */
function photosFor(st, client, room) {
  const p = st.photos;
  if (!p || client?.meta?.role === "referee") return p;
  const hide = (g) => {
    const open = g.phase === "result" || g.phase === "end";
    const id = client?.meta?.playerId;
    const phone = client?.meta?.role === "player";
    const judge = phone && g.corrector === id;
    const active = PHOTO_GAMES[st.game] === g.mode;
    const rapid = g.phase === "rapid";
    const shown = rapid && active && !g.pausedAt && rapidShown(room, g);
    const screen = client?.meta?.role === "screen";
    const relay = active && !!g.photo && !g.pausedAt && screen && client.meta.host &&
      !shown && (!!g.corrector || [...room.clients].some(c => c.meta.role === "player" && c.meta.picture === g.mode));
    // في لعبتي الكشف يظل ترتيب القطع وملف الصورة للشاشة حتى عند عرض النتيجة.
    // جوال المصحّح يحتاج البدائل الصحيحة فقط، ولا يحتاج بيانات البنك أو الصيغ القريبة.
    let photo = g.pausedAt && g.participants ? null : g.photo;
    if (photo && !(screen && open)) {
      const correct = shown && judge;
      const source = screen || shown && phone && (judge || client.meta.picture === g.mode);
      photo = { prompt: photo.prompt, answer: open || correct ? photo.answer : "", aliases: correct ? photo.aliases : [],
        ...(source ? { src: photo.src } : {}) };
    }
    const mine = g.attempts?.filter(a => a.playerId === id).at(-1);
    return { ...g, relay, tiles: screen && photo ? g.tiles : [], attempts: [], decisions: [], retried: false,
      feedback: !g.pausedAt && mine?.n === g.n ? mine.status : null,
      queue: [], second: [], left: g.queue?.length || 0, photo };
  };
  return Object.fromEntries(PHOTO_MODES.map((m) => [m, p[m] ? hide(p[m]) : p[m]]));
}

/**
 * سرّية «كذبة ولا حقيقة؟»: جواب المعلومة الحالية وسببها للحكم وحده (يُكشفان في `last` بعد الجواب).
 * اليدان لا تُرسلان لغير الحكم.
 */
function truthFor(st, client) {
  const t = st.truth;
  if (!t || client?.meta?.role === "referee") return t;
  return {
    ...t,
    queue: [],
    second: [],
    left: t.queue?.length || 0,
    item: t.item && !t.pausedAt ? { text: t.item.text, level: t.item.level } : null,
  };
}

/** نسخة الحالة المرسلة لجهاز معيّن (بحسب دوره). */
function stateFor(room, client) {
  let st0 = room.state;
  if (room.mode === "host") {
    if (st0.game === "huroof") st0 = letterView(st0, client);
    else if (client?.meta?.role !== "screen") st0 = { ...st0, cells: {} };
  }
  const taboo = tabooFor(st0, client);
  const ghareeb = ghareebFor(st0, client);
  const fib = fibFor(st0, client, room.mode === "host");
  const draw = drawFor(st0, client);
  const codenames = codenamesFor(st0, client);
  const photos = photosFor(st0, client, room);
  const truth = truthFor(st0, client);
  if (taboo !== st0.taboo || ghareeb !== st0.ghareeb || fib !== st0.fib || draw !== st0.draw || codenames !== st0.codenames || photos !== st0.photos || truth !== st0.truth) {
    return stateForHuroof({ ...st0, taboo, ghareeb, fib, draw, codenames, photos, truth }, client);
  }
  return stateForHuroof(st0, client);
}

function stateForHuroof(st, client) {
  // الجواب لجهاز الحكم وحده؛ غيره (جوال، شاشة، طلب بلا اتصال) لا يرى إلا ما كُشف على الشاشة الكبيرة
  if (client?.meta?.role === "referee") return st;
  const c = st.current;
  // عند استعادة دور الحكم لا تعرض السؤال على الجوالات قبل أن يعود إلى اللوحة.
  if (c.timer.remaining != null || c.buzz.elapsed != null) {
    return { ...st, current: { ...c, question: null, revealed: false, answerRevealed: false, hintRevealed: false }, log: [] };
  }
  const q = c.question;
  return {
    ...st,
    current: {
      ...c,
      question: q
        ? {
            letter: q.letter,
            ...(c.revealed ? { text: q.text, category: q.category } : {}),
            ...(c.hintRevealed ? { hint: q.hint } : {}),
            ...(c.answerRevealed ? { answer: q.answer } : {}),
          }
        : null,
    },
    log: [],
  };
}

function roomSnapshot(room, client = null, session = room.hosting.view()) {
  // الاستعداد للتخمين الأخير لا يعلن هوية الغريب حتى على التلفاز.
  const r = session.readiness;
  if (r?.game === "ghareeb" && r.phase === "guess") {
    const own = id => id === client?.meta?.playerId;
    session = { ...session, readiness: { ...r, eligible: r.eligible.filter(own), waiting: r.waiting.filter(own), absent: [] } };
  }
  return {
    t: "state",
    room: room.id,
    state: { ...stateFor(room, client), session: { ...session, review: room.review.view(client?.meta?.playerId), request: room.hosting.consentFor(client?.meta?.playerId) } },
    board: room.mode === "host" && client?.meta?.role !== "screen" ? null : room.board,
    serverTime: Date.now(),
    peers: {
      screen: [...room.clients].filter((c) => c.meta.role === "screen").length,
      referee: [...room.clients].filter((c) => c.meta.role === "referee").length,
      buzzerA: [...room.clients].filter((c) => c.meta.role === "buzzer" && c.meta.team === "a").length,
      buzzerB: [...room.clients].filter((c) => c.meta.role === "buzzer" && c.meta.team === "b").length,
      // هل الشاشة الكبيرة بملء الشاشة الآن؟ (تُبلغ به الشاشة نفسها)
      players: onlinePlayerIds(room),
      // آخر حالة أبلغت بها نافذة الشاشة (النافذة التي ضُغط عليها F11 هي آخر من يُبلغ)
      screenFullscreen: !!room.screenFullscreen,
    },
    online: ONLINE,
    // رمز الحكم لشاشة المشغِّل وحدها: محلياً شاشة هذا الكمبيوتر، وأونلاين شاشة منشئ الغرفة.
    // غيرها (تلفاز على الشبكة، أو من بيت آخر) شاشة مشاهدة.
    pairing: client?.meta?.role === "screen"
      ? client.meta.host && !room.hostId ? { code: room.pairCode } : { spectator: true }
      : { required: true, verified: !!client?.meta?.verified },
  };
}

function broadcast(room) {
  if (room.pictureFrame && !currentPicture(room, room.pictureFrame)) room.pictureFrame = null;
  const session = room.hosting.view();
  for (const c of room.clients) {
    if (c.open) c.send(JSON.stringify(roomSnapshot(room, c, session)));
  }
}

/* ------------------------------------------------------------------ */
/*  المعالجة                                                           */
/* ------------------------------------------------------------------ */

function scheduleTimer(room) {
  if (room.recoveryAt) return;
  if (room.review.active()) {
    for (const timer of [room.timerHandle, room.drawHandle, room.photosHandle]) clearTimeout(timer);
    return;
  }
  scheduleTabooTimer(room);
  scheduleFibTimer(room);
  scheduleDrawTimer(room);
  scheduleCodenamesTimer(room);
  scheduleGhareebTimer(room);
  schedulePhotosTimer(room);
  scheduleTruthTimer(room);
  if (room.timerHandle) {
    clearTimeout(room.timerHandle);
    room.timerHandle = null;
  }
  if (room.mode === "host" && room.state.game === "huroof") {
    const h = room.state.huroof;
    if (h.until && !h.paused) room.timerHandle = setTimeout(() => handleAction(room, { type: "huroofTick" }), Math.max(0, h.until - Date.now()) + 2);
    return;
  }
  // بعض جلسات الحكم القديمة تستخدم الأجراس قبل اختيار لعبة صراحةً.
  if (room.state.game && room.state.game !== "huroof") return;
  const timer = room.state.current.timer;
  if (!timer.running || !timer.endsAt) return;

  const delay = Math.max(0, timer.endsAt - Date.now());
  room.timerHandle = setTimeout(() => {
    room.timerHandle = null;
    if (!room.state.current.timer.running) return;
    // منطق انتهاء الوقت في المحرّك: قد يبدأ دور اللاعب الثاني تلقائياً
    handleAction(room, { type: "timerEnd" });
  }, delay + 60);
}

/** القرارات التي يمكن التراجع عنها بزر التراجع عند الحكم. */
const UNDOABLE = new Set([
  "award", "unclaim", "noPoint", "buzzCorrect", "buzzWrong", "clear",
  "reset", "shuffle", "declareWinner", "setLetter", "playerRemove", "playerSetTeam",
  "tabooRight", "tabooSkip", "tabooPass", "tabooFoul", "tabooNew", "tabooAdjust", "nightReset", "nightAdjust",
  "drawRight", "drawWrong", "drawFoul", "drawNew", "drawAdjust", "drawAccept",
  "codenamesNew", "codenamesConfirm", "codenamesPass", "codenamesClue",
  "photosRight", "photosWrong", "photosSkip", "photosReveal", "photosReset", "photosAdjust",
  "ghareebAdjust",
  "truthAnswer", "truthAdjust", "truthReset",
]);

/** مؤقّت «كذبة ولا حقيقة؟»: نهاية دور الفريق. */
function scheduleTruthTimer(room) {
  clearTimeout(room.truthHandle);
  room.truthHandle = null;
  const t = room.state.game === "truth" ? room.state.truth : null;
  const at = t ? truthDeadline(t) : 0;
  if (!at) return;
  room.truthHandle = setTimeout(() => {
    room.truthHandle = null;
    handleAction(room, { type: "truthTick" });
  }, Math.max(0, at - Date.now()) + 40);
}

/** يجهّز «كذبة ولا حقيقة؟»: الوقت، واليدان عند البداية، وتسجيل ما ظهر كي لا يتكرر. */
function prepareTruth(room, type, payload) {
  const clean = { ...payload, now: Date.now() };
  if (room.mode !== "host") {
    delete clean.participants;
    delete clean.recorder;
  }
  delete clean.queue;
  delete clean.second;
  const t = room.state.truth;
  room.truthSeen ||= new Set();
  if (type === "truthStart" && t && (t.phase === "setup" || t.phase === "end")) {
    const hands = truthHands({ ...t.config, seen: room.truthSeen });
    if (!hands) return clean;
    // كل ما وُزّع يُعدّ معروضاً (يعود لآخر الترتيب)، فلا يتكرر في المباراة التالية
    for (const x of [...hands.queue, ...hands.second]) {
      room.truthSeen.delete(x.id);
      room.truthSeen.add(x.id);
    }
    room.truthSeenChanged = true;
    return { ...clean, ...hands };
  }
  return clean;
}

/** مؤقّت ألعاب الصور: نهاية مهلة الإجابة، ودور «سمّيها»، وفرصة الضغط الأخيرة. */
function schedulePhotosTimer(room) {
  clearTimeout(room.photosHandle);
  room.photosHandle = null;
  const mode = PHOTO_GAMES[room.state.game];
  const g = mode && room.state.photos?.[mode];
  const at = g ? photoDeadline(g) : 0;
  if (!at) return;
  room.photosHandle = setTimeout(() => {
    room.photosHandle = null;
    handleAction(room, { type: g.phase === "result" ? "photosNext" : "photosTick", payload: { mode } });
  }, Math.max(0, at - Date.now()) + 40);
}

/** يجهّز ألعاب الصور: الوقت، والطابور، والصورة التالية وترتيب قطعها. */
function preparePhotos(room, type, payload) {
  const mode = PHOTO_MODES.includes(payload.mode) ? payload.mode : PHOTO_GAMES[room.state.game];
  const clean = { ...payload, mode, now: room.mode === "host" && payload.now != null ? payload.now : Date.now() };
  for (const k of ["queue", "second", "photo", "tiles", "poolSize"]) delete clean[k];
  const g = mode && room.state.photos?.[mode];
  if (!g) return clean;
  room.photosSeen ||= new Set(); // أجوبة عُرضت في السهرة (لا تتكرر حتى تنفد)
  room.photosShots ||= new Map(); // لقطات عُرضت لكل جواب
  room.photosMatch ||= {}; // أجوبة عُرضت في المباراة الجارية لكل لعبة
  if (type === "photosStart" || !room.photosMatch[mode]) room.photosMatch[mode] = new Set();
  const pick = (id, cfg) => {
    const audiences = photoSelection(mode, cfg.packs, cfg.audience).get(id) || cfg.audience;
    const photo = photoPick(id, audiences, room.photosShots);
    if (!photo) return {};
    room.photosSeen.delete(id); // يعود لآخر الترتيب: أحدث ما عُرض
    room.photosSeen.add(id);
    room.photosSeenChanged = true;
    room.photosMatch[mode].add(id);
    const tiles = mode === "pieces" ? photoTiles(photo.focus, cfg.grid, photoTileOrder(cfg.grid)) : undefined;
    return { photo, tiles };
  };
  switch (type) {
    case "photosConfig": {
      const audience = payload.audience || g.config.audience;
      const packs = Array.isArray(payload.packs) ? payload.packs : g.config.packs;
      const out = { ...clean, poolSize: photoPool(mode, packs, audience).length };
      // لعبتا الجرس أثناء اللعب: الأقسام أو العدد تغيّرا ← طابور جديد للصور الباقية بلا تكرار ما عُرض
      const playing = mode !== "rapid" && !["setup", "end"].includes(g.phase);
      if (playing && (Array.isArray(payload.packs) || payload.audience || payload.rounds != null)) {
        const rounds = payload.rounds != null ? Math.max(0, Math.round(Number(payload.rounds)) || 0) : g.config.rounds;
        const want = rounds > 0 ? Math.max(0, rounds - g.played) : 0;
        const shown = room.photosMatch?.[mode] || new Set();
        if (g.photo) shown.add(g.photo.id);
        const left = photoPool(mode, packs, audience).filter((a) => !shown.has(a.id)).map((a) => a.id);
        const kept = g.queue.filter((id) => left.includes(id));
        const mix = (arr) => {
          for (let i = arr.length - 1; i > 0; i--) {
            const j = crypto.randomInt(i + 1);
            [arr[i], arr[j]] = [arr[j], arr[i]];
          }
          return arr;
        };
        // ما لم يُعرض في السهرة أولاً
        const extra = left.filter((id) => !kept.includes(id));
        const all = [...kept, ...mix(extra.filter((id) => !room.photosSeen.has(id))), ...mix(extra.filter((id) => room.photosSeen.has(id)))];
        out.queue = rounds > 0 ? all.slice(0, want) : all;
      }
      return out;
    }
    case "photosStart": {
      room.photoIndex = null;
      const cfg = g.config;
      const q = photoQueue(mode, cfg.packs, { rounds: cfg.rounds, seen: room.photosSeen, audience: cfg.audience });
      if (!q?.queue.length) return clean;
      return { ...clean, ...q, ...pick(q.queue[0], cfg) };
    }
    case "photosAttempt": {
      room.photoIndex ||= answerIndex(photoAnswers());
      clean.status = matchAnswer(g.photo, clean.text, { index: room.photoIndex }).status;
      return clean.status === "correct" && mode === "rapid" && g.queue.length ? { ...clean, ...pick(g.queue[0], g.config) } : clean;
    }
    case "photosRight":
    case "photosSkip":
    case "photosNext": {
      // في لعبتي الجرس «صح» تكشف الصورة فقط، والتالية تأتي مع «التالي»
      // و«تخطٍّ» من الحكم تنقل للتالية مباشرة
      if (type === "photosRight" && g.phase !== "rapid") return clean;
      if (type === "photosSkip" && !["rapid", "reveal", "answer"].includes(g.phase)) return clean;
      if (g.phase === "result" && mode === "rapid") return clean;
      const next = g.phase === "handoff" ? g.second[0] : g.queue[0];
      return next ? { ...clean, ...pick(next, g.config) } : clean;
    }
    default:
      return clean;
  }
}

/** مؤقّت جاسوس «الأسماء السرّية»: انتهى وقته ولم يُعطِ تلميحاً ← الدور للخصم. */
function scheduleCodenamesTimer(room) {
  clearTimeout(room.codenamesHandle);
  room.codenamesHandle = null;
  if (room.state.game !== "codenames") return;
  const t = room.state.codenames?.timer;
  if (!t?.running || !t.endsAt) return;
  room.codenamesHandle = setTimeout(() => {
    room.codenamesHandle = null;
    if (!room.state.codenames?.timer?.running) return;
    handleAction(room, { type: "codenamesTimerEnd" });
  }, Math.max(0, t.endsAt - Date.now()) + 60);
}

/** يجهّز العشوائية لإجراءات «الأسماء السرّية» (الخريطة والفريق البادئ وقرعة الجاسوس). */
function prepareCodenames(room, type, payload) {
  const st = room.state;
  const clean = { ...payload };
  for (const k of ["cards", "startTeam", "spy", "spies"]) delete clean[k];
  if (room.mode !== "host") delete clean.participants;
  switch (type) {
    case "codenamesNew":
      if (room.mode === "host") {
        clean.spies = {};
        for (const team of ["a", "b"]) {
          const ids = clean.participants.filter(id => st.players[id].team === team);
          const pool = ids.filter(id => id !== st.codenames.spies[team]?.id);
          const id = pool[crypto.randomInt(pool.length)];
          clean.spies[team] = { id, name: st.players[id].name, team };
        }
      }
      // ذاكرة السهرة: لا تتكرر كلمة حتى تنفد كلمات المجموعات المفعّلة
      room.codenamesSeen ||= new Set();
      return { ...clean, ...(dealCodenames(st.codenames.packs, { linked: st.codenames.linked !== false, seen: room.codenamesSeen }) || {}) };
    case "codenamesSpy": {
      const team = payload.team === "b" ? "b" : "a";
      if (payload.random) {
        const online = new Set(onlinePlayerIds(room));
        const pool = Object.values(st.players || {}).filter((pl) => !pl.pseudo && pl.team === team && online.has(pl.id));
        const cur = st.codenames.spies?.[team]?.id;
        const choices = pool.length > 1 ? pool.filter((pl) => pl.id !== cur) : pool;
        const pick = choices.length ? choices[crypto.randomInt(choices.length)] : null;
        return { ...clean, team, spy: pick ? { id: pick.id } : undefined };
      }
      return { ...clean, team, spy: payload.spy?.id ? { id: String(payload.spy.id) } : null };
    }
    default:
      return clean;
  }
}

/** مؤقّت «خربشة»: اختيار الكلمة، ثم الرسم، ثم فرصة الخصم. */
function scheduleDrawTimer(room) {
  clearTimeout(room.drawHandle);
  room.drawHandle = null;
  if (room.state.game !== "draw") return;
  const d = room.state.draw;
  if (d.participants && d.nextAt && d.phase === "turnEnd") {
    room.drawHandle = setTimeout(() => {
      if (room.state.draw === d) handleAction(room, { type: "drawNextTurn" });
    }, Math.max(0, d.nextAt - Date.now()));
    return;
  }
  const t = room.state.draw?.timer;
  if (!t?.running || !t.endsAt) return;
  room.drawHandle = setTimeout(() => {
    room.drawHandle = null;
    if (!room.state.draw?.timer?.running) return;
    handleAction(room, { type: "drawTimerEnd" });
  }, Math.max(0, t.endsAt - Date.now()) + 60);
}

/** يوافق ورقة الرسم مع حال اللعبة: دور جديد = ورقة بيضاء، وخارج وقت الرسم يثبت الجاري. */
function syncDraw(room) {
  const d = room.state.draw;
  if (!d) return;
  const log = room.drawChannel.log;
  if (d.turn !== room.drawTurn || ((!d.card || d.phase === "over") && (log.live || log.ops.length))) {
    room.drawTurn = d.turn;
    room.drawChannel.clear();
  } else if (d.phase !== "turn" && room.drawChannel.log.live) {
    room.drawChannel.settle();
  }
  if (d.card) drawDealer.markUsed(d.card.id);
}

/** يجهّز العشوائية لإجراءات «خربشة» (الكلمات، الرسّام، مجيب الخصم، موضع حرف التلميح). */
function prepareDraw(room, type, payload) {
  const st = room.state;
  const d = st.draw;
  const online = onlinePlayerIds(room).filter(id => !d.participants || d.participants.includes(id));
  const opposite = (t) => (t === "a" ? "b" : "a");
  const person = (team, list) => pickDrawPlayer(st, team, online, list);
  // ما يجهّزه الخادم لا يُؤخذ من المرسل
  const clean = { ...payload };
  for (const k of ["drawer", "answerer", "choices", "rand", "now"]) delete clean[k];
  // سجّل لحظة وصول التخمين قبل تجهيز فهرس الكلمات، لا لحظة انتهاء المطابقة.
  if (room.mode === "host" && (type === "drawGuess" || type === "drawHint")) clean.now = payload.now;
  switch (type) {
    case "drawNew":
      return { ...clean, startTeam: crypto.randomInt(2) === 0 ? "a" : "b" };
    case "drawBegin":
      room.drawIndex = null;
      return { ...clean, drawer: person(d.startTeam || "a", "drawn") };
    case "drawGuess":
      if (room.mode === "host") clean.indexBank = room.drawIndex ||= answerIndex(loadDrawWords(d.packs));
      return clean;
    case "drawPick":
      return { ...clean, drawer: person(d.turnTeam || "a", "drawn") };
    case "drawNextTurn":
      return { ...clean, drawer: person(opposite(d.turnTeam), "drawn") };
    case "drawStartTurn":
      return d.phase === "ready" ? { ...clean, choices: drawDealer.deal(d.packs) } : clean;
    case "drawSwap":
      return d.phase === "choose" && !d.swapUsed[d.turnTeam] ? { ...clean, choices: drawDealer.deal(d.packs, d.choices.map((c) => c.id)) } : clean;
    case "drawHint":
      return { ...clean, rand: crypto.randomInt(1_000_000) / 1_000_000 };
    case "drawTimerEnd":
    case "drawFoul":
    case "drawAnswerer":
      return d.turnTeam ? { ...clean, answerer: person(opposite(d.turnTeam), "answered") } : clean;
    default:
      return clean;
  }
}

/** مؤقّت دور «الكلمة الممنوعة» (مستقل عن مؤقّت حروف). */
function scheduleTabooTimer(room) {
  if (room.tabooHandle) {
    clearTimeout(room.tabooHandle);
    room.tabooHandle = null;
  }
  if (room.state.game !== "taboo") return;
  const game = room.state.taboo;
  if (room.mode === "host" && (game.trial || game.nextAt)) {
    const at = game.trial?.until || game.nextAt;
    room.tabooHandle = setTimeout(() => {
      if (game !== room.state.taboo) return;
      handleAction(room, { type: game.trial ? "tabooDecision" : "tabooNextTurn" });
    }, Math.max(0, at - Date.now()) + 5);
    return;
  }
  const t = game?.timer;
  if (!t?.running || !t.endsAt) return;
  room.tabooHandle = setTimeout(() => {
    room.tabooHandle = null;
    if (!room.state.taboo?.timer?.running) return;
    handleAction(room, { type: "tabooTimerEnd" });
  }, Math.max(0, t.endsAt - Date.now()) + 60);
}

/** مؤقّت مراحل «الجواب المخادع»: ينتقل للمرحلة التالية وحده. */
function scheduleFibTimer(room) {
  if (room.fibHandle) {
    clearTimeout(room.fibHandle);
    room.fibHandle = null;
  }
  if (room.state.game !== "fib") return;
  const t = room.state.fib?.timer;
  if (!t?.running || !t.endsAt) return;
  room.fibHandle = setTimeout(() => {
    room.fibHandle = null;
    if (!room.state.fib?.timer?.running) return;
    handleAction(room, { type: "fibTimerEnd" });
  }, Math.max(0, t.endsAt - Date.now()) + 60);
}

/**
 * السؤال التالي: عشوائي بلا تكرار حتى تنفد الأسئلة. السؤال المضاعف يُسحب من الصعبة وحدها،
 * والعادي من غيرها (أو من أي سؤال إن لم يوجد عادي).
 */
function nextFibQuestion(room, { fresh = false, double } = {}) {
  const f = room.state.fib;
  const deck = buildFibDeck(f.packs);
  if (!deck.length) return {};
  const hard = deck.filter((q) => q.hard);
  const odds = fibDoubleOdds(fresh ? { ...room.state, fib: { ...f, n: 0, scores: {}, doublesUsed: 0, extra: false } } : room.state);
  const isDouble = hard.length > 0 && (double ?? crypto.randomInt(1000) < odds * 1000);
  const normal = deck.filter((q) => !q.hard);
  const pool = isDouble ? hard : normal.length ? normal : deck;
  let used = f.used || [];
  let left = pool.filter((q) => !used.includes(q.id));
  if (!left.length) {
    // نفدت: تعود أسئلة هذه الفئة، ما عدا الحالي
    const ids = new Set(pool.map((q) => q.id));
    used = used.filter((id) => !ids.has(id));
    left = pool.filter((q) => q.id !== f.question?.id);
    if (!left.length) left = pool;
  }
  const question = left[crypto.randomInt(left.length)];
  return { question, isDouble, used: [...used, question.id] };
}

/** يجهّز إجراءات «الجواب المخادع»: السؤال التالي ومن هو متصل الآن. */
function prepareFib(room, type, payload = {}) {
  const f = room.state.fib;
  const base = { ...payload, now: Date.now(), online: onlinePlayerIds(room) };
  delete base.question;
  delete base.rng;
  if (type === "fibStart") return { ...base, ...nextFibQuestion(room, { fresh: true }) };
  if (type === "fibSwapQuestion") return { ...base, ...nextFibQuestion(room, { double: f.isDouble }) };
  if ((type === "fibAdvance" || type === "fibTimerEnd") && f.phase === "score" && !f.winners.length) {
    return { ...base, ...nextFibQuestion(room) };
  }
  return base;
}

/** مجموعات أسئلة «الجواب المخادع»: قائمة، قراءة، حفظ، حذف. */
async function handleFibApi(req, res, pathname, url) {
  try {
    if (pathname === "/api/fib/packs" && req.method === "GET") {
      return json(res, 200, { ok: true, packs: listFibPacks() });
    }
    if (pathname === "/api/fib/get" && req.method === "GET") {
      return json(res, 200, { ok: true, ...loadFib(url.searchParams.get("id") || "") });
    }
    if (req.method !== "POST") return json(res, 405, { ok: false, error: "POST فقط" });
    const body = JSON.parse((await readBody(req)) || "{}");
    if (pathname === "/api/fib/save") {
      const data = typeof body.text === "string" ? parseFib(body.text) : { icon: body.icon, questions: body.questions || [] };
      return json(res, 200, { ok: true, ...saveFib(body.id, { icon: body.icon ?? data.icon, questions: data.questions }) });
    }
    if (pathname === "/api/fib/delete") {
      deleteFib(body.id);
      return json(res, 200, { ok: true });
    }
    return json(res, 404, { ok: false, error: "غير موجود" });
  } catch (err) {
    return json(res, 400, { ok: false, error: err.message });
  }
}

/** أقسام «كذبة ولا حقيقة؟»: قائمة، قراءة، حفظ، حذف. */
async function handleTruthApi(req, res, pathname, url) {
  try {
    if (pathname === "/api/truth/packs" && req.method === "GET") {
      return json(res, 200, { ok: true, packs: listTruthPacks() });
    }
    if (pathname === "/api/truth/get" && req.method === "GET") {
      return json(res, 200, { ok: true, ...loadTruth(url.searchParams.get("id") || "") });
    }
    if (req.method !== "POST") return json(res, 405, { ok: false, error: "POST فقط" });
    const body = JSON.parse((await readBody(req)) || "{}");
    if (pathname === "/api/truth/save") {
      const data = typeof body.text === "string" ? parseTruth(body.text) : { icon: body.icon, items: body.items || [] };
      return json(res, 200, { ok: true, ...saveTruth(body.id, { icon: body.icon ?? data.icon, items: data.items }) });
    }
    if (pathname === "/api/truth/delete") {
      deleteTruth(body.id);
      return json(res, 200, { ok: true });
    }
    return json(res, 404, { ok: false, error: "غير موجود" });
  } catch (err) {
    return json(res, 400, { ok: false, error: err.message });
  }
}

// تختار القرعة نسخة واحدة من الكلمة في كل دورة حتى لو اختلف التشكيل أو الموضوع.
function distinctTabooCards(cards) {
  const words = new Map();
  for (const card of cards) {
    const word = answerKey(card.word);
    if (word) words.set(word, card);
  }
  return [...words.values()];
}

/** البطاقة التالية: كل بطاقات المواضيع المفعّلة مخلوطة، ولا تتكرّر حتى تنتهي كلها. */
function nextTabooCard(room) {
  const active = room.state.taboo?.packs || [];
  const hosted = room.mode === "host";
  const key = JSON.stringify([hosted, active]);
  if (!room.tabooDeck || room.tabooDeck.key !== key || room.tabooDeck.pos >= room.tabooDeck.cards.length) {
    let cards = buildTabooDeck(active);
    for (let i = cards.length - 1; i > 0; i--) {
      const j = crypto.randomInt(i + 1);
      [cards[i], cards[j]] = [cards[j], cards[i]];
    }
    if (hosted) {
      cards = distinctTabooCards(cards);
      const previous = room.state.taboo.card;
      if (cards.length > 1 && previous && answerKey(cards[0].word) === answerKey(previous.word)) {
        const j = crypto.randomInt(1, cards.length);
        [cards[0], cards[j]] = [cards[j], cards[0]];
      }
    }
    room.tabooDeck = { key, cards, pos: 0 };
  }
  const deck = room.tabooDeck;
  return deck.cards.length ? deck.cards[deck.pos++] : null;
}

/** بطاقة بدّلها الحكم: ترجع لآخر المجموعة (تظهر لاحقاً). */
function returnTabooCard(room, card) {
  if (card && room.tabooDeck) room.tabooDeck.cards.push(card);
}

/** يجهّز العشوائية لإجراءات «الكلمة الممنوعة» (البطاقة، الشارح، الفريق البادئ). */
function prepareTaboo(room, type, payload) {
  const st = room.state;
  const t = st.taboo || {};
  const online = onlinePlayerIds(room).filter(id => !t.participants || t.participants.includes(id));
  if (type === "tabooDecision") {
    const now = Date.now();
    return { now, card: t.trial && tabooVerdict(t.trial, now) === "tie" ? nextTabooCard(room) : null };
  }
  const randomTeam = () => (crypto.randomInt(2) === 0 ? "a" : "b");
  switch (type) {
    case "setGame":
    case "tabooNew":
      return { ...payload, startTeam: randomTeam() };
    case "tabooBegin":
      return { ...payload, describer: pickDescriber(st, t.startTeam || "a", online), card: nextTabooCard(room) };
    case "tabooPick":
      return { ...payload, describer: pickDescriber(st, t.turnTeam || "a", online) };
    case "tabooNextTurn":
      return { ...payload, describer: pickDescriber(st, t.turnTeam === "a" ? "b" : "a", online), card: nextTabooCard(room) };
    case "tabooStartTurn":
      return t.card ? payload : { ...payload, card: nextTabooCard(room) };
    case "tabooSwap":
    case "tabooPass": {
      const ok = type === "tabooSwap" ? t.phase === "ready" : t.phase === "turn" || t.phase === "paused";
      if (!ok || !t.card) return payload;
      const card = nextTabooCard(room); // نسحب أولاً كي لا تعود نفس البطاقة فوراً
      returnTabooCard(room, t.card);
      return { ...payload, card };
    }
    case "tabooRight":
    case "tabooSkip":
      return { ...payload, card: nextTabooCard(room) };
    default:
      return payload;
  }
}

/** يجهّز الإجراء (الأسئلة العشوائية) ثم يطبّقه ويبثّ النتيجة. */
function handleAction(room, action) {
  const previous = room.state;
  const type = action?.type;
  const payload = action?.payload || {};

  // ملء الشاشة على التلفاز: لا يغيّر حالة اللعبة — الخادم يضغط F11 على نافذة الشاشة
  if (type === "screenFullscreen") {
    toggleScreenFullscreen();
    return;
  }

  // تراجع عن آخر قرار (اللاعبون المسجّلون يبقون كما هم)
  if (type === "undo") {
    let prev = room.undo.pop();
    if (!prev) return;
    // التراجع داخل «خربشة» يعيد الدور موقوفاً بما كان تبقّى له، لا بمؤقّت مضى وقته
    const then = prev.draw;
    if (then?.timer?.running && (then.phase !== room.state.draw?.phase || then.turn !== room.state.draw?.turn)) {
      const remaining = Math.max(1000, then.timer.endsAt - (room.undoAt.get(prev) || Date.now()));
      prev = { ...prev, draw: { ...then, phase: "paused", pausedFrom: then.phase, timer: { running: false, total: then.timer.total, endsAt: 0, remaining } } };
    }
    // ودور «الكلمة الممنوعة» يعود موقوفاً بما كان تبقّى له (لا ينتهي فوراً بمؤقّت مضى وقته)
    const tab = prev.taboo;
    if (tab?.phase === "turn" && tab.timer?.running) {
      const remaining = Math.max(1000, tab.timer.endsAt - (room.undoAt.get(prev) || Date.now()));
      prev = { ...prev, taboo: { ...tab, phase: "paused", timer: { running: false, total: tab.timer.total, endsAt: 0, remaining } } };
    }
    // ووقت جاسوس «الأسماء السرّية» يعود بما كان تبقّى له
    const spy = prev.codenames?.timer;
    if (spy?.running) {
      const remaining = Math.max(1000, spy.endsAt - (room.undoAt.get(prev) || Date.now()));
      prev = { ...prev, codenames: { ...prev.codenames, timer: { ...spy, endsAt: Date.now() + remaining } } };
    }
    // وألعاب الصور تعود بأوقاتها (الكشف ومهلة الإجابة والأقفال) مزاحة بما مضى منذ القرار
    if (prev.photos) {
      const delta = Math.max(0, Date.now() - (room.undoAt.get(prev) || Date.now()));
      // وتعود موقوفة كي يقرّر الحكم من جديد بلا عجلة (لا تنتهي مهلة الإجابة فور التراجع)
      const back = (g) => {
        if (!g || g.pausedAt) return g;
        const x = shiftPhotoGame(g, delta);
        return ["rapid", "reveal", "answer"].includes(x.phase) ? { ...x, pausedAt: Date.now(), autoPause: false } : x;
      };
      prev = { ...prev, photos: Object.fromEntries(PHOTO_MODES.map((m) => [m, back(prev.photos[m])])) };
    }
    // و«كذبة ولا حقيقة؟» تعود موقوفة بوقتها المتبقّي
    if (prev.truth?.phase === "turn" && !prev.truth.pausedAt) {
      const delta = Math.max(0, Date.now() - (room.undoAt.get(prev) || Date.now()));
      prev = { ...prev, truth: { ...shiftTruth(prev.truth, delta), pausedAt: Date.now(), autoPause: false } };
    }
    room.state = { ...prev, players: { ...prev.players, ...room.state.players }, rev: room.state.rev + 1 };
    room.state.log = [{ at: Date.now(), text: "تراجع عن آخر قرار", tone: "warn", icon: "undo" }, ...(prev.log || [])].slice(0, 40);
    syncDraw(room);
    scheduleTimer(room);
    broadcast(room);
    saveStateSoon(room);
    return;
  }
  if (room.mode === "referee" && (UNDOABLE.has(type) || (type === "setGame" && payload.end))) {
    room.undo.push(room.state);
    room.undoAt.set(room.state, Date.now());
    if (room.undo.length > 30) room.undo.shift();
  }

  // «الكلمة الممنوعة»: البطاقة التالية / الشارح / الفريق البادئ
  if (type === "setGame" || (typeof type === "string" && type.startsWith("taboo"))) {
    action = { ...action, payload: prepareTaboo(room, type, payload) };
  }

  // «خربشة»: الكلمات والرسّام والمجيب
  if (typeof type === "string" && type.startsWith("draw")) {
    action = { ...action, payload: prepareDraw(room, type, payload) };
  }

  // «الأسماء السرّية»: الخريطة وقرعة الجاسوس
  if (typeof type === "string" && type.startsWith("codenames")) {
    action = { ...action, payload: prepareCodenames(room, type, payload) };
  }

  // ألعاب الصور: الطابور والصورة التالية والوقت
  if (typeof type === "string" && type.startsWith("photos")) {
    action = { ...action, payload: preparePhotos(room, type, payload) };
  }

  // «كذبة ولا حقيقة؟»: اليدان والوقت
  if (typeof type === "string" && type.startsWith("truth")) {
    action = { ...action, payload: prepareTruth(room, type, payload) };
  }

  // «في بينا غريب»: الكلمات والغريب والدور التالي
  if (typeof type === "string" && type.startsWith("ghareeb")) {
    action = { ...action, payload: prepareGhareeb(room, type, payload) };
  }

  // «الجواب المخادع»: السؤال التالي، ومن هو متصل (لإنهاء المرحلة حين يُنهي الجميع)
  if (type === "setGame") action = { ...action, payload: { ...action.payload, now: Date.now() } };
  if (typeof type === "string" && type.startsWith("fib")) {
    action = { ...action, payload: prepareFib(room, type, payload) };
  }

  // قرارات الأجراس تحتاج معرفة من هو متصل الآن (فريق بلا متصلين تُتخطّى جولته)
  if (["playerBuzz", "buzzWrong", "buzzCorrect", "timerEnd", "playersShuffle"].includes(type)) {
    action = { ...action, payload: { ...payload, online: onlinePlayerIds(room) } };
  }

  if (room.mode === "host" && type?.startsWith("huroof")) {
    room.state = runHuroof(room, type, payload);
  } else if (type === "select") {
    const cell = room.state.cells[payload.cellId];
    if (!cell) return;
    const sameCell = room.state.current.cellId === payload.cellId;
    const question = sameCell
      ? room.state.current.question
      : pickQuestion(room.bank, cell.letter, room.pools);
    room.state = applyAction(room.state, room.board, {
      type,
      payload: { ...payload, question },
    });
  } else if (type === "newQuestion") {
    const cell = room.state.cells[room.state.current.cellId];
    if (!cell) return;
    const question = pickQuestion(room.bank, cell.letter, room.pools);
    room.state = applyAction(room.state, room.board, {
      type: "setQuestion",
      payload: { question },
    });
  } else {
    room.state = applyAction(room.state, room.board, action);
  }

  if (!room.state.huroof || type === "setGame" && (previous.game === "huroof" || room.state.game === "huroof")) room.state.huroof = newHuroof(previous.huroof);
  if (room.mode === "host" && room.state.game === "taboo") {
    const q = room.state.taboo.trial;
    if (q && !room.recoveryAt && tabooVerdict(q, Date.now())) {
      room.state = applyAction(room.state, room.board, { type: "tabooDecision", payload: prepareTaboo(room, "tabooDecision", {}) });
    }
  }
  if (room.mode === "host" && room.state.game === "ghareeb") {
    const g = room.state.ghareeb;
    const next = g.phase === "deal" ? "ghareebBegin" : g.phase === "result" ? "ghareebEnd" :
      g.phase === "turn" && previous.ghareeb.phase === "vote" ? "ghareebNextTurn" : null;
    if (next) room.state = applyAction(room.state, room.board, { type: next, payload: prepareGhareeb(room, next) });
  }
  room.hosting.afterAction(type, previous, applyAction);
  if (type === "setGame" || room.state.photos.rapid.pausedAt) room.rapidShown = null;
  room.review.sync();
  // لا نقرأ آلاف أسئلة حروف عند مغادرة كل لعبة أخرى. المحرّر يحدّث البنك عند الحفظ.
  syncBank(room, type === "presets" || type === "reset" || type === "loadBoard" || (type === "setGame" && payload.end && previous.game === "huroof"));
  syncDraw(room);
  scheduleTimer(room);
  broadcast(room);
  saveStateSoon(room);

  // لاعب أُخرج: نُبلغ جواله ليعود لشاشة الانضمام
  if (type === "playerRemove") {
    for (const c of room.clients) {
      if (c.meta.role === "player" && c.meta.playerId === payload.id) {
        c.send(JSON.stringify({ t: "kicked" }));
      }
    }
  }
}

/**
 * يزامن بنك الأسئلة في الذاكرة مع مجموعات الأسئلة المختارة في الحالة.
 * `force` = أعد البناء دائماً (بعد تغيير المجموعات أو تعديل ملفاتها).
 */
function syncBank(room, force = false) {
  const active = room.state?.presets?.active || [];
  const key = JSON.stringify(active);
  if (!force && key === room.bankKey) return;
  room.bankKey = key;
  room.bank = buildBankFromPresets(active);
  room.pools = {};
}

/** يعيد بناء البنك فوراً بعد أي تعديل على ملفات المجموعات. */
function refreshPresetBanks() {
  for (const room of rooms.values()) {
    syncBank(room, true);
    broadcast(room);
  }
}

/* ------------------------------------------------------------------ */
/*  HTTP                                                                */
/* ------------------------------------------------------------------ */

function safeJoin(base, target) {
  const p = path.normalize(path.join(base, target));
  if (!p.startsWith(base)) return null;
  return p;
}

function serveFile(res, absPath) {
  fs.readFile(absPath, (err, data) => {
    if (err) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      return res.end("الملف غير موجود");
    }
    const ext = path.extname(absPath).toLowerCase();
    res.writeHead(200, {
      "Content-Type": MIME[ext] || "application/octet-stream",
      "Cache-Control": "no-cache",
    });
    res.end(data);
  });
}

/** مجموعات «الأسماء السرّية»: قائمة، قراءة، حفظ، حذف. */
async function handleCodenamesApi(req, res, pathname, url) {
  try {
    if (pathname === "/api/codenames/packs" && req.method === "GET") {
      return json(res, 200, { ok: true, packs: listCodenamesPacks() });
    }
    if (pathname === "/api/codenames/get" && req.method === "GET") {
      return json(res, 200, { ok: true, ...loadCodenamesPack(url.searchParams.get("id") || "") });
    }
    if (req.method !== "POST") return json(res, 405, { ok: false, error: "POST فقط" });
    const body = JSON.parse((await readBody(req)) || "{}");
    if (pathname === "/api/codenames/save") {
      const data = typeof body.text === "string" ? parseCodenamesWords(body.text) : { icon: body.icon, entries: body.entries || body.words || [] };
      return json(res, 200, { ok: true, ...saveCodenamesPack(body.id, { icon: body.icon ?? data.icon, entries: data.entries }) });
    }
    if (pathname === "/api/codenames/delete") {
      deleteCodenamesPack(body.id);
      return json(res, 200, { ok: true });
    }
    return json(res, 404, { ok: false, error: "غير موجود" });
  } catch (err) {
    return json(res, 400, { ok: false, error: err.message });
  }
}

/** بنك ألعاب الصور (/photos-bank): الأجوبة ولقطاتها. */
const photosAdmin = createPhotosAdmin(PHOTOS_DIR);
const suggestions = createSuggestions(SAVE_STATE && !ONLINE ? path.join(path.dirname(STATE_FILE), "answer-suggestions.json") : null, photosAdmin, refreshPresetBanks);
async function handleSuggestions(req, res) {
  try {
    if (ONLINE || !isHostComputer(req)) return json(res, 403, { error: "المراجعة على جهاز التشغيل المحلي" });
    const body = req.method === "POST" ? await bodyJson(req) : null;
    if ([...rooms.values()].some(r => r.hosting.locked())) return json(res, 403, { error: "المراجعة بعد المباراة" });
    if (body) suggestions.decide(body.id, body.accept);
    return json(res, 200, { ok: true, items: suggestions.list() });
  } catch (err) { return json(res, 400, { ok: false, error: err.message }); }
}
async function handlePhotosAdminApi(req, res, pathname) {
  try {
    if (pathname === "/api/photos/bank" && req.method === "GET") {
      return json(res, 200, { ok: true, ...photosAdmin.list() });
    }
    if (req.method !== "POST") return json(res, 405, { ok: false, error: "POST فقط" });
    const body = await bodyJson(req);
    const id = String(body.id || "");
    const file = String(body.file || "");
    if (pathname === "/api/photos/bank/save") return json(res, 200, { ok: true, answer: photosAdmin.save(body) });
    if (pathname === "/api/photos/bank/delete") {
      photosAdmin.remove(id);
      return json(res, 200, { ok: true });
    }
    if (pathname === "/api/photos/bank/shot/add") return json(res, 200, { ok: true, answer: photosAdmin.addShot(id, body) });
    if (pathname === "/api/photos/bank/shot/update") return json(res, 200, { ok: true, answer: photosAdmin.updateShot(id, file, body) });
    if (pathname === "/api/photos/bank/shot/delete") return json(res, 200, { ok: true, answer: photosAdmin.removeShot(id, file) });
    return json(res, 404, { ok: false, error: "غير موجود" });
  } catch (err) {
    return json(res, 400, { ok: false, error: err.message });
  }
}

/** مواضيع «خربشة»: قائمة، قراءة، حفظ، حذف. */
async function handleDrawApi(req, res, pathname, url) {
  try {
    if (pathname === "/api/draw/packs" && req.method === "GET") {
      return json(res, 200, { ok: true, packs: listDrawPacks() });
    }
    if (pathname === "/api/draw/get" && req.method === "GET") {
      const id = url.searchParams.get("id");
      const pack = id ? loadDrawPack(id) : { id: "", cards: [], icon: "" };
      const others = url.searchParams.has("context") ? loadDrawWords([], id).map(({ topic, word, level, alts, near }) => ({ topic, word, level, alts, near })) : undefined;
      return json(res, 200, { ok: true, ...pack, others });
    }
    if (req.method !== "POST") return json(res, 405, { ok: false, error: "POST فقط" });
    const body = JSON.parse((await readBody(req)) || "{}");
    if (pathname === "/api/draw/save") {
      const data = typeof body.text === "string" ? parseDrawWords(body.text) : { icon: body.icon, cards: body.cards || [] };
      return json(res, 200, { ok: true, ...saveDrawPack(body.id, { icon: body.icon ?? data.icon, cards: data.cards }) });
    }
    if (pathname === "/api/draw/delete") {
      deleteDrawPack(body.id);
      return json(res, 200, { ok: true });
    }
    return json(res, 404, { ok: false, error: "غير موجود" });
  } catch (err) {
    return json(res, 400, { ok: false, error: err.message });
  }
}

async function handleTabooApi(req, res, pathname, url) {
  try {
    if (pathname === "/api/taboo/packs" && req.method === "GET") {
      return json(res, 200, { ok: true, packs: listTabooPacks() });
    }
    if (pathname === "/api/taboo/get" && req.method === "GET") {
      return json(res, 200, { ok: true, ...loadTaboo(url.searchParams.get("id") || "") });
    }
    if (req.method !== "POST") return json(res, 405, { ok: false, error: "POST فقط" });
    const body = JSON.parse((await readBody(req)) || "{}");
    if (pathname === "/api/taboo/save") {
      const data = typeof body.text === "string" ? parseTaboo(body.text) : { icon: body.icon, cards: body.cards || [] };
      const saved = saveTaboo(body.id, { icon: body.icon ?? data.icon, cards: data.cards });
      for (const room of rooms.values()) room.tabooDeck = null; // إعادة بناء المجموعة
      return json(res, 200, { ok: true, ...saved });
    }
    if (pathname === "/api/taboo/delete") {
      deleteTaboo(body.id);
      for (const room of rooms.values()) room.tabooDeck = null;
      return json(res, 200, { ok: true });
    }
    return json(res, 404, { ok: false, error: "غير موجود" });
  } catch (err) {
    return json(res, 400, { ok: false, error: err.message });
  }
}

/** يجهّز عشوائية «في بينا غريب»: زوج الكلمات، هوية الغريب، والدور التالي (عادل وغير مكشوف). */
function scheduleGhareebTimer(room) {
  clearTimeout(room.ghareebHandle);
  const g = room.state.ghareeb;
  if (room.mode !== "host" || room.state.game !== "ghareeb" || !g.until || g.paused || g.awaiting) return;
  const type = { vote: "ghareebVoteClose", p2: "ghareebP2Close", guess: "ghareebGuess" }[g.phase];
  if (!type) return;
  room.ghareebHandle = setTimeout(() => {
    if (room.state.ghareeb === g) handleAction(room, { type });
  }, Math.max(0, g.until - Date.now()));
}

function prepareGhareeb(room, type, payload = {}) {
  const st = room.state;
  const g = st.ghareeb;
  if (!g) return payload;

  if (type === "ghareebDeal") {
    // تُبنى المجموعة من المجالات المختارة حالياً (وتُصفَّر عند تغيير الإعدادات)
    if (!room.ghareebPairs?.length || room.ghareebPairsFields !== (g.fields || []).join(",")) {
      room.ghareebPairs = buildGhareebPairs(g.fields);
      room.ghareebPairsFields = (g.fields || []).join(",");
    }
    const pairs = room.ghareebPairs;
    if (!pairs.length) return payload;
    const pick = pairs[Math.floor(Math.random() * pairs.length)];
    if (room.mode === "host") pairs.splice(pairs.indexOf(pick), 1);
    const players = Object.values(st.players || {}).filter((p) => !p.pseudo && (!payload.participants || payload.participants.includes(p.id)));
    if (!players.length) return payload;
    const rnd = (arr) => (arr.length ? arr[Math.floor(Math.random() * arr.length)] : null);

    // وضع فردي: غريب واحد فقط
    if (g.mode === "ffa") {
      const odd = rnd(players);
      return { ...payload, word: pick.base, oddWordA: pick.stranger, oddA: odd?.id || null, oddB: null, fieldName: pick.field };
    }
    // وضع فرقي: غريب واحد داخل كل فريق (ولا أحد يعرف)
    const oddA = rnd(players.filter((p) => p.team === "a"));
    const oddB = rnd(players.filter((p) => p.team === "b"));
    return {
      ...payload,
      word: pick.base,
      oddWordA: pick.stranger,
      oddWordB: pick.stranger,
      oddA: oddA?.id || null,
      oddB: oddB?.id || null,
      fieldName: pick.field,
    };
  }

  if (type === "ghareebNew" || type === "ghareebReset") {
    room.ghareebPairs = null;
    room.ghareebPairsFields = "";
    return payload;
  }

  if (type === "ghareebBegin" || type === "ghareebNextTurn") {
    const t = ghareebPickTurn(st);
    return t ? { ...payload, ...t } : payload;
  }

  return payload;
}

/** مجالات «في بينا غريب»: قائمة، قراءة، حفظ، حذف. */
async function handleGhareebApi(req, res, pathname, url) {
  try {
    if (pathname === "/api/ghareeb/packs" && req.method === "GET") {
      return json(res, 200, { ok: true, packs: listGhareebFields() });
    }
    if (pathname === "/api/ghareeb/get" && req.method === "GET") {
      return json(res, 200, { ok: true, ...loadGhareeb(url.searchParams.get("id") || "") });
    }
    if (req.method !== "POST") return json(res, 405, { ok: false, error: "POST فقط" });
    const body = JSON.parse((await readBody(req)) || "{}");
    if (pathname === "/api/ghareeb/save") {
      const data = typeof body.text === "string" ? parseGhareeb(body.text) : { icon: body.icon, pairs: body.pairs || [] };
      const saved = saveGhareeb(body.id, { icon: body.icon ?? data.icon, pairs: data.pairs });
      for (const room of rooms.values()) room.ghareebPairs = null; // إعادة بناء الأزواج
      return json(res, 200, { ok: true, ...saved });
    }
    if (pathname === "/api/ghareeb/delete") {
      deleteGhareeb(body.id);
      for (const room of rooms.values()) room.ghareebPairs = null;
      return json(res, 200, { ok: true });
    }
    return json(res, 404, { ok: false, error: "غير موجود" });
  } catch (err) {
    return json(res, 400, { ok: false, error: err.message });
  }
}

function json(res, code, obj) {
  res.writeHead(code, { "Content-Type": MIME[".json"], "Cache-Control": "no-cache" });
  res.end(JSON.stringify(obj));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    const LIMIT = 6 * 1024 * 1024;
    req.on("data", (chunk) => {
      raw += chunk;
      if (raw.length > LIMIT) {
        reject(new Error("الملف كبير جداً (٦ ميجا كحد أقصى)"));
        req.destroy();
      }
    });
    req.on("end", () => resolve(raw));
    req.on("error", reject);
  });
}

function bodyJson(req) {
  return readBody(req).then((raw) => {
    if (!raw) return {};
    try {
      return JSON.parse(raw);
    } catch {
      throw new Error("صيغة الطلب غير صحيحة");
    }
  });
}

/** اسم مجموعة غير مستخدم (يُضاف رقم عند التعارض). */
function uniquePresetName(name) {
  const base = String(name || "مجموعة").trim() || "مجموعة";
  if (!presetExists(base)) return base;
  for (let i = 2; i < 500; i++) {
    const candidate = `${base} ${i}`;
    if (!presetExists(candidate)) return candidate;
  }
  throw new Error("تعذّر إيجاد اسم متاح");
}

/* ------------------------------------------------------------------ */
/*  واجهة مجموعات الأسئلة                                              */
/* ------------------------------------------------------------------ */

async function handlePresetsApi(req, res, pathname, url) {
  try {
    const room = findRoom(url.searchParams.get("room") || "main");

    if (pathname === "/api/presets" && req.method === "GET") {
      return json(res, 200, {
        ok: true,
        presets: listPresets(),
        active: room?.state?.presets?.active || [],
        letters: countsFromBank(room?.bank || buildBankFromPresets([])),
        dir: "presets/",
      });
    }

    if (pathname === "/api/presets/get" && req.method === "GET") {
      const p = loadPreset(url.searchParams.get("id") || "");
      let others;
      if (url.searchParams.has("context")) {
        // أزل المجموعة قبل دمج المتكررات، حتى يظهر البديل من مجموعة لاحقة إذا حُذف صفّه هنا.
        const ids = listPresetIds().filter(id => id !== p.id);
        const bank = ids.length ? buildBankFromPresets(ids) : {};
        others = Object.entries(bank).flatMap(([letter, rows]) => rows.map(({ preset, text, answer, aliases, near }) =>
          ({ before: preset.localeCompare(p.id, "ar") < 0, text, letter, answer, aliases, near })));
      }
      return json(res, 200, { ok: true, ...p, others });
    }

    if (pathname === "/api/presets/export" && req.method === "GET") {
      const p = loadPreset(url.searchParams.get("id") || "");
      const text = serializeSheet(p.rows, { exporting: true });
      res.writeHead(200, {
        "Content-Type": "text/tab-separated-values; charset=utf-8",
        "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(p.name + ".tsv")}`,
        "Cache-Control": "no-cache",
      });
      return res.end(text);
    }

    if (req.method !== "POST") return json(res, 405, { ok: false, error: "طريقة غير مدعومة" });

    const body = await bodyJson(req);

    if (pathname === "/api/presets/create") {
      const p = createPreset(body.name);
      refreshPresetBanks();
      return json(res, 200, { ok: true, id: p.id });
    }

    if (pathname === "/api/presets/duplicate") {
      const p = duplicatePreset(body.id, uniquePresetName(body.name || `${body.id} - نسخة`));
      refreshPresetBanks();
      return json(res, 200, { ok: true, id: p.id });
    }

    if (pathname === "/api/presets/delete") {
      deletePreset(body.id);
      const active = room?.state?.presets?.active || [];
      if (active.includes(body.id)) {
        room.state = applyAction(room.state, room.board, {
          type: "presets",
          payload: { active: active.filter((x) => x !== body.id) },
        });
      }
      refreshPresetBanks();
      return json(res, 200, { ok: true });
    }

    if (pathname === "/api/presets/parse") {
      const { rows, warnings } = parseSheet(body.text);
      return json(res, 200, { ok: true, rows, warnings, total: rows.length });
    }

    if (pathname === "/api/presets/save") {
      const text = serializeSheet(Array.isArray(body.rows) ? body.rows : []);
      const parsed = parseSheet(text);
      if (!parsed.rows.length) throw new Error("لا يمكن الحفظ: لا توجد أسئلة صالحة");
      const p = savePreset(body.id, parsed.rows);
      refreshPresetBanks();
      return json(res, 200, {
        ok: true,
        id: p.id,
        total: p.total,
        letters: p.letters,
        warnings: p.warnings,
      });
    }

    if (pathname === "/api/presets/import") {
      const { rows, warnings } = parseSheet(body.text);
      if (!rows.length) throw new Error("لم يُعثر على أي صف صالح في النص");
      const name = uniquePresetName(body.name);
      const p = savePreset(name, rows);
      refreshPresetBanks();
      return json(res, 200, { ok: true, id: p.id, total: p.total, warnings });
    }

    return json(res, 404, { ok: false, error: "مسار غير معروف" });
  } catch (err) {
    return json(res, 400, { ok: false, error: String((err && err.message) || err) });
  }
}

/* ---------------- التحديث من داخل اللعبة ---------------- */
// للنسخة المحلية فقط، ويحتاج المشغّل (run.js). نسخة المطوّر (فيها .git) لا تُحدَّث كي لا يضيع عمله.
const CAN_UPDATE = !ONLINE && process.env.HOROOF_SUPERVISED === "1" && !fs.existsSync(path.join(ROOT, ".git"));
let updateCheck = { at: 0, latest: null };
let updating = false;

/** الطلب من جهاز التشغيل نفسه — لا من الشبكة ولا من رابط الإنترنت (الذي يصل محلياً أيضاً). */
function fromThisComputer(req) {
  return (
    /^(::ffff:)?127\.0\.0\.1$|^::1$/.test(req.socket.remoteAddress || "") &&
    /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(req.headers.host || "") &&
    !req.headers["x-forwarded-for"] &&
    !req.headers["cf-connecting-ip"]
  );
}

async function latestRelease(maxAge) {
  if (Date.now() - updateCheck.at >= maxAge) {
    try {
      updateCheck = { at: Date.now(), latest: await checkLatest(ROOT) };
    } catch {
      // بلا إنترنت: نسكت ونعيد السؤال بعد دقيقة
      updateCheck = { at: Date.now() - maxAge + 60000, latest: null };
    }
  }
  return updateCheck.latest;
}

async function handleUpdateApi(req, res, pathname) {
  if (!CAN_UPDATE || !fromThisComputer(req)) return json(res, 200, { ok: false, supported: false, error: "التحديث من جهاز التشغيل فقط" });
  if (pathname === "/api/update" && req.method === "GET") {
    const latest = await latestRelease(10 * 60 * 1000);
    return json(res, 200, {
      ok: true,
      supported: true,
      current: currentVersion(ROOT),
      latest: latest && { version: latest.version, notes: latest.notes },
      last: lastResult(ROOT),
    });
  }
  // الترويسة الخاصة تمنع موقعاً مفتوحاً في المتصفح من طلب التحديث
  if (pathname !== "/api/update/apply" || req.method !== "POST" || req.headers["x-horoof-update"] !== "1") {
    return json(res, 404, { ok: false, error: "مسار غير معروف" });
  }
  if (updating) return json(res, 409, { ok: false, error: "التحديث جارٍ" });
  updating = true;
  try {
    const latest = await latestRelease(0);
    if (!latest) throw new Error("لا يوجد تحديث الآن — تأكد من اتصال الإنترنت");
    await downloadUpdate(ROOT, latest);
  } catch (err) {
    updating = false;
    return json(res, 502, { ok: false, error: String(err.message || err) });
  }
  json(res, 200, { ok: true });
  console.log("\n  [UPDATE]  نُزّل التحديث — يتوقف الخادم لتثبيته…");
  flushState();
  setTimeout(() => process.exit(UPDATE_EXIT), 500);
}

const server = http.createServer((req, res) => {
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url, "http://x").pathname);
  } catch {
    res.writeHead(400).end("bad request");
    return;
  }

  // ---------- API ----------
  // الغرف (أونلاين): إنشاء غرفة، أو التأكد من وجود رمز قبل الانضمام
  if (pathname === "/api/rooms" && req.method === "POST") {
    if (!ONLINE) return json(res, 404, { ok: false, error: "الغرف للأونلاين فقط" });
    const key = `create:${clientIp(req)}`;
    if (tooMany(key, 10)) return json(res, 429, { ok: false, error: "أنشأت غرفاً كثيرة — انتظر قليلاً" });
    const created = createOnlineRoom();
    if (!created) return json(res, 503, { ok: false, error: "الخادم ممتلئ — حاول لاحقاً" });
    countAttempt(key);
    return json(res, 200, { ok: true, room: created.id, hostKey: created.hostKey });
  }

  if (pathname.startsWith("/api/rooms/") && req.method === "GET") {
    const key = `find:${clientIp(req)}`;
    if (tooMany(key, 30)) return json(res, 429, { ok: false, error: "محاولات كثيرة — انتظر قليلاً" });
    if (findRoom(pathname.slice("/api/rooms/".length))) return json(res, 200, { ok: true });
    countAttempt(key);
    return json(res, 404, { ok: false, error: "لا توجد غرفة بهذا الرمز" });
  }

  if (pathname === "/api/state") {
    const room = findRoom(new URL(req.url, "http://x").searchParams.get("room") || "main");
    if (!room) return json(res, 404, { ok: false, error: "لا توجد غرفة بهذا الرمز" });
    res.writeHead(200, { "Content-Type": MIME[".json"] });
    return res.end(JSON.stringify(roomSnapshot(room)));
  }

  if (pathname === "/api/board") {
    const board = ONLINE ? DEFAULT_BOARD : getRoom("main").board;
    res.writeHead(200, { "Content-Type": MIME[".json"] });
    return res.end(JSON.stringify(board));
  }

  if (req.method === "POST" && /^\/api\/(presets|taboo|ghareeb|fib|draw|codenames|truth|photos\/bank|suggestions)\b/.test(pathname)) {
    if (READ_ONLY_BANKS) return json(res, 403, { ok: false, error: "البنوك للقراءة فقط أثناء اختبار الأجهزة." });
    res.once("finish", () => {
      if (res.statusCode !== 200) return;
      for (const room of rooms.values()) {
        const game = room.state.game;
        if (room.mode !== "host" || !game || room.hosting.locked()) continue;
        const bank = PHOTO_GAMES[game] ? "photos" : game === "huroof" ? "presets" : game;
        if (!pathname.startsWith(`/api/${bank}/`) && pathname !== "/api/suggestions") continue;
        room.hosting.contentChanged();
        broadcast(room);
      }
    });
  }
  if (pathname === "/api/suggestions") return handleSuggestions(req, res);
  if (pathname === "/api/letters") {
    const room = findRoom(new URL(req.url, "http://x").searchParams.get("room") || "main");
    return json(res, 200, countsFromBank(room?.bank || buildBankFromPresets([])));
  }

  if (/^\/api\/(presets|taboo|ghareeb|fib|draw|codenames|truth|photos\/bank)(\/|$)/.test(pathname) && !adminAllowed(req, res, pathname)) return;

  if (pathname.startsWith("/api/truth")) {
    handleTruthApi(req, res, pathname, new URL(req.url, "http://x"));
    return;
  }

  if (pathname === "/api/photos/bank" || pathname.startsWith("/api/photos/bank/")) {
    handlePhotosAdminApi(req, res, pathname);
    return;
  }

  // ألعاب الصور: الأقسام المتاحة لكل لعبة ومجموعة، وحقوق الصور (قراءة فقط)
  if (pathname === "/api/photos/packs") {
    const q = new URL(req.url, "http://x").searchParams;
    const mode = PHOTO_MODES.includes(q.get("mode")) ? q.get("mode") : "blur";
    return json(res, 200, { mode, packs: photoPacks(mode) });
  }
  if (pathname === "/api/photos/credits") {
    return json(res, 200, photoCredits());
  }

  if (pathname.startsWith("/api/codenames")) {
    handleCodenamesApi(req, res, pathname, new URL(req.url, "http://x"));
    return;
  }

  if (pathname.startsWith("/api/presets")) {
    handlePresetsApi(req, res, pathname, new URL(req.url, "http://x"));
    return;
  }

  if (pathname.startsWith("/api/taboo")) {
    handleTabooApi(req, res, pathname, new URL(req.url, "http://x"));
    return;
  }

  if (pathname.startsWith("/api/draw")) {
    handleDrawApi(req, res, pathname, new URL(req.url, "http://x"));
    return;
  }

  if (pathname.startsWith("/api/fib")) {
    handleFibApi(req, res, pathname, new URL(req.url, "http://x"));
    return;
  }

  if (pathname.startsWith("/api/ghareeb")) {
    handleGhareebApi(req, res, pathname, new URL(req.url, "http://x"));
    return;
  }

  if (pathname === "/api/update" || pathname.startsWith("/api/update/")) {
    handleUpdateApi(req, res, pathname).catch((err) => json(res, 500, { ok: false, error: String(err.message || err) }));
    return;
  }

  if (pathname === "/api/health") {
    res.writeHead(200, { "Content-Type": MIME[".json"] });
    return res.end(JSON.stringify({ ok: true, app: "horoof-maa-hussein", port: ACTIVE_PORT, rooms: rooms.size, active: [...rooms.values()].filter((r) => r.clients.size).length, uptime: process.uptime() }));
  }

  // تشخيص الأجهزة: public/js/diag.js يبلّغ هنا عند فتح الصفحة وعند أي خطأ
  if (pathname === "/api/client-log" && req.method === "POST") {
    let raw = "";
    req.on("data", (c) => {
      if (raw.length < 4096) raw += c;
    });
    req.on("end", () => {
      try {
        const m = JSON.parse(raw);
        const ip = (req.socket.remoteAddress || "").replace(/^::ffff:/, "");
        const dev = shortDevice(String(m.ua || ""));
        const page = String(m.page || "").slice(0, 40);
        if (m.kind === "open") console.log(`  [PHONE] فتح ${page} — ${dev} (${ip})`);
        else console.log(`  \x1b[31m[!]  ${m.kind === "stuck" ? "لم تعمل اللعبة" : "خطأ"} على ${dev} (${ip}) ${page}: ${String(m.msg || "").slice(0, 600)}\x1b[0m`);
      } catch {}
      res.writeHead(204);
      res.end();
    });
    return;
  }

  if (pathname === "/api/network") {
    // أونلاين: العنوان العام هو الطريق الوحيد
    const proto = String(req.headers["x-forwarded-proto"] || "http").split(",")[0];
    const publicUrl = PUBLIC_URL || (ONLINE ? `${proto}://${req.headers.host}` : null);
    res.writeHead(200, { "Content-Type": MIME[".json"] });
    return res.end(
      JSON.stringify({
        port: ACTIVE_PORT,
        online: ONLINE,
        shortPort: ACTIVE_SHORT_PORT,
        host: req.headers.host || `localhost:${ACTIVE_PORT}`,
        addresses: ONLINE ? [] : lanAddresses(),
        publicUrl: publicUrl || (TUNNEL.status === "ok" ? TUNNEL.url : null),
        tunnel: publicUrl ? { status: "ok", url: publicUrl, error: null } : TUNNEL,
      })
    );
  }

  // ---------- صفحات ----------
  if (PATHS[pathname]) {
    return serveFile(res, path.join(ROOT, PATHS[pathname]));
  }

  // ---------- ملفات ثابتة ----------
  // /css/* /js/*        → public/
  // /shared/* /data/*   → المجلدات المقابلة
  const rel = pathname.replace(/^\/+/, "");
  const segments = rel.split("/").filter(Boolean);

  const publicAbs = safeJoin(path.join(ROOT, "public"), rel);
  if (publicAbs && fs.existsSync(publicAbs) && fs.statSync(publicAbs).isFile()) {
    return serveFile(res, publicAbs);
  }

  // صور ألعاب الصور: presets/الصور/images/
  if (segments[0] === "photos" && segments.length === 2) {
    const abs = safeJoin(PHOTOS_IMAGES, decodeURIComponent(segments[1]));
    if (abs && fs.existsSync(abs) && fs.statSync(abs).isFile()) return serveFile(res, abs);
  }

  if (segments[0] === "shared" || rel === "data/board.json") {
    const abs = safeJoin(path.join(ROOT, segments[0]), segments.slice(1).join("/"));
    if (abs && fs.existsSync(abs) && fs.statSync(abs).isFile()) {
      return serveFile(res, abs);
    }
  }

  res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
  res.end("404");
});

/* ------------------------------------------------------------------ */
/*  WebSocket                                                           */
/* ------------------------------------------------------------------ */

const wss = new WsServer(server, { path: "/ws" });

wss.onconnection = (conn, req) => {
  const ip = clientIp(req || conn.req);
  let room = null;

  conn.onmessage = (text) => {
    let msg;
    try {
      msg = JSON.parse(text);
    } catch {
      return;
    }

    // لا يُقبل شيء غير «hello» والنبض قبل نجاح التعريف
    if (msg.t !== "hello" && msg.t !== "ping" && !conn.meta.verified) return;
    if (room?.recoveryAt && !["hello", "ping", "chooseMode", "pictureWatch"].includes(msg.t)) return;
    if (room?.mode === "host" && typeof msg.t === "string" && msg.t.startsWith("ghareeb")) {
      const g = room.state.ghareeb;
      const id = conn.meta.playerId;
      if (room.state.game !== "ghareeb" || conn.meta.role !== "player" || !g.participants?.includes(id) || g.awaiting || g.paused ||
          msg.n !== g.n || msg.ballotId !== g.ballotId || (g.until && Date.now() >= g.until)) return;
      if (msg.t === "ghareebVote" || msg.t === "ghareebP2Vote") {
        const team = room.state.players[id].team;
        const votes = g.mode === "ffa" ? g.ballots.all : g.ballots[team];
        if (Object.hasOwn(votes, id)) return;
        if (msg.targetId) {
          if (!g.participants.includes(msg.targetId) || id === msg.targetId) return;
          if (g.mode === "teams" && (room.state.players[msg.targetId].team === team) !== g.p2) return;
        }
      }
    }

    switch (msg.t) {
      case "hello": {
        // كل «hello» يبدأ من الصفر: لا يرث الاتصال تحقّقاً سابقاً
        room?.clients.delete(conn);
        room?.drawChannel.leave(conn);
        room?.hosting.presence();
        if (!["player", "referee", "screen", "buzzer"].includes(msg.role || "screen")) return conn.close(1008, "invalid role");
        conn.meta = { role: msg.role || "screen", room: String(msg.room || "main") };
        // جرس فريق: 'a' أو 'b' — لا يحتاج رمز اقتران، وظيفته الضغط فقط
        if (conn.meta.role === "buzzer") conn.meta.team = msg.team === "b" ? "b" : "a";
        // لاعب (صفحة /play): هويته معرّف ثابت محفوظ في جواله
        if (conn.meta.role === "player") {
          const pid = String(msg.playerId || "");
          if (!/^[A-Za-z0-9_-]{6,40}$/.test(pid) || pid in Object.prototype) return conn.close(1008, "bad player id");
          conn.meta.playerId = pid;
        }

        if (tooMany(`find:${ip}`, 30)) return conn.close(1008, "too many attempts");
        room = findRoom(conn.meta.room);
        if (!room) {
          countAttempt(`find:${ip}`);
          conn.send(JSON.stringify({ t: "noroom", room: conn.meta.room }));
          return;
        }

        if (conn.meta.role === "player") {
          const key = typeof msg.playerKey === "string" ? msg.playerKey.slice(0, 64) : "";
          const bound = room.playerKeys.get(conn.meta.playerId);
          if (bound && bound !== key) return conn.close(1008, "player id taken");
          if (key) room.playerKeys.set(conn.meta.playerId, key);
          conn.meta.playerKey = key;
        }

        conn.meta.host = ONLINE
          ? sameSecret(msg.hostKey, room.hostKey)
          : conn.meta.role === "screen" && isHostComputer(req || conn.req);

        if (conn.meta.role === "referee" && room.hostId) {
          conn.send(JSON.stringify({ t: "openPlayer" }));
          return;
        }
        if (conn.meta.role === "referee" && !conn.meta.host) {
          const guesses = [`pair:${ip}`, `pair-room:${room.id}`];
          const locked = tooMany(guesses[0], 12) || tooMany(guesses[1], 60);
          if (locked || !sameSecret(msg.pairCode, room.pairCode)) {
            if (msg.pairCode && !locked) guesses.forEach(countAttempt);
            conn.send(JSON.stringify({
              t: "pairing",
              status: locked ? "locked" : msg.pairCode ? "invalid" : "required",
            }));
            return;
          }
        }

        // الاقتران وحده لا يمنح حق الاطّلاع على حالة الحكم قبل اختيار النظام.
        if (conn.meta.role === "referee" && room.mode !== "referee") conn.meta.role = "organizer";
        conn.meta.verified = true;
        room.clients.add(conn);
        room.hosting.presence();
        broadcast(room); // لتحديث عدّاد المتصلين
        break;
      }

      case "chooseMode": room.hosting.choose(conn, msg); break;
      case "hostCommand": room.hosting.command(conn, msg); break;
      case "playerReady": room.hosting.playerReady(conn, msg); break;
      case "matchVote": room.hosting.vote(conn, msg); break;
      case "reviewRequest":
      case "reviewVote": {
        if (conn.meta.role !== "player" || room.mode !== "host") return;
        if (msg.t === "reviewRequest") room.review.request(conn.meta.playerId, msg);
        else room.review.vote(conn.meta.playerId, msg);
        break;
      }

      case "action": {
        if (conn.meta.role !== "referee" || room.mode !== "referee") return;
        handleAction(room, msg.action);
        break;
      }

      // ضغطة جرس من هاتف لاعب — أول ضغطة فقط تُقبل، والباقي يُتجاهل
      // لاعب يكتب اسمه ويختار فريقه (أو يغيّرهما لاحقاً)
      case "join": {
        if (conn.meta.role !== "player" || !room) return;
        if (room.hosting.locked() && !room.state.players[conn.meta.playerId]) {
          conn.send(JSON.stringify({ t: "hostNotice", text: "يمكنك الانضمام بعد نهاية المباراة الحالية." }));
          return;
        }
        if (room.hosting.locked()) return;
        // لاعب دخل من الطريق الآخر (الإنترنت والشبكة المحلية) فصار له جوال «جديد»:
        // إن وُجد لاعب غير متصل بنفس الاسم نعيده إليه (اسمه وفريقه ونقاطه) بدل إنشاء «أحمد 2».
        if (room.mode !== "host" && !room.state.players?.[conn.meta.playerId]) {
          const norm = (x) => String(x || "").trim().replace(/\s+/g, " ").toLowerCase();
          const online = new Set(onlinePlayerIds(room));
          const twin = Object.values(room.state.players || {}).find(
            (pl) => !pl.pseudo && norm(pl.name) === norm(msg.name) && !online.has(pl.id)
          );
          if (twin) {
            room.playerKeys.delete(twin.id); // جواله الجديد يربط سرّه به
            conn.send(JSON.stringify({ t: "adopt", playerId: twin.id }));
            return;
          }
        }
        handleAction(room, {
          type: "playerJoin",
          payload: { id: conn.meta.playerId, name: msg.name, team: msg.team, avatar: msg.avatar },
        });
        room.hosting.presence();
        break;
      }

      // ضغطة جرس — من لاعب (/play) أو من جرس فريق قديم (/buzzer?team=a)
      case "huroofRing":
      case "huroofSkip":
      case "huroofAnswer":
      case "huroofCell": {
        if (room.mode !== "host" || room.state.game !== "huroof" || conn.meta.role !== "player") return;
        handleAction(room, { type: msg.t, payload: { id: conn.meta.playerId, n: msg.n, text: msg.text, cellId: msg.cellId } });
        break;
      }
      case "buzz": {
        if (room?.mode === "host") return;
        if (!room || (conn.meta.role !== "buzzer" && conn.meta.role !== "player")) return;
        const id = conn.meta.role === "player" ? conn.meta.playerId : `team:${conn.meta.team || "a"}`;
        const team = conn.meta.role === "player" ? room.state.players?.[id]?.team : conn.meta.team || "a";
        const b = room.state.current.buzz;
        if (!b?.enabled) {
          conn.send(JSON.stringify({ t: "buzzed", ok: false, reason: "disabled", team }));
          return;
        }
        if (!b.open || b.phase !== "open") {
          conn.send(JSON.stringify({ t: "buzzed", ok: false, reason: b.player ? "taken" : "closed", team, winner: b.winner }));
          return;
        }
        handleAction(room, { type: "playerBuzz", payload: { id, at: Date.now() } });
        const ok = room.state.current.buzz.player?.id === id;
        conn.send(JSON.stringify({
          t: "buzzed",
          ok,
          team,
          reason: ok ? undefined : "blocked",
          at: room.state.current.buzz.at,
        }));
        break;
      }

      case "ping": {
        conn.send(JSON.stringify({ t: "pong", serverTime: Date.now() }));
        if (conn.meta.role === "screen" && conn.meta.host && conn.meta.verified && !room.recoveryAt) room.hosting.refreshPhotos();
        break;
      }

      // «خربشة»: متابعة الورقة (التلفاز، الحكم، الجوالات)
      case "drawRight":
      case "drawWrong": {
        const d = room?.state.draw;
        if (!d || room.mode !== "host" || room.state.game !== "draw" || conn.meta.role !== "player" || d.mode !== "voice" ||
            d.drawer?.id !== conn.meta.playerId || msg.turn !== d.turn || msg.phase !== d.phase || !d.timer.running || Date.now() >= d.timer.endsAt ||
            !(d.phase === "steal" || d.phase === "turn" && msg.t === "drawRight")) return;
        handleAction(room, { type: msg.t });
        break;
      }
      case "drawWatch": {
        if (!room) return;
        if (msg.on === false) return room.drawChannel.leave(conn);
        if (room.mode === "host" && (room.state.game !== "draw" || room.state.draw.phase === "paused")) return;
        const d = room.state.draw;
        const writer = conn.meta.role === "player" && room.state.game === "draw" && d.phase === "turn" && d.drawer?.id === conn.meta.playerId;
        room.drawChannel.join(conn, writer);
        break;
      }

      // ضربات الفرشاة: من الرسّام الحالي وفي وقت الرسم فقط
      case "draw": {
        const d = room?.state.draw;
        if (!d || conn.meta.role !== "player" || room.state.game !== "draw" || d.phase !== "turn" || d.drawer?.id !== conn.meta.playerId) return;
        if (!d.timer.running || Date.now() >= d.timer.endsAt) return;
        if (room.drawChannel.write(conn, msg.m, text.length) && ["end", "op", "undo", "reset"].includes(msg.m.k)) saveStateSoon(room);
        break;
      }

      // الرسّام: اختيار إحدى الكلمات الثلاث أو تبديلها
      case "drawChoose":
      case "drawSwap": {
        if (!room || conn.meta.role !== "player" || room.state.game !== "draw") return;
        if (room.state.draw.drawer?.id !== conn.meta.playerId) return;
        if (room.mode === "host" && (msg.turn !== room.state.draw.turn || Date.now() >= room.state.draw.timer.endsAt)) return;
        handleAction(room, { type: msg.t, payload: { level: Number(msg.level) } });
        break;
      }

      // زملاء الرسّام يطلبون تلميحاً، ومن يُكتب له يخمّن (المحرّك يتحقّق من الفريق والدور)
      case "drawHint":
      case "drawGuess": {
        if (!room || conn.meta.role !== "player" || room.state.game !== "draw") return;
        const d = room.state.draw;
        const now = Date.now();
        if (room.mode === "host" && (msg.turn !== d.turn || msg.phase !== d.phase || !d.participants?.includes(conn.meta.playerId) || !d.timer.running || now >= d.timer.endsAt)) return;
        if (!room.state.players?.[conn.meta.playerId]) return;
        const guess = String(msg.text || "").trim();
        if (msg.t === "drawGuess") {
          if (guess.length > DRAW_ANSWER_LENGTH || (room.mode !== "host" && now - (conn.drawGuessAt || 0) < 400)) return;
          conn.drawGuessAt = now;
        }
        handleAction(room, {
          type: msg.t,
          payload: { playerId: conn.meta.playerId, index: Number(msg.index) || 0, text: guess, now },
        });
        break;
      }

      // سمّيها: يكفي تأكيد واحد من شاشة التشغيل بعد رسم الصورة الكاملة.
      case "pictureShown": {
        const g = room.state.photos.rapid;
        if (conn.meta.role !== "screen" || !conn.meta.host || room.state.game !== "photoName" || g.phase !== "rapid" ||
            g.pausedAt || msg.n !== g.n || msg.since !== g.since || rapidShown(room, g)) return;
        room.rapidShown = { n: g.n, since: g.since };
        broadcast(room);
        break;
      }
      // التلفاز يرسل نسخة مصغّرة مما رُسم فعلاً، من دون ملف الصورة أو طبقاتها المخفية.
      case "pictureWatch": {
        if (conn.meta.role !== "player" || !PHOTO_MODES.includes(msg.mode)) return;
        conn.meta.picture = msg.on ? msg.mode : null;
        broadcast(room);
        if (msg.on) sendPicture(room, conn);
        break;
      }
      case "pictureFrame": {
        if (conn.meta.role !== "screen" || !conn.meta.host || !currentPicture(room, msg) ||
            typeof msg.src !== "string" || msg.src.length > 130000 || !/^data:image\/(jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(msg.src)) return;
        const { t, mode, n, since, src } = msg;
        const text = JSON.stringify({ t, mode, n, since, src });
        if (room.pictureFrame?.text === text) return;
        room.pictureFrame = { mode, n, since, text };
        for (const c of room.clients) sendPicture(room, c);
        break;
      }
      case "photosAttempt":
      case "photosRight": {
        const mode = PHOTO_GAMES[room.state.game];
        const g = room.state.photos[mode];
        const id = conn.meta.playerId;
        const now = Date.now();
        if (conn.meta.role !== "player" || room.mode !== "host" || !g?.participants?.includes(id) || g.pausedAt || g.n !== msg.n || now >= g.until) return;
        if (msg.t === "photosRight") {
          if (g.phase === "rapid" && g.corrector === id && rapidShown(room, g)) handleAction(room, { type: msg.t, payload: { mode, n: g.n, now } });
          return;
        }
        if (!(g.phase === "rapid" && !g.corrector && room.state.players[id].team === g.turn || g.phase === "answer" && g.buzz?.id === id)) return;
        const guess = String(msg.text || "").trim();
        if (guess.length > PHOTO_ANSWER_LENGTH || !answerKey(guess)) return;
        handleAction(room, { type: msg.t, payload: { mode, playerId: id, n: g.n, text: guess, now } });
        break;
      }
      // ألعاب الصور: جرس لاعب (المحرّك يحسم أول ضغطة وقفل الفريق)
      case "photosRing": {
        if (!room || conn.meta.role !== "player") return;
        const mode = PHOTO_GAMES[room.state.game];
        if (!mode || !room.state.players?.[conn.meta.playerId]) return;
        const g = room.state.photos[mode];
        const now = Date.now();
        if (room.mode === "host") {
          if (g.phase !== "reveal" || msg.n !== g.n || !g.participants?.includes(conn.meta.playerId) || now >= photoDeadline(g)) return;
        } else if (now - (conn.photosAt || 0) < 250) return;
        conn.photosAt = now;
        handleAction(room, { type: "photosRing", payload: { mode, playerId: conn.meta.playerId, now } });
        break;
      }

      // «سمّيها»: لاعب من الفريق صاحب الدور يتخطّى الصورة (للسرعة، بلا نقطة)
      case "photosSkip": {
        if (!room || conn.meta.role !== "player" || PHOTO_GAMES[room.state.game] !== "rapid") return;
        const g = room.state.photos?.rapid;
        const pl = room.state.players?.[conn.meta.playerId];
        if (!g || !pl || g.phase !== "rapid" || g.pausedAt || (g.corrector ? g.corrector !== pl.id || !rapidShown(room, g) : pl.team !== g.turn)) return;
        const now = Date.now();
        if (room.mode === "host" && (!g.participants?.includes(pl.id) || now >= g.until)) return;
        if (Number(msg.n) !== g.n || (!g.participants && now - (conn.photosAt || 0) < 400)) return;
        conn.photosAt = now;
        handleAction(room, { type: "photosSkip", payload: { mode: "rapid", n: g.n, by: pl.name, now } });
        break;
      }

      // «كذبة ولا حقيقة؟»: لاعب من فريق الدور يختار حقيقة أم كذبة (المحرّك يتحقّق من الفريق والرقم)
      case "truthAnswer": {
        if (!room || conn.meta.role !== "player" || room.state.game !== "truth") return;
        if (!room.state.players?.[conn.meta.playerId]) return;
        if (typeof msg.pick !== "boolean") return;
        if (room.mode !== "host" && Date.now() - (conn.truthAt || 0) < 250) return;
        conn.truthAt = Date.now();
        handleAction(room, { type: "truthAnswer", payload: { playerId: conn.meta.playerId, pick: msg.pick, n: Number(msg.n) } });
        break;
      }

      // «الأسماء السرّية»: تلميح الجاسوس، وترشيح البطاقة وتأكيدها و«نكتفي» من لاعبي الفريق
      // (المحرّك يتحقّق من الفريق والدور ومن هو الجاسوس)
      case "codenamesClue":
      case "codenamesVote":
      case "codenamesConfirm":
      case "codenamesPass": {
        if (room?.review.active()) return;
        if (!room || conn.meta.role !== "player" || room.state.game !== "codenames") return;
        if (!room.state.players?.[conn.meta.playerId]) return;
        const c = room.state.codenames;
        if (room.mode === "host") {
          if (msg.turn !== c.turn || msg.n !== c.reveals || !c.participants?.includes(conn.meta.playerId) || c.awaiting || c.paused) return;
        } else if (Date.now() - (conn.codenamesAt || 0) < 150) return;
        conn.codenamesAt = Date.now();
        handleAction(room, {
          type: msg.t,
          payload: {
            playerId: conn.meta.playerId,
            i: Number(msg.i),
            n: Number(msg.n),
            word: String(msg.word || "").slice(0, 40),
            count: Number(msg.count),
          },
        });
        break;
      }

      // ⏭ الشارح يتخطّى الكلمة من جواله (فقط الشارح الحالي)
      case "tabooChallenge":
      case "tabooVote":
      case "tabooRight":
      case "tabooSkip": {
        if (!room || conn.meta.role !== "player") return;
        if (room.mode === "host") {
          const t = room.state.taboo;
          const id = conn.meta.playerId;
          const now = Date.now();
          if (room.state.game !== "taboo" || !t.participants?.includes(id) || t.turn !== msg.turn || t.cardNo !== msg.cardNo) return;
          if (msg.t === "tabooVote") {
            if (t.trial?.eligible.includes(id)) handleAction(room, { type: msg.t, payload: { id, now, foul: msg.foul } });
            return;
          }
          if (t.phase !== "turn" || now >= t.timer.endsAt) return;
          if (msg.t === "tabooChallenge") {
            const online = onlinePlayerIds(room);
            const eligible = t.participants.filter(pid => pid !== t.describer.id && online.includes(pid));
            return handleAction(room, { type: msg.t, payload: { now, id, eligible, reason: String(msg.reason) } });
          }
          if (t.describer.id !== id || (msg.t === "tabooSkip" && !skipsLeft(t, t.turnTeam))) return;
          return handleAction(room, { type: msg.t, payload: { now } });
        }
        if (msg.t !== "tabooSkip") return;
        if (room.state.game !== "taboo" || room.state.taboo?.describer?.id !== conn.meta.playerId) return;
        handleAction(room, { type: "tabooSkip" });
        break;
      }

      // «الجواب المخادع»: تقديم الجواب وتعديله واختيار الجواب — من جوال اللاعب نفسه فقط
      case "fibSubmit":
      case "fibUnsubmit":
      case "fibVote": {
        if (!room || conn.meta.role !== "player" || room.state.game !== "fib") return;
        if (!room.state.players?.[conn.meta.playerId]) return;
        const f = room.state.fib;
        if (msg.t === "fibSubmit" && (typeof msg.text !== "string" || msg.text.length > FIB_ANSWER_MAX)) return;
        if (room.mode === "host" && (!f.participants?.includes(conn.meta.playerId) || msg.n !== f.n || !f.timer.running || Date.now() >= f.timer.endsAt)) return;
        handleAction(room, {
          type: msg.t,
          payload: { playerId: conn.meta.playerId, text: msg.t === "fibSubmit" ? msg.text : "", optionId: String(msg.optionId || "") },
        });
        break;
      }

      // استوفى حارس رسائل الغريب أعلاه شروط المشاركة والدور والاقتراع والاستعداد.
      case "ghareebGuess": {
        if (room?.mode !== "host") return;
        const g = room.state.ghareeb;
        if (g.phase !== "guess" || !g.guessOpen || g.odd.a !== conn.meta.playerId || !(g.until > Date.now()) || !validGhareebGuess(msg.word)) return;
        handleAction(room, { type: "ghareebGuess", payload: { word: msg.word } });
        break;
      }
      case "ghareebVote": {
        if (!room || conn.meta.role !== "player") return;
        if (room.state.game !== "ghareeb" || room.state.ghareeb?.phase !== "vote") return;
        handleAction(room, {
          type: "ghareebVote",
          payload: { playerId: conn.meta.playerId, targetId: String(msg.targetId || "") },
        });
        break;
      }

      // المسؤول يضغط «أجبت» من جواله فيُفتح زر «سألت» عند السائل
      case "ghareebAnswered": {
        if (!room || conn.meta.role !== "player") return;
        const g = room.state.ghareeb;
        if (room.state.game !== "ghareeb" || g?.phase !== "turn" || g.targetId !== conn.meta.playerId) return;
        handleAction(room, { type: "ghareebAnswered", payload: { playerId: conn.meta.playerId } });
        break;
      }

      // السائل يضغط «سألت» بعد «أجبت»: ينتهي الدور ويبدأ التالي بلا تدخّل الحكم
      case "ghareebAsked": {
        if (!room || conn.meta.role !== "player") return;
        const g = room.state.ghareeb;
        if (room.state.game !== "ghareeb" || g?.phase !== "turn" || !g.answered || g.askerId !== conn.meta.playerId) return;
        handleAction(room, { type: "ghareebNextTurn" });
        break;
      }

      // اللاعب يطلب بدء التصويت من جواله (الخادم يتحقق من المرحلة والدور)
      case "ghareebVoteRequest": {
        if (!room || conn.meta.role !== "player") return;
        if (room.state.game !== "ghareeb" || room.state.ghareeb?.phase !== "turn") return;
        handleAction(room, { type: "ghareebVoteRequest", payload: { playerId: conn.meta.playerId } });
        break;
      }

      // 🗳 تصويت المرحلة الثانية — داخل فريق اللاعب نفسه
      case "ghareebP2Vote": {
        if (!room || conn.meta.role !== "player") return;
        if (room.state.game !== "ghareeb" || room.state.ghareeb?.phase !== "p2") return;
        handleAction(room, {
          type: "ghareebP2Vote",
          payload: { playerId: conn.meta.playerId, targetId: String(msg.targetId || "") },
        });
        break;
      }

      // الشاشة الكبيرة تُبلغ إن كانت بملء الشاشة (ليعرض الحكم الزر المناسب)
      case "screenInfo": {
        if (conn.meta.role !== "screen" || !room) return;
        // محلياً: ملء الشاشة يخصّ نافذة هذا الكمبيوتر، لا التلفاز البعيد
        if (!ONLINE && !conn.meta.host) return;
        const full = !!msg.fullscreen;
        if (room.screenFullscreen === full) return;
        room.screenFullscreen = full;
        broadcast(room);
        break;
      }
    }
  };

  conn.onclose = () => {
    room?.drawChannel.leave(conn);
    // نستدعي المعالج الأصلي أولاً حتى يُزال الاتصال من قائمة الخادم
    if (conn._wsCleanup) conn._wsCleanup();
    if (!room) return;
    room.clients.delete(conn);
    if (shuttingDown) return;
    room.hosting.presence();
    if (!room.clients.size) room.emptySince = Date.now();
    broadcast(room);
  };
};

/* ------------------------------------------------------------------ */
/*  التشغيل                                                             */
/* ------------------------------------------------------------------ */

/**
 * عناوين الكمبيوتر على الشبكة، الأفضل أولاً — رمز QR يستعمل الأول.
 * نتجاهل العناوين التي لا يصل إليها أي جوال: 169.254.x.x (محوّل بلا شبكة)،
 * ومحوّلات WSL وHyper-V وVirtualBox وVMware وVPN، ونقدّم الواي فاي ثم الإيثرنت.
 */
const VIRTUAL_NIC = /vEthernet|WSL|Hyper-V|VirtualBox|VMware|VMnet|Loopback|Bluetooth|Tailscale|ZeroTier|Hamachi|Radmin|OpenVPN|WireGuard|TAP-|Tun|VPN|Docker|Npcap/i;
/** وصف قصير للجهاز من User-Agent: «iPhone iOS 15.4 Safari» أو «Android 10 Chrome 90». */
function shortDevice(ua) {
  let os = "جهاز";
  let m;
  if ((m = ua.match(/(iPhone|iPad|iPod).*? OS (\d+)[_.](\d+)/))) os = `${m[1]} iOS ${m[2]}.${m[3]}`;
  else if ((m = ua.match(/Android ([\d.]+)/))) os = `Android ${m[1]}`;
  else if (/Windows/.test(ua)) os = "Windows";
  else if (/Mac OS X/.test(ua)) os = "Mac";
  let br = "";
  if ((m = ua.match(/(CriOS|Chrome|FxiOS|Firefox|SamsungBrowser|EdgiOS|Edg|OPR)\/(\d+)/))) br = `${m[1]} ${m[2]}`;
  else if ((m = ua.match(/Version\/(\d+(\.\d+)?).*Safari/))) br = `Safari ${m[1]}`;
  if (/FBAN|FBAV|Instagram|WhatsApp|Snapchat|Line\//.test(ua)) br += " (داخل تطبيق)";
  return `${os} ${br}`.trim();
}

function lanAddresses() {
  const out = [];
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family !== "IPv4" && net.family !== 4) continue;
      if (net.internal || net.address.startsWith("169.254.")) continue;
      out.push({ name, address: net.address });
    }
  }
  const score = ({ name, address }) => {
    let s = 0;
    if (VIRTUAL_NIC.test(name)) s -= 100;
    if (/wi-?fi|wlan|wireless|لاسلكي/i.test(name)) s += 30;
    else if (/ethernet|^eth|^en/i.test(name)) s += 20;
    if (/^192\.168\./.test(address) || /^10\./.test(address) || /^172\.(1[6-9]|2\d|3[01])\./.test(address)) s += 10;
    return s;
  };
  return out.sort((a, b) => score(b) - score(a));
}

/**
 * هل يردّ برنامج آخر على 127.0.0.1:port؟
 * على ويندوز يمكن لبرنامجين حجز نفس رقم المنفذ (واحد على 127.0.0.1 والآخر على 0.0.0.0)،
 * فتعمل اللعبة للجوالات بينما يفتح «localhost» على الكمبيوتر برنامجاً آخر (مثل إضافات Adobe).
 * لذلك نتأكد أن المنفذ فارغ محلياً قبل استخدامه.
 */
function localPortTaken(port) {
  return new Promise((resolve) => {
    const sock = net.connect({ host: "127.0.0.1", port });
    const done = (taken) => {
      sock.destroy();
      resolve(taken);
    };
    sock.setTimeout(600, () => done(false));
    sock.once("connect", () => done(true));
    sock.once("error", () => done(false));
  });
}

/** يحوّل «http://العنوان» إلى شاشة التلفاز، و«العنوان/play» إلى صفحة اللاعب. */
async function startShortLink() {
  if (!SHORT_PORT || (await localPortTaken(SHORT_PORT))) return;
  const redirect = http.createServer((req, res) => {
    let url;
    try {
      url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
    } catch {
      res.writeHead(400);
      return res.end();
    }
    const page = url.pathname === "/" ? "/tv" : url.pathname;
    res.writeHead(302, { Location: `http://${url.hostname}:${ACTIVE_PORT}${page}${url.search}`, "Cache-Control": "no-store" });
    res.end();
  });
  redirect.on("error", () => {});
  redirect.listen(SHORT_PORT, HOST, () => {
    ACTIVE_SHORT_PORT = SHORT_PORT;
    // الشاشات المفتوحة تعيد رسم الروابط
    const msg = JSON.stringify({ t: "net", tunnel: TUNNEL });
    for (const room of rooms.values()) for (const c of room.clients) if (c.open) c.send(msg);
  });
}

/** ملف صغير يحفظ المنفذ الفعلي ليعرف ابدأ-اللعبة.bat أين تعمل اللعبة إن فُتح مرة ثانية. */
const PORT_FILE = path.join(ROOT_DIR_FOR_PORT(), "data", "active-port.txt");
function ROOT_DIR_FOR_PORT() {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
}
function writePortFile(port) {
  if (args.includes("--no-port-file")) return;
  try {
    fs.writeFileSync(PORT_FILE, String(port));
  } catch {
    /* غير ضروري */
  }
}
function clearPortFile() {
  if (args.includes("--no-port-file")) return;
  try {
    if (fs.readFileSync(PORT_FILE, "utf8").trim() === String(ACTIVE_PORT)) fs.unlinkSync(PORT_FILE);
  } catch {
    /* غير ضروري */
  }
}

/** يفتح الشاشة الكبيرة على هذا الكمبيوتر (Chrome أولاً) — ويندوز فقط. */
function openScreen(port) {
  if (process.platform !== "win32") return;
  const script = path.join(ROOT_DIR_FOR_PORT(), "server", "open-screen.ps1");
  try {
    const child = spawn(
      "powershell.exe",
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-WindowStyle", "Hidden", "-File", script, "-Port", String(port)],
      // بلا detached: على ويندوز يفشل PowerShell بصمت إن شُغّل منفصلاً بلا نافذة طرفية.
      // السكربت ينتهي خلال ثوانٍ، والمتصفح الذي يفتحه مستقل عن الخادم تماماً.
      { stdio: "ignore", windowsHide: true }
    );
    child.on("error", () => {
      console.log(`  [!]  تعذّر فتح الشاشة تلقائياً — افتح: http://127.0.0.1:${port}/screen`);
    });
    child.unref();
  } catch (err) {
    console.log(`  [!]  تعذّر فتح الشاشة تلقائياً — افتح: http://127.0.0.1:${port}/screen`);
  }
}

/** يضغط F11 على نافذة الشاشة الكبيرة (ويندوز فقط) — بأمر من جوال الحكم. */
function toggleScreenFullscreen() {
  if (process.platform !== "win32") return;
  const script = path.join(ROOT_DIR_FOR_PORT(), "server", "screen-fullscreen.ps1");
  try {
    const child = spawn(
      "powershell.exe",
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-WindowStyle", "Hidden", "-File", script, "-Port", String(ACTIVE_PORT)],
      { stdio: "ignore", windowsHide: true }
    );
    child.on("error", () => {});
    child.unref();
  } catch {
    /* تجاهل */
  }
}

// يمنع فتح مشغّل الاختبار مرتين بحفظ واحد، ويحافظ على عنوان الجوال عند الاستعادة.
function checkFixedPort(port) {
  if (!args.includes("--fixed-port")) return;
  console.error(`المنفذ ${port} مشغول. إن كانت نافذة الاختبار مفتوحة فاستخدمها، أو أغلق البرنامج الذي يشغل المنفذ أولاً.`);
  process.exit(1);
}

async function startServer(port) {
  if (await localPortTaken(port)) {
    checkFixedPort(port);
    console.log(`\x1b[33m[تنبيه] المنفذ ${port} مستخدم من برنامج آخر على هذا الكمبيوتر — ننتقل إلى ${port + 1}...\x1b[0m`);
    return startServer(port + 1);
  }
  server.removeAllListeners("error");
  server.on("error", (err) => {
    if (err.code === "EADDRINUSE") {
      checkFixedPort(port);
      console.log(`\x1b[33m[تنبيه] المنفذ ${port} مشغول — يبدو أن نسخة أخرى من اللعبة تعمل.\x1b[0m`);
      console.log(`\x1b[33m        جارٍ المحاولة على المنفذ ${port + 1}...\x1b[0m`);
      console.log("\x1b[33m        أغلق نافذة الخادم القديمة، ولا تفتح الشاشة من الرابط القديم،\x1b[0m");
      console.log("\x1b[33m        وإلا ستفتح رموز QR على الخادم القديم وتُرجع صفحة 404.\x1b[0m");
      startServer(port + 1);
    } else {
      console.error("Server error:", err);
    }
  });

  server.listen(port, HOST, () => {
    serverStarted = true;
    ACTIVE_PORT = port;
    writePortFile(port);
    process.send?.({ ready: port });
    startShortLink();
    if (OPEN_SCREEN) openScreen(port);
    if (USE_TUNNEL) {
      startTunnel({
        port,
        rootDir: path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."),
        onChange: (s) => {
          TUNNEL = s;
          // كل الشاشات تعيد رسم رموز QR
          const msg = JSON.stringify({ t: "net", tunnel: s });
          for (const room of rooms.values()) for (const c of room.clients) if (c.open) c.send(msg);
        },
      });
    }
    const addrs = lanAddresses();
    const totalQuestions = Object.values(BANK).reduce((s, v) => s + v.length, 0);

    console.log("\n\x1b[35m╔══════════════════════════════════════════════╗\x1b[0m");
    console.log("\x1b[35m║       حروف مع حسين — الخادم يعمل الآن      ║\x1b[0m");
    console.log("\x1b[35m╚══════════════════════════════════════════════╝\x1b[0m\n");
    console.log(`  [TV]  الشاشة الكبيرة : \x1b[36mhttp://127.0.0.1:${port}/screen\x1b[0m`);
    console.log(`  [REF]  المضيف أو الحكم : \x1b[36mhttp://127.0.0.1:${port}/referee\x1b[0m`);
    console.log(`  [PLAY]  جوال اللاعب    : \x1b[36mhttp://127.0.0.1:${port}/play\x1b[0m`);
    console.log(`  [HOME]  الصفحة الرئيسية: \x1b[36mhttp://127.0.0.1:${port}/\x1b[0m`);

    if (addrs.length) {
      console.log("\n  [WIFI]  للهاتف على نفس شبكة الواي-فاي:");
      for (const a of addrs) {
        console.log(`      \x1b[32mhttp://${a.address}:${port}\x1b[0m   (${a.name})`);
      }
    } else {
      console.log("\n  [!]  لم يُعثر على عنوان شبكة — الهاتف لن يستطيع الاتصال.");
    }

    if (ONLINE) {
      console.log(`  [ONLINE] وضع الأونلاين: غرف برموز${ADMIN_PASSWORD ? "" : " — الإدارة مقفلة (لا ADMIN_PASSWORD)"}`);
    }
    console.log(
      USE_TUNNEL
        ? "\n  [NET]  رابط الإنترنت: جارٍ التجهيز… (يظهر هنا وعلى التلفاز عند جاهزيته)"
        : PUBLIC_URL
          ? `\n  [NET]  رابط الإنترنت: ${PUBLIC_URL}`
          : "\n  [NET]  رابط الإنترنت: مُطفأ (--no-tunnel)"
    );
    console.log(
      `\n  [Q] بنك الأسئلة: ${Object.keys(BANK).length} حرف / ${totalQuestions} سؤال`
    );
    console.log(`  [GRID]  الخلايا: ${DEFAULT_BOARD.cells.length}\n`);
  });
}

startServer(PORT);

process.on("exit", code => {
  // لا تعتمد على مؤقت تجميع الحفظ: لا تعمل المؤقتات بعد بدء الخروج.
  if (code === 0 || code === UPDATE_EXIT) finishSession();
  if (serverStarted) clearPortFile();
});
for (const signal of ["SIGHUP", "SIGTERM"]) process.once(signal, () => process.exit(0));
// المشغّل أُغلق بالقوة: لا يبقى الخادم وحيداً في الخلفية
if (process.env.HOROOF_SUPERVISED === "1") process.on("disconnect", () => process.exit(0));
process.on("SIGINT", () => {
  console.log("\n  إيقاف الخادم…");
  finishSession();
  wss.close();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 500);
});

export { getRoom, hasQuestionsFor, findWinner };
