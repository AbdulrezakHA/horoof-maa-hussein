/**
 * اختبار التحديث كاملاً على نسخة مؤقتة من اللعبة وخادم إصدارات محلي — لا يلمس مشروعك ولا GitHub.
 *   npm run test:update
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import zlib from "node:zlib";
import { spawn } from "node:child_process";
import { releaseFiles } from "./release-files.mjs";
import { photoCatalog } from "./release-photos.mjs";
import { fileURLToPath } from "node:url";
import { APP_ID, BUNDLE_NAME, isShippable, isNewer, sha256, apply } from "../server/updater.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = Number(process.argv[2] || 3201);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (name, ok, extra = "") => {
  if (!ok) failures++;
  console.log(`  ${ok ? "✓" : "✗"} ${name}${extra ? ` — ${extra}` : ""}`);
};

const distribution = releaseFiles(ROOT);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "horoof-update-test-"));
const at = (rel) => path.join(dir, rel);
const put = (rel, data) => {
  fs.mkdirSync(path.dirname(at(rel)), { recursive: true });
  fs.writeFileSync(at(rel), data);
};
const get = (rel) => (fs.existsSync(at(rel)) ? fs.readFileSync(at(rel), "utf8") : null);

/* ---------------- «النسخة المثبّتة» ---------------- */
const base = new Map(distribution.files.map(rel => [rel, distribution.read(rel)]));
check("وحدات المضيف ومحرّرات الإجابات في حزمة التشغيل", ["server/hosting.js", "shared/answers.js", "public/js/phone-host.js", "public/js/answer-suggestions.js", "public/js/answer-test.js"].every(file => base.has(file)));
check("استبعاد الصور الشخصية من الملفات والكتالوج", !distribution.files.some(file => /\/personal-/i.test(file)) && !JSON.parse(base.get(photoCatalog)).some(row => row.variants.some(v => /^personal-/i.test(v.file))));
const version = (v) => Buffer.from(JSON.stringify({ ...JSON.parse(base.get("package.json")), version: v }, null, 2));
base.set("package.json", version("1.0.0"));
base.set("public/old-file.txt", Buffer.from("old"));
for (const name of ["edited", "untouched", "deleted"]) base.set(`presets/t-${name}.tsv`, Buffer.from(`${name} v1\n`));
for (const [rel, buf] of base) put(rel, buf);
put("release.json", JSON.stringify({ version: "1.0.0", files: Object.fromEntries([...base].map(([r, b]) => [r, sha256(b)])) }));

// تعديلات صاحب الجهاز
put("presets/t-edited.tsv", "my edit\n");
put("presets/t-mine.tsv", "mine\n");
fs.rmSync(at("presets/t-deleted.tsv"));

/* ---------------- «الإصدارات» ---------------- */
function release(v, change = () => {}) {
  const files = new Map(base);
  files.set("package.json", version(v));
  files.delete("public/old-file.txt");
  files.set("public/new-file.txt", Buffer.from("new"));
  for (const name of ["edited", "untouched", "deleted"]) files.set(`presets/t-${name}.tsv`, Buffer.from(`${name} v2\n`));
  files.set("presets/t-added.tsv", Buffer.from("added\n"));
  change(files);
  const data = zlib.gzipSync(JSON.stringify({ app: APP_ID, version: v, files: Object.fromEntries([...files].map(([r, b]) => [r, b.toString("base64")])) }));
  return { version: v, data, digest: sha256(data) };
}

let published = null;
const releases = http.createServer((req, res) => {
  if (req.url === "/bundle") return res.end(published.data);
  const url = `http://127.0.0.1:${releases.address().port}/bundle`;
  res.end(JSON.stringify({ tag_name: `v${published.version}`, body: "اختبار", assets: [{ name: BUNDLE_NAME, browser_download_url: url, digest: `sha256:${published.digest}` }] }));
});
await new Promise((r) => releases.listen(0, "127.0.0.1", r));
const env = { ...process.env, HOROOF_UPDATE_API: `http://127.0.0.1:${releases.address().port}/latest`, HOROOF_READY_TIMEOUT: "20000" };

