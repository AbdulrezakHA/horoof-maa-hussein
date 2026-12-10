/**
 * تحديث اللعبة من إصدارات GitHub — بلا أي اعتمادات خارجية.
 *
 * الإصدار يحمل ملفاً واحداً (horoof-update.json.gz) فيه ملفات اللعبة كلها.
 * الخادم ينزّله ويتحقق من بصمته، ثم يخرج برمز UPDATE_EXIT فيطبّقه المشغّل (server/run.js)
 * والخادم متوقف، ويعود إلى النسخة السابقة إن لم تعمل الجديدة.
 *
 * ملفات المستخدم (الأسئلة والكلمات والأصوات) لا تُمسّ إن عدّلها.
 */
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import crypto from "node:crypto";

export const APP_ID = "horoof-maa-hussein";
export const REPO = "AbdulrezakHA/horoof-maa-hussein";
export const BUNDLE_NAME = "horoof-update.json.gz";
export const UPDATE_EXIT = 75;
/** حدّ حجم ملف التحديث المنزَّل. النسخ حتى 1.4.0 حدّها 60 MB (LEGACY_MAX_DOWNLOAD)، فتجاوزه يعني أنها لن تتحدّث. */
export const MAX_DOWNLOAD = 200 * 1024 * 1024;
export const LEGACY_MAX_DOWNLOAD = 60 * 1024 * 1024;
// الصور لا تنضغط وbase64 يزيدها الثلث؛ ويبقى تحت أقصى طول نص في Node (~512 MB)
const MAX_UNPACKED = 450 * 1024 * 1024;

// للاختبار فقط: خادم إصدارات محلي بدل GitHub
const testApi = () => process.env.HOROOF_UPDATE_API || "";

/* ---------------- ما الذي يشمله التحديث ---------------- */

const APP_DIRS = ["server", "shared", "public"];
const ROOT_FILES = ["package.json", "install.ps1", "README.md", "DESIGN.md", "دليل-الاستخدام.md"];
const DATA_FILES = ["data/board.json", "data/questions.json"];

/** هل المسار من ملفات اللعبة المسموح للتحديث بكتابتها؟ (ملفات .bat لا تُستبدل: واحد منها يعمل أثناء التحديث) */
export function isShippable(rel) {
  if (typeof rel !== "string" || !rel || /[\\:\0]/.test(rel)) return false;
  const parts = rel.split("/");
  if (parts.some((p) => p === "" || p === "." || p === "..")) return false;
  if (/\.(bat|cmd|exe)$/i.test(rel)) return false;
  if (parts.length === 1) return ROOT_FILES.includes(rel);
  if (parts[0] === "data") return DATA_FILES.includes(rel);
  return APP_DIRS.includes(parts[0]) || parts[0] === "presets";
}

/** ملفات قد يعدّلها صاحب الجهاز. */
const isUserContent = (rel) => rel.startsWith("presets/") || rel.startsWith("data/") || rel.startsWith("public/sounds/");

export const sha256 = (buf) => crypto.createHash("sha256").update(buf).digest("hex");

/* ---------------- المسارات ---------------- */

const workDir = (root) => path.join(root, "data", "update");
const stagedFile = (root) => path.join(workDir(root), "staged.json.gz");
const journalFile = (root) => path.join(workDir(root), "journal.json");
const backupDir = (root) => path.join(workDir(root), "backup");
const lastFile = (root) => path.join(workDir(root), "last.json");
const manifestFile = (root) => path.join(root, "release.json");
const abs = (root, rel) => path.join(root, ...rel.split("/"));

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

/** كتابة لا تترك ملفاً مبتوراً لو انقطعت الكهرباء. */
function writeFile(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, file);
}

/* ---------------- الإصدارات ---------------- */

export const currentVersion = (root) => readJson(path.join(root, "package.json"))?.version || "0.0.0";

export function isNewer(candidate, current) {
  const a = String(candidate).split(".").map(Number);
  const b = String(current).split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) > (b[i] || 0);
  }
  return false;
}

/** آخر إصدار منشور إن كان أحدث من المثبّت، وإلا null. */
export async function checkLatest(root) {
  const res = await fetch(testApi() || `https://api.github.com/repos/${REPO}/releases/latest`, {
    headers: { "User-Agent": "horoof-game", Accept: "application/vnd.github+json" },
    signal: AbortSignal.timeout(12000),
  });
  if (res.status === 404) return null; // لا إصدارات بعد
  if (!res.ok) throw new Error(`تعذّر السؤال عن التحديث (${res.status})`);
  const release = await res.json();
  const version = String(release.tag_name || "").replace(/^v/, "");
  if (!/^\d+\.\d+\.\d+$/.test(version) || !isNewer(version, currentVersion(root))) return null;
  const asset = (release.assets || []).find((a) => a.name === BUNDLE_NAME);
  const digest = /^sha256:([0-9a-f]{64})$/.exec(asset?.digest || "")?.[1];
  if (!digest) return null; // إصدار بلا ملف تحديث صالح
  const url = String(asset.browser_download_url || "");
  if (!testApi() && !url.startsWith(`https://github.com/${REPO}/releases/download/`)) return null;
  return { version, url, digest, notes: String(release.body || "").slice(0, 1500) };
}

