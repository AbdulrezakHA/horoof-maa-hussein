/**
 * رسّام صورة ألعاب الصور: التغبيش الذي يزول، والقطع التي تنكشف.
 * يرسم الصورة وحدها داخل لوحة مربّعة؛ الإطار والأزرار من نظام التصميم.
 */
import { photoElapsed } from "/shared/photos.js";

const cache = new Map();
function load(src, onload) {
  let img = cache.get(src);
  if (!img) {
    if (cache.size >= 8) cache.delete(cache.keys().next().value);
    img = new Image();
    img.decoding = "async";
    img.src = src;
    cache.set(src, img);
  }
  if (!img.complete) img.addEventListener("load", onload, { once: true });
  return img;
}

/** يحمّل الصورة مسبقاً (الصورة التالية عند الحكم مثلاً). */
export const preloadPhoto = (src) => src && load(src, () => {});

// تكرار حوافّ الصورة خارج المربّع: التغبيش يجد ما يأخذ منه دون تكبير الصورة أو تحريك زواياها
function extendEdges(img, w, pad) {
  const layer = document.createElement("canvas");
  layer.width = layer.height = w + pad * 2;
  const c = layer.getContext("2d");
  const nw = img.naturalWidth;
  const nh = img.naturalHeight;
  const sx = [[0, 1], [0, nw], [nw - 1, 1]];
  const sy = [[0, 1], [0, nh], [nh - 1, 1]];
  const d = [[0, pad], [pad, w], [pad + w, pad]];
  for (let y = 0; y < 3; y++) for (let x = 0; x < 3; x++) {
    c.drawImage(img, sx[x][0], sy[y][0], sx[x][1], sy[y][1], d[x][0], d[y][0], d[x][1], d[y][1]);
  }
  return layer;
}

// بعض متصفحات التلفاز لا تدعم مرشّح اللوحة. نصغّر على مراحل كي لا تختفي
// تفاصيل عشوائياً بسبب أخذ عيّنة واحدة، ونمزج أقرب مستويين عند العرض.
function blurLevels(img, size) {
  const levels = [img];
  for (let w = Math.ceil(size / 2); w >= 2; w = Math.floor(w / 2)) {
    const layer = document.createElement("canvas");
    layer.width = layer.height = w;
    layer.getContext("2d").drawImage(levels[levels.length - 1], 0, 0, w, w);
    levels.push(layer);
  }
  return levels;
}

/**
 * لوحة صورة تُحدَّث من حالة اللعبة: `paint(g, now)` في كل إطار، ولا تعيد الرسم إلا إن تغيّر شيء.
 * `full` = اعرض الصورة كاملة دائماً (لوحة الحكم).
 */
export function createPhotoCanvas({ size = 1080, full = false, label = "صورة التحدّي" } = {}) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  canvas.setAttribute("role", "img");
  canvas.setAttribute("aria-label", label);
  const c = canvas.getContext("2d");
  const pad = Math.ceil(size * 0.065 * 3);
  let src = "";
  let img = null;
  let padded = null;
  let levels = null;
  let last = "";
  let revision = 0;
  let g0 = null;
  let now0 = 0;

  const paint = (g, now) => {
    g0 = g;
    now0 = now;
    if (!g?.photo?.src) return;
    if (g.photo.src !== src) {
      c.clearRect(0, 0, size, size);
      src = g.photo.src;
      padded = null;
      levels = null;
      last = "";
      img = load(src, () => {
        last = "";
        paint(g0, now0);
      });
    }
    if (!img?.naturalWidth) return;
    const t = g.timing || g.config;
    const hidden = !full && (g.phase === "reveal" || g.phase === "answer");
    const elapsed = photoElapsed(g, now);
    const count = g.tiles.length;
    const grid = Math.round(Math.sqrt(count));
    const pieces = hidden && g.mode === "pieces" && count ? Math.min(count, 1 + Math.floor(elapsed / Math.max(1, t.piece * 1000))) : count;
    const blur = hidden && g.mode === "blur" ? Math.max(0, 1 - elapsed / Math.max(1, t.blur * 1000)) : 0;
    // قد تعود الصورة نفسها في مباراة جديدة مع قرعة قطع مختلفة.
    const mask = pieces < count ? `${grid}:${g.tiles.slice(0, pieces).join(",")}` : "";
    const key = `${src}:${mask}:${blur.toFixed(3)}`;
    if (key === last) return;
    last = "";
    c.clearRect(0, 0, size, size);
    c.save();
    if (count && pieces < count) {
      c.beginPath();
      for (const i of g.tiles.slice(0, pieces)) c.rect(((i % grid) * size) / grid, (Math.floor(i / grid) * size) / grid, size / grid, size / grid);
      c.clip();
    }
    const radius = size * 0.065 * blur;
    if (radius > 0.2 && typeof c.filter !== "string") {
      levels ||= blurLevels(img, size);
      const scale = Math.min(levels.length - 1, Math.log2(1 + radius * 2));
      const i = Math.floor(scale);
      c.drawImage(levels[i], 0, 0, size, size);
      if (scale > i) {
        c.globalAlpha = scale - i;
        c.drawImage(levels[i + 1], 0, 0, size, size);
      }
    } else if (radius > 0.2) {
      padded ||= extendEdges(img, size, pad);
      c.filter = `blur(${radius}px)`;
      c.drawImage(padded, -pad, -pad);
    } else {
      // الصورة مربّعة في البنك؛ وإن لم تكن نحتويها في الوسط
      const s = Math.min(size / img.naturalWidth, size / img.naturalHeight);
      const w = img.naturalWidth * s;
      const h = img.naturalHeight * s;
      c.drawImage(img, (size - w) / 2, (size - h) / 2, w, h);
    }
    c.restore();
    last = key;
    revision++;
  };

  return { canvas, paint, ready: () => !!last, revision: () => revision };
}