/* ---------------- أدوات ---------------- */
let output = "";
let game;
function start() {
  game = spawn(process.execPath, [at("server/run.js"), "--port", String(PORT), "--no-tunnel", "--no-save"], { cwd: dir, env });
  game.stdout.on("data", (d) => (output += d));
  game.stderr.on("data", (d) => (output += d));
}
async function stop() {
  game.kill();
  await sleep(1500);
}
function call(pathname, { method = "GET", headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port: PORT, path: pathname, method, headers, timeout: 20000 }, (res) => {
      let text = "";
      res.on("data", (c) => (text += c));
      res.on("end", () => resolve({ status: res.statusCode, body: JSON.parse(text || "null") }));
    });
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", reject);
    req.end();
  });
}
async function until(test, tries = 80) {
  for (let i = 0; i < tries; i++) {
    try {
      const { body } = await call("/api/update");
      if (test(body)) return body;
    } catch {}
    await sleep(500);
  }
  return null;
}
const applyNow = () => call("/api/update/apply", { method: "POST", headers: { "X-Horoof-Update": "1" } });

try {
  console.log("\n— التحديث من داخل اللعبة —");
  check("مقارنة الإصدارات", isNewer("1.10.0", "1.9.9") && !isNewer("1.1.0", "1.1.0") && !isNewer("1.0.9", "1.1.0"));
  check("المسارات الممنوعة", ["../x", "presets/../../x", "runtime/node.exe", "ابدأ-اللعبة.bat", "data/state.json", "C:/x", "server\\x"].every((p) => !isShippable(p)));

  published = release("1.1.0");
  start();
  const offer = await until((b) => b?.latest);
  check("يظهر الإصدار الأحدث", offer?.current === "1.0.0" && offer.latest.version === "1.1.0");

  const remote = await call("/api/update", { headers: { "X-Forwarded-For": "8.8.8.8" } });
  const lan = await call("/api/update", { headers: { Host: "192.168.1.5:3000" } });
  check("لا يظهر عبر رابط الإنترنت ولا من جهاز في الشبكة", remote.body.supported === false && lan.body.supported === false);
  const forged = await call("/api/update/apply", { method: "POST" });
  check("طلب التحديث بلا الترويسة مرفوض", forged.status === 404);

  const good = published.digest;
  published.digest = "0".repeat(64);
  const damaged = await applyNow();
  check("ملف لا يطابق بصمته لا يُثبَّت", damaged.status === 502 && get("public/new-file.txt") === null, damaged.body?.error);
  published.digest = good;

  await applyNow();
  const done = await until((b) => b?.current === "1.1.0" && b.last?.version === "1.1.0");
  check("التحديث يُثبَّت وتعود اللعبة على المنفذ نفسه", done?.last.ok === true);
  check("ملفات اللعبة: الجديد يُضاف والقديم يُحذف", get("public/new-file.txt") === "new" && get("public/old-file.txt") === null);
  check("أسئلة عدّلها صاحب الجهاز تبقى، والجديدة بجانبها", get("presets/t-edited.tsv") === "my edit\n" && get("presets/t-edited (نسخة 1.1.0).tsv") === "edited v2\n");
  check("ما لم يُعدَّل يتحدّث، وما أُضيف يصل", get("presets/t-untouched.tsv") === "untouched v2\n" && get("presets/t-added.tsv") === "added\n");
  check("ما حذفه لا يعود، وما أنشأه لا يُمسّ", get("presets/t-deleted.tsv") === null && get("presets/t-mine.tsv") === "mine\n");

  published = release("1.2.0", (files) => {
    files.set("server/index.js", Buffer.from("this is ( broken"));
    files.set("public/broken-extra.txt", Buffer.from("x"));
  });
  const serverBefore = get("server/index.js");
  // السؤال عن الإصدار محفوظ ١٠ دقائق؛ طلب التحديث يسأل من جديد
  await applyNow();
  const back = await until((b) => b?.last?.version === "1.2.0");
  check("نسخة معطوبة: تعود السابقة", back?.last.ok === false && back.current === "1.1.0");
  check("كل ملفاتها كما كانت", get("server/index.js") === serverBefore && get("public/broken-extra.txt") === null);
  await stop();

  // انقطاع أثناء التثبيت: طُبّق ولم يُعتمد
  published = release("1.3.0");
  put("data/update/staged.json.gz", published.data);
  apply(dir);
  const mid = JSON.parse(get("package.json")).version;
  start();
  const recovered = await until((b) => b?.current);
  check("تثبيت لم يكتمل يُلغى عند التشغيل التالي", mid === "1.3.0" && recovered?.current === "1.1.0");
} finally {
  await stop();
  releases.close();
  if (failures) console.log(output.slice(-3000));
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
}
console.log(failures ? `\n${failures} فشل` : "\nكل اختبارات التحديث نجحت");
process.exit(failures ? 1 : 0);
