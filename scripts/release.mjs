/**
 * يبني إصداراً من اللعبة، وينشره على GitHub إن طُلب.
 *
 *   npm run release                                   # بناء وتجربة فقط (في dist/)
 *   npm run release -- --publish --notes "الجديد…"    # ثم النشر: يصل لكل من عنده اللعبة
 *
 * الناتج: ملف التثبيت Setup.exe وملف التحديث الذي يستعمله زر «حدّث اللعبة».
 * يُبنى المشغّل والمثبّت (desktop/*.cs) بمترجم ‎.NET Framework المدمج في ويندوز.
 * رقم الإصدار من package.json — ارفعه قبل كل نشر.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { spawn, execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { APP_ID, REPO, BUNDLE_NAME, MAX_DOWNLOAD, LEGACY_MAX_DOWNLOAD, isShippable, sha256, currentVersion } from "../server/updater.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DIST = path.join(ROOT, "dist");
const FOLDER = "Haroof-Maa-Hussein";
const CSC = path.join(process.env.WINDIR || "C:\\Windows", "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe");

const args = process.argv.slice(2);
const publish = args.includes("--publish");
const notes = args.includes("--notes") ? args[args.indexOf("--notes") + 1] || "" : "";

const fail = (message) => {
  console.error(`\n[X] ${message}`);
  process.exit(1);
};
const git = (...a) => execFileSync("git", a, { cwd: ROOT, encoding: "utf8" }).trim();

const version = currentVersion(ROOT);
const tag = `v${version}`;

if (publish) {
  if (!notes.trim()) fail('اكتب ما الجديد: --notes "..." (يظهر للناس مع زر التحديث)');
  if (git("status", "--porcelain", "--untracked-files=no")) fail("توجد تعديلات غير محفوظة — احفظها (commit) أولاً");
  if (git("branch", "--show-current") !== "main") fail("النشر من فرع main فقط");
  git("fetch", "--quiet", "origin", "main");
  if (git("rev-parse", "HEAD") !== git("rev-parse", "origin/main")) fail("ارفع main إلى GitHub أولاً (git push)");
  if (git("ls-remote", "--tags", "origin", tag)) fail(`الإصدار ${tag} منشور — ارفع الرقم في package.json`);
}

/* ---------------- 1) الملفات: المتتبَّعة في git وحدها ---------------- */
const tracked = git("ls-files", "-z").split("\0").filter(Boolean);
const files = tracked.filter((rel) => isShippable(rel) && fs.existsSync(path.join(ROOT, rel)));
const bundle = { app: APP_ID, version, files: {} };
const manifest = { version, files: {} };
/** نهايات أسطر ثابتة أياً كانت نسخة العمل، كي لا يبدو ملف أسئلة متغيّراً وهو لم يتغيّر. */
function shipped(rel) {
  const buf = fs.readFileSync(path.join(ROOT, rel));
  if (!/\.(js|mjs|json|html|css|svg|tsv|txt|md|ps1)$/i.test(rel)) return buf;
  const text = buf.toString("utf8").replace(/\r\n/g, "\n");
  return Buffer.from(rel.endsWith(".ps1") ? text.replace(/\n/g, "\r\n") : text, "utf8");
}
for (const rel of files) {
  const buf = shipped(rel);
  bundle.files[rel] = buf.toString("base64");
  manifest.files[rel] = sha256(buf);
}
fs.mkdirSync(DIST, { recursive: true });
const bundleFile = path.join(DIST, BUNDLE_NAME);
fs.writeFileSync(bundleFile, zlib.gzipSync(JSON.stringify(bundle), { level: 9 }));
const bundleSize = fs.statSync(bundleFile).size;
console.log(`${tag}: ${files.length} ملف — ملف التحديث ${(bundleSize / 1024).toFixed(0)} KB`);
const mb = (n) => `${(n / 1024 / 1024).toFixed(0)} MB`;
if (bundleSize > MAX_DOWNLOAD) fail(`ملف التحديث ${mb(bundleSize)} أكبر من حدّ التحديث ${mb(MAX_DOWNLOAD)} — لن يصل لأحد`);
if (bundleSize > LEGACY_MAX_DOWNLOAD) {
  const msg = `ملف التحديث ${mb(bundleSize)} أكبر من ${mb(LEGACY_MAX_DOWNLOAD)}: من عنده 1.4.0 أو أقدم لن يتحدّث بالزر`;
  if (publish && !args.includes("--allow-legacy-break")) fail(`${msg} (للنشر رغم ذلك: --allow-legacy-break)`);
  console.warn(`[!] ${msg}`);
}