function unpack(buf, version) {
  const bundle = JSON.parse(zlib.gunzipSync(buf, { maxOutputLength: MAX_UNPACKED }).toString("utf8"));
  if (bundle?.app !== APP_ID || !bundle.files || (version && bundle.version !== version)) throw new Error("ملف التحديث غير صالح");
  const files = new Map();
  for (const [rel, base64] of Object.entries(bundle.files)) {
    if (!isShippable(rel)) throw new Error(`ملف التحديث يحوي مساراً غير مسموح: ${rel}`);
    files.set(rel, Buffer.from(base64, "base64"));
  }
  if (!files.has("server/index.js") || !files.has("server/run.js") || !files.has("package.json")) throw new Error("ملف التحديث ناقص");
  return { version: bundle.version, files };
}

/** ينزّل الإصدار ويتحقق منه ويتركه جاهزاً للتطبيق. */
export async function download(root, info) {
  const res = await fetch(info.url, { headers: { "User-Agent": "horoof-game" }, signal: AbortSignal.timeout(15 * 60000) });
  if (!res.ok) throw new Error(`تعذّر تنزيل التحديث (${res.status})`);
  const chunks = [];
  let size = 0;
  for await (const chunk of res.body) {
    size += chunk.length;
    if (size > MAX_DOWNLOAD) throw new Error("ملف التحديث أكبر من المتوقع");
    chunks.push(chunk);
  }
  const buf = Buffer.concat(chunks);
  if (sha256(buf) !== info.digest) throw new Error("التنزيل ناقص أو تالف — حاول مرة أخرى");
  unpack(buf, info.version);
  writeFile(stagedFile(root), buf);
}

/* ---------------- التطبيق والرجوع ---------------- */

/** يقرر ما يُكتب وما يُحذف، دون لمس القرص. */
function plan(root, bundle) {
  const old = readJson(manifestFile(root))?.files || {};
  const writes = new Map();
  const deletes = [];
  const manifest = {};
  for (const [rel, buf] of bundle.files) {
    const next = sha256(buf);
    manifest[rel] = next;
    const file = abs(root, rel);
    const local = fs.existsSync(file) ? sha256(fs.readFileSync(file)) : null;
    if (local === next) continue;
    if (!isUserContent(rel)) {
      writes.set(rel, buf);
    } else if (local === null) {
      if (!old[rel]) writes.set(rel, buf); // جديد (أما ما حذفه صاحب الجهاز فلا يعود)
    } else if (local === old[rel]) {
      writes.set(rel, buf); // لم يعدّله أحد
    } else if (/^presets\/.*\.tsv$/.test(rel) && old[rel] !== next) {
      // عدّله صاحب الجهاز وتغيّر عندنا أيضاً: تبقى نسخته، وتُضاف الجديدة بجانبها
      const copy = rel.replace(/\.tsv$/, ` (نسخة ${bundle.version}).tsv`);
      if (!fs.existsSync(abs(root, copy))) writes.set(copy, buf);
    }
  }
  for (const rel of Object.keys(old)) {
    if (!bundle.files.has(rel) && isShippable(rel) && !isUserContent(rel) && fs.existsSync(abs(root, rel))) deletes.push(rel);
  }
  writes.set("release.json", Buffer.from(JSON.stringify({ version: bundle.version, files: manifest }, null, 1)));
  return { writes, deletes };
}

export const hasStaged = (root) => fs.existsSync(stagedFile(root));
export const isUnfinished = (root) => fs.existsSync(journalFile(root));

/** يطبّق التحديث المنزّل. يبقى سجلّ الرجوع حتى يُستدعى commit. */
export function apply(root) {
  const bundle = unpack(fs.readFileSync(stagedFile(root)));
  const { writes, deletes } = plan(root, bundle);
  fs.rmSync(backupDir(root), { recursive: true, force: true });
  const entries = [...writes.keys(), ...deletes].map((rel) => {
    const existed = fs.existsSync(abs(root, rel));
    if (existed) writeFile(abs(backupDir(root), rel), fs.readFileSync(abs(root, rel)));
    return { rel, existed };
  });
  writeFile(journalFile(root), JSON.stringify({ version: bundle.version, entries }));
  // release.json آخر ما يُكتب (أضيف أخيراً في plan)
  for (const rel of deletes) fs.rmSync(abs(root, rel), { force: true });
  for (const [rel, buf] of writes) writeFile(abs(root, rel), buf);
  return bundle.version;
}

function cleanup(root) {
  fs.rmSync(journalFile(root), { force: true });
  fs.rmSync(stagedFile(root), { force: true });
  fs.rmSync(backupDir(root), { recursive: true, force: true });
}

/** النسخة الجديدة عملت. */
export const commit = cleanup;

/** يعيد الملفات كما كانت قبل apply. */
export function rollback(root) {
  const journal = readJson(journalFile(root));
  for (const { rel, existed } of journal?.entries || []) {
    if (existed) writeFile(abs(root, rel), fs.readFileSync(abs(backupDir(root), rel)));
    else fs.rmSync(abs(root, rel), { force: true });
  }
  cleanup(root);
  return journal?.version || null;
}

export const saveResult = (root, ok, version) => writeFile(lastFile(root), JSON.stringify({ ok, version, at: Date.now() }));
export const lastResult = (root) => readJson(lastFile(root));
