/**
 * تنفيذ عمليات الرسم («خربشة») على <canvas> بمقاس داخلي ثابت.
 * العملية كائن صغير يصلح للإرسال:
 *   { k: "stroke", c, w, pts: [x, y, x, y, …] }      c = رقم اللون 1…11، أو "#rrggbb" مخصّص، أو 0 للممحاة
 *   { k: "shape", s: "line"|"circle"|"rect"|"triangle", c, w, a: [x1, y1, x2, y2] }
 *   { k: "fill", c, s }                              المساحة محسوبة سلفاً (بالبكسل الفعلي) فلا تختلف بين متصفح وآخر
 *   { k: "clear" }
 * اللوحة شفافة، والورقة (لونها ونقاطها) خلفية من ds.css؛ فالممحاة تزيل الحبر ولا تمسح النقاط.
 * الألوان المرقّمة تُقرأ من متغيّرات ds.css (--draw-1…11 و--draw-paper).
 */
import { packSpans, unpackSpans, LIMITS } from "./draw-log.js";

export const DRAW_W = 800;
export const DRAW_H = 600;
/** دقة الرسم الفعلية ضعف المقاس المنطقي، كي تبقى التفاصيل المرسومة مع التكبير واضحة. */
export const DRAW_SCALE = 2;
const PW = DRAW_W * DRAW_SCALE;
const PH = DRAW_H * DRAW_SCALE;
/** عدد الألوان المرقّمة (DRAW_COLORS في محرك الثيم). */
export const DRAW_COUNT = 11;
/** سماكات الفرشاة الأربع بمقاس اللوحة الداخلي. */
export const DRAW_SIZES = [4, 10, 18, 32];