/* ---------------- 2) حزمة التثبيت ---------------- */
const stageRoot = fs.mkdtempSync(path.join(os.tmpdir(), "horoof-release-"));
const stage = path.join(stageRoot, FOLDER);
const put = (rel, from = path.join(ROOT, rel)) => {
  const to = path.join(stage, rel);
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(from, to);
};
files.forEach((rel) => {
  fs.mkdirSync(path.dirname(path.join(stage, rel)), { recursive: true });
  fs.writeFileSync(path.join(stage, rel), Buffer.from(bundle.files[rel], "base64"));
});
fs.writeFileSync(path.join(stage, "release.json"), JSON.stringify(manifest, null, 1));
const node = path.join(ROOT, "runtime", "node.exe");
if (!fs.existsSync(node)) fail("runtime\\node.exe مفقود — ضع نسخة Node المحمولة هناك");
put("runtime/node.exe");
if (fs.existsSync(path.join(ROOT, "runtime", "cloudflared.exe"))) put("runtime/cloudflared.exe");

/* ---------------- 3) المشغّل والمثبّت ---------------- */
const desktop = (name) => path.join(ROOT, "desktop", name);
const info = path.join(stageRoot, "AssemblyInfo.cs");
fs.writeFileSync(
  info,
  `\uFEFFusing System.Reflection;
[assembly: AssemblyTitle("حروف مع حسين")]
[assembly: AssemblyProduct("حروف مع حسين")]
[assembly: AssemblyVersion("${version}.0")]
[assembly: AssemblyFileVersion("${version}.0")]
`,
);
function compile(out, sources, extra = []) {
  try {
    execFileSync(CSC, [
      "/nologo", "/target:winexe", "/optimize+", "/codepage:65001",
      `/win32icon:${desktop("horoof.ico")}`, `/win32manifest:${desktop("app.manifest")}`, `/out:${out}`,
      "/r:System.Windows.Forms.dll", "/r:System.Drawing.dll", ...extra, info, ...sources.map(desktop),
    ], { stdio: "pipe" });
  } catch (err) {
    fail(`تعذّر بناء ${path.basename(out)}:\n${err.stdout || err.message}`);
  }
}
compile(path.join(stage, "Horoof.exe"), ["Common.cs", "Launcher.cs"], ["/r:System.Management.dll"]);

const payload = path.join(stageRoot, "payload.zip");
execFileSync(
  "powershell.exe",
  ["-NoProfile", "-Command", "Add-Type -AssemblyName System.IO.Compression.FileSystem; [IO.Compression.ZipFile]::CreateFromDirectory($env:SRC, $env:OUT, [IO.Compression.CompressionLevel]::Optimal, $false)"],
  { env: { ...process.env, SRC: stage, OUT: payload } },
);
const setup = path.join(DIST, `Horoof-Maa-Hussein-Setup-${tag}.exe`);
// unlinkSync لا rmSync: الأخير يُسقط Node بلا رسالة إن كان الملف مفتوحاً ومساره عربي
try {
  if (fs.existsSync(setup)) fs.unlinkSync(setup);
} catch {
  fail(`ملف التثبيت مفتوح الآن — أغلقه ثم أعد البناء:
${setup}`);
}
compile(setup, ["Common.cs", "Setup.cs"], ["/r:System.IO.Compression.dll", "/r:System.Web.Extensions.dll", `/resource:${payload},payload.zip`]);

/* ---------------- تجربة: تثبيت صامت في مجلد مؤقت ثم تشغيل ---------------- */
const trial = path.join(stageRoot, "trial");
execFileSync(setup, ["--silent", "--dir", trial, "--no-shortcuts", "--no-firewall", "--no-register"], { stdio: "pipe" });
const port = 3197;
const child = spawn(path.join(trial, "runtime", "node.exe"), ["server/run.js", "--port", String(port), "--host", "127.0.0.1", "--no-tunnel", "--no-save"], { cwd: trial, stdio: "ignore" });
let healthy = false;
for (let i = 0; i < 40 && !healthy; i++) {
  await new Promise((r) => setTimeout(r, 500));
  try {
    const actual = Number(fs.readFileSync(path.join(trial, "data", "active-port.txt"), "utf8")) || port;
    const health = await (await fetch(`http://127.0.0.1:${actual}/api/health`)).json();
    const screen = await fetch(`http://127.0.0.1:${actual}/screen`);
    healthy = health.app === APP_ID && screen.ok;
  } catch {}
}
child.kill();
await new Promise((r) => setTimeout(r, 1500));
if (!healthy) fail(`النسخة المبنية لم تعمل — جرّبها في: ${trial}`);
console.log("تجربة التثبيت والتشغيل: نجحت");
fs.rmSync(stageRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
console.log(`ملف التثبيت ${(fs.statSync(setup).size / 1024 / 1024).toFixed(1)} MB: ${setup}`);

/* ---------------- 4) النشر ---------------- */
if (!publish) {
  console.log('\nلم يُنشر شيء. للنشر: npm run release -- --publish --notes "الجديد…"');
  process.exit(0);
}
execFileSync("gh", ["release", "create", tag, setup, bundleFile, "--repo", REPO, "--target", "main", "--title", tag, "--notes", notes], { cwd: ROOT, stdio: "inherit" });
console.log(`\nنُشر ${tag} — يظهر زر التحديث لمن عنده نسخة أقدم.`);
