/**
 * سجل رسمة «خربشة»: العمليات المكتملة، وما يرسمه الإصبع الآن. منطق خالص يستعمله الخادم والمشاهدون.
 *
 * رسائل الرسّام:
 *   { k: "begin", c, w, pts }   بدأ خط
 *   { k: "pts", pts }           نقاط جديدة في الخط الجاري
 *   { k: "preview", op }        شكل ما زال يُسحب
 *   { k: "end" }                رُفع الإصبع: الخط الجاري صار من الرسمة
 *   { k: "cancel" }             أُلغي الجاري (بدأ الزوم، أو نقرة بلا شكل)
 *   { k: "op", op }             عملية كاملة: شكل أو تعبئة أو مسح (أو خط عند إعادة المزامنة)
 *   { k: "undo" } / { k: "reset" }
 * ومن الخادم وحده: { k: "sync", ops, live } لمن اتصل الآن.
 */
import { DRAW_COUNT, DRAW_W, DRAW_H, DRAW_SCALE } from "./draw-canvas.js";

export const LIMITS = { ops: 800, batch: 4000, points: 120000, spans: 60000, fillChars: 4_000_000 };

export const createLog = () => ({ ops: [], live: null });

const isColor = (c, eraser) => (Number.isInteger(c) && c >= (eraser ? 0 : 1) && c <= DRAW_COUNT) || (typeof c === "string" && /^#[0-9a-f]{6}$/.test(c));
const isWidth = (w) => Number.isFinite(w) && w >= 0.5 && w <= 40;
const isCoord = (v) => Number.isFinite(v) && v >= -DRAW_W && v <= 2 * DRAW_W;
const isPoints = (p) => Array.isArray(p) && p.length >= 2 && p.length <= LIMITS.batch && p.length % 2 === 0 && p.every(isCoord);

/** الأسطر [y, x, طول, …] نصاً مضغوطاً (ثلاثة أعداد من بايتين لكل سطر، base64). */
export function packSpans(spans) {
  let bin = "";
  for (const v of spans) bin += String.fromCharCode(v & 255, v >> 8);
  return btoa(bin);
}

/** يعيد المصفوفة، أو null إن كان النص تالفاً أو خرج سطر عن الورقة. */
export function unpackSpans(text) {
  if (typeof text !== "string" || text.length > LIMITS.spans * 8 || text.length % 8) return null;
  let bin;
  try {
    bin = atob(text);
  } catch {
    return null;
  }
  if (bin.length % 6) return null;
  const out = new Array(bin.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = bin.charCodeAt(2 * i) | (bin.charCodeAt(2 * i + 1) << 8);
  for (let i = 0; i < out.length; i += 3) {
    if (out[i] >= DRAW_H * DRAW_SCALE || out[i + 2] < 1 || out[i + 1] + out[i + 2] > DRAW_W * DRAW_SCALE) return null;
  }
  return out;
}

/** نسخة نظيفة من العملية (بلا حقول زائدة)، أو null إن لم تصحّ. */
function cleanOp(op) {
  if (!op || typeof op !== "object") return null;
  if (op.k === "clear") return { k: "clear" };
  if (op.k === "fill") return isColor(op.c) && unpackSpans(op.s) ? { k: "fill", c: op.c, s: op.s } : null;
  if (!isWidth(op.w)) return null;
  if (op.k === "stroke") return isColor(op.c, true) && isPoints(op.pts) ? { k: "stroke", c: op.c, w: op.w, pts: [...op.pts] } : null;
  if (op.k !== "shape" || !isColor(op.c)) return null;
  if (!["line", "circle", "rect", "triangle"].includes(op.s)) return null;
  if (!Array.isArray(op.a) || op.a.length !== 4 || !op.a.every(isCoord)) return null;
  return { k: "shape", s: op.s, c: op.c, w: op.w, a: [...op.a] };
}

function size(log) {
  let points = 0;
  let chars = 0;
  for (const op of [...log.ops, log.live]) {
    if (op?.k === "stroke") points += op.pts.length / 2;
    else if (op?.k === "fill") chars += op.s.length;
  }
  return { points, chars };
}

function add(log, op) {
  const s = size({ ops: log.ops, live: op });
  if (log.ops.length >= LIMITS.ops || s.points > LIMITS.points || s.chars > LIMITS.fillChars) return false;
  log.ops.push(op);
  return true;
}

/** يطبّق رسالة رسّام على السجل. يعيد الرسالة النظيفة التي تُمرَّر للمشاهدين، أو null إن رُفضت. */
export function applyDraw(log, m) {
  switch (m?.k) {
    case "begin": {
      const op = cleanOp({ k: "stroke", c: m.c, w: m.w, pts: m.pts });
      if (!op) return null;
      if (log.live?.k === "stroke") add(log, log.live);
      log.live = op;
      return { k: "begin", c: op.c, w: op.w, pts: [...op.pts] };
    }
    case "pts": {
      const live = log.live;
      if (live?.k !== "stroke" || !isPoints(m.pts)) return null;
      if (size(log).points + m.pts.length / 2 > LIMITS.points) return null;
      live.pts.push(...m.pts);
      return { k: "pts", pts: [...m.pts] };
    }
    case "preview": {
      const op = cleanOp(m.op);
      if (op?.k !== "shape") return null;
      log.live = op;
      return { k: "preview", op };
    }
    case "end": {
      if (log.live?.k !== "stroke") return null;
      add(log, log.live);
      log.live = null;
      return { k: "end" };
    }
    case "cancel":
      if (!log.live) return null;
      log.live = null;
      return { k: "cancel" };
    case "op": {
      const op = cleanOp(m.op);
      if (!op || !add(log, op)) return null;
      log.live = null;
      return { k: "op", op };
    }
    case "undo":
      if (!log.ops.length) return null;
      log.ops.pop();
      log.live = null;
      return { k: "undo" };
    case "reset":
      log.ops = [];
      log.live = null;
      return { k: "reset" };
    default:
      return null;
  }
}