export function createPainter(canvas) {
  canvas.width = PW;
  canvas.height = PH;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.setTransform(DRAW_SCALE, 0, 0, DRAW_SCALE, 0, 0);
  // نسخة جانبية لمعاينة الشكل أثناء السحب (أسرع من قراءة البكسلات)
  const spare = canvas.ownerDocument.createElement("canvas");
  spare.width = PW;
  spare.height = PH;
  const spareCtx = spare.getContext("2d");
  const css = getComputedStyle(canvas);
  const color = (c) => (typeof c === "string" ? c : css.getPropertyValue(c ? `--draw-${c}` : "--draw-paper").trim());

  function pen(op) {
    ctx.globalCompositeOperation = op.c === 0 ? "destination-out" : "source-over";
    ctx.strokeStyle = ctx.fillStyle = color(op.c);
    ctx.lineWidth = op.w;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
  }

  /** يرسم نقاط الخط من الفهرس from (رقم النقطة)؛ منحنيات عبر منتصفات القطع كي ينعم الخط. */
  function strokeFrom(op, from = 0) {
    const p = op.pts;
    const n = p.length / 2;
    pen(op);
    if (from === 0 && n > 0) {
      ctx.beginPath();
      ctx.arc(p[0], p[1], op.w / 2, 0, Math.PI * 2);
      ctx.fill();
    }
    // ثبّت حواف كل قطعة وحدها: الدفعات تختلف بين الإصبع والبث وإعادة رسم السجل.
    // دمج مسارات الدفعة في stroke واحدة يغيّر شفافية الوصلات بعد المزامنة.
    for (let i = Math.max(1, from); i < n; i++) {
      ctx.beginPath();
      const ax = p[2 * i - 2], ay = p[2 * i - 1], bx = p[2 * i], by = p[2 * i + 1];
      if (i === 1) {
        ctx.moveTo(ax, ay);
        ctx.lineTo((ax + bx) / 2, (ay + by) / 2);
      } else {
        const zx = p[2 * i - 4], zy = p[2 * i - 3];
        ctx.moveTo((zx + ax) / 2, (zy + ay) / 2);
        ctx.quadraticCurveTo(ax, ay, (ax + bx) / 2, (ay + by) / 2);
      }
      ctx.stroke();
    }
  }

  /** آخر نصف قطعة، بعد رفع الإصبع. */
  function strokeEnd(op) {
    const p = op.pts;
    if (p.length < 4) return;
    const [ax, ay, bx, by] = p.slice(-4);
    pen(op);
    ctx.beginPath();
    ctx.moveTo((ax + bx) / 2, (ay + by) / 2);
    ctx.lineTo(bx, by);
    ctx.stroke();
  }

  function shape(op) {
    const [x1, y1, x2, y2] = op.a;
    pen(op);
    ctx.beginPath();
    if (op.s === "line") {
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
    } else if (op.s === "rect") {
      ctx.rect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1));
    } else if (op.s === "circle") {
      ctx.ellipse((x1 + x2) / 2, (y1 + y2) / 2, Math.abs(x2 - x1) / 2, Math.abs(y2 - y1) / 2, 0, 0, Math.PI * 2);
    } else {
      // مثلث: رأسه في جهة بداية السحب وقاعدته في جهة نهايته
      ctx.moveTo((x1 + x2) / 2, y1);
      ctx.lineTo(x2, y2);
      ctx.lineTo(x1, y2);
      ctx.closePath();
    }
    ctx.stroke();
  }

  function fill(op) {
    ctx.globalCompositeOperation = "source-over";
    ctx.fillStyle = color(op.c);
    const s = unpackSpans(op.s) || [];
    // الأسطر محسوبة بالبكسل الفعلي
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    // بكسل زائد من كل جهة يغطّي حافة الخط الناعمة
    for (let i = 0; i < s.length; i += 3) ctx.fillRect(s[i + 1] - 1, s[i] - 1, s[i + 2] + 2, 3);
    ctx.restore();
  }

  function blank() {
    ctx.clearRect(0, 0, DRAW_W, DRAW_H);
  }

  function apply(op) {
    if (op.k === "stroke") {
      strokeFrom(op);
      strokeEnd(op);
    } else if (op.k === "shape") shape(op);
    else if (op.k === "fill") fill(op);
    else if (op.k === "clear") blank();
  }

  /** يحسب المساحة المتصلة بنقطة اللمس كأسطر أفقية مضغوطة، أو null إن تجاوزت الحدّ. */
  function floodSpans(x, y, tolerance = 48) {
    x = Math.max(0, Math.min(PW - 1, Math.round(x * DRAW_SCALE)));
    y = Math.max(0, Math.min(PH - 1, Math.round(y * DRAW_SCALE)));
    const d = ctx.getImageData(0, 0, PW, PH).data;
    const at = (y * PW + x) * 4;
    // يُقارن اللون كما يُرى: الحبر فوق لون الورقة
    const paper = parseInt(color(0).slice(1), 16);
    const pr = paper >> 16, pg = (paper >> 8) & 255, pb = paper & 255;
    const mix = (k, c, base) => base + ((d[k + c] - base) * d[k + 3]) / 255;
    const r = mix(at, 0, pr), g = mix(at, 1, pg), b = mix(at, 2, pb);
    const seen = new Uint8Array(PW * PH);
    const same = (px, py) => {
      const i = py * PW + px;
      if (seen[i]) return false;
      const k = i * 4;
      return Math.abs(mix(k, 0, pr) - r) + Math.abs(mix(k, 1, pg) - g) + Math.abs(mix(k, 2, pb) - b) <= tolerance;
    };
    const spans = [];
    const stack = [x, y];
    while (stack.length) {
      const py = stack.pop();
      const px = stack.pop();
      if (!same(px, py)) continue;
      let l = px, rt = px;
      while (l > 0 && same(l - 1, py)) l--;
      while (rt < PW - 1 && same(rt + 1, py)) rt++;
      seen.fill(1, py * PW + l, py * PW + rt + 1);
      spans.push(py, l, rt - l + 1);
      for (const ny of [py - 1, py + 1]) {
        if (ny < 0 || ny >= PH) continue;
        let inRun = false;
        for (let i = l; i <= rt; i++) {
          const ok = same(i, ny);
          if (ok && !inRun) stack.push(i, ny);
          inRun = ok;
        }
      }
    }
    return spans.length > LIMITS.spans * 3 ? null : packSpans(spans);
  }

  blank();
  return {
    apply,
    strokeFrom,
    strokeEnd,
    floodSpans,
    redraw(ops) {
      blank();
      ops.forEach(apply);
    },
    /** يحفظ الورقة كما هي، ويعيدها restore(). */
    snapshot() {
      spareCtx.clearRect(0, 0, PW, PH);
      spareCtx.drawImage(canvas, 0, 0);
    },
    restore() {
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalCompositeOperation = "source-over";
      ctx.clearRect(0, 0, PW, PH);
      ctx.drawImage(spare, 0, 0);
      ctx.restore();
    },
  };
}
