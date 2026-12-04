/**
 * مشغّل اللعبة المحلية (يستدعيه ابدأ-اللعبة.bat):
 *   node server/run.js [خيارات الخادم]
 *
 * يشغّل الخادم، فإذا طلب تحديثاً (رمز الخروج UPDATE_EXIT) طبّقه والخادم متوقف، ثم أعاد تشغيله.
 * إن لم تعمل النسخة الجديدة خلال دقيقة يعيد السابقة. أبقِ هذا الملف صغيراً.
 */
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { UPDATE_EXIT, apply, commit, rollback, isUnfinished, saveResult } from "./updater.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SERVER = path.join(ROOT, "server", "index.js");
const READY_TIMEOUT = Number(process.env.HOROOF_READY_TIMEOUT || 60000);

let args = process.argv.slice(2);
let port = null;

function launch() {
  const child = spawn(process.execPath, [SERVER, ...args], {
    cwd: ROOT,
    stdio: ["inherit", "inherit", "inherit", "ipc"],
    env: { ...process.env, HOROOF_SUPERVISED: "1" },
  });
  const done = new Promise((resolve) => {
    child.on("exit", (code) => resolve(code ?? 1));
    child.on("error", () => resolve(1));
  });
  const ready = new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), READY_TIMEOUT);
    child.on("message", (m) => {
      if (!m?.ready) return;
      port = m.ready;
      clearTimeout(timer);
      resolve(true);
    });
    done.then(() => {
      clearTimeout(timer);
      resolve(false);
    });
  });
  return { child, done, ready };
}

/** بعد التحديث: نفس المنفذ (كي تعود الأجهزة وحدها)، ولا نفتح شاشة ثانية. */
function argsForRestart() {
  const out = args.filter((a, i) => a !== "--open-screen" && a !== "--port" && args[i - 1] !== "--port");
  return port ? [...out, "--port", String(port)] : out;
}

// Ctrl+C يصل للخادم أيضاً: ننتظر خروجه
process.on("SIGINT", () => {});

function undo(reason) {
  console.log(`\n  [!]  ${reason} — نعود إلى النسخة السابقة.\n`);
  const version = rollback(ROOT);
  if (version) saveResult(ROOT, false, version);
}

if (isUnfinished(ROOT)) undo("تحديث سابق لم يكتمل");

let server = launch();
for (;;) {
  const code = await server.done;
  if (code !== UPDATE_EXIT) process.exit(code);
  args = argsForRestart();
  let version;
  try {
    console.log("\n  [UPDATE]  جارٍ تثبيت التحديث…");
    version = apply(ROOT);
  } catch (err) {
    undo(`تعذّر تثبيت التحديث: ${err.message}`);
    server = launch();
    continue;
  }
  server = launch();
  if (await server.ready) {
    commit(ROOT);
    saveResult(ROOT, true, version);
    console.log(`\n  [UPDATE]  اكتمل التحديث إلى ${version}\n`);
  } else {
    server.child.kill();
    await server.done;
    undo("النسخة الجديدة لم تعمل");
    server = launch();
  }
}
