import { hydrateIcons, toast } from "/js/ds.js";
import { setupRefereeQR } from "/js/qr.js";
import { mountUpdate } from "/js/update.js";
import { copyButton, openOnClick } from "/js/links.js";

/* =========================================================================
   الصفحة الرئيسية — شكلان:
     محلياً: روابط الشاشة والحكم واللاعب (غرفة واحدة على هذا الكمبيوتر)
     أونلاين: إنشاء غرفة جديدة، أو الانضمام إلى غرفة برمزها
   ========================================================================= */

const $ = (id) => document.getElementById(id);
const hostKeyName = (room) => `hive-host-${room}`;

hydrateIcons();

async function isOnline() {
  try {
    return Boolean((await (await fetch("/api/network", { cache: "no-store" })).json()).online);
  } catch {
    return false;
  }
}

async function showLocal() {
  // على كمبيوتر التشغيل روابط الدخول موجودة في شاشة الرموز، فتبقى هذه للأسئلة والإعدادات
  if (["127.0.0.1", "localhost"].includes(location.hostname)) {
    $("homeHead").hidden = true;
    $("pageLinks").hidden = true;
    $("hostHome").hidden = false;
    mountUpdate($("updateSlot"));
    return;
  }
  $("localHome").hidden = false;
  const url = await setupRefereeQR($("qrCanvas"), "main");
  $("lanUrl").textContent = url;
  const frame = $("qrCanvas").parentElement;
  frame.before(copyButton(() => url));
  openOnClick(frame, url);
  $("qrFallback").hidden = false;
}

const note = (text) => {
  $("roomNote").textContent = text;
  $("roomNote").hidden = !text;
};

/** يعرض خيارات الدخول إلى غرفة (منشئها يملك مفتاحها على هذا الجهاز). */
function showRoom(room) {
  let host = false;
  try {
    host = Boolean(localStorage.getItem(hostKeyName(room)));
  } catch {}
  const q = `?room=${encodeURIComponent(room)}`;
  $("roomPick").hidden = true;
  $("roomPanel").hidden = false;
  $("roomCode").textContent = room;
  $("goPlay").href = `/play${q}`;
  $("goScreen").href = `/screen${q}`;
  $("goReferee").href = `/referee${q}`;
  $("refereeHint").textContent = host
    ? "أنت منشئ الغرفة: تدخل إدارة السهرة من هذا الجهاز بلا رمز."
    : "يلزم رمز التحقق الظاهر على شاشة منشئ الغرفة.";
  $("screenHint").textContent = host
    ? "تعرض رمز الغرفة ورمز التحقق لمنظّم السهرة."
    : "للمشاهدة: اللوحة والسؤال على حاسوب أو جهاز لوحي.";
  history.replaceState(null, "", `/${q}`);
}

async function createRoom() {
  note("");
  $("createBtn").disabled = true;
  try {
    const data = await (await fetch("/api/rooms", { method: "POST" })).json();
    if (!data.ok) throw new Error(data.error);
    try {
      localStorage.setItem(hostKeyName(data.room), data.hostKey);
    } catch {}
    showRoom(data.room);
  } catch (err) {
    note(err.message || "تعذّر إنشاء الغرفة");
  } finally {
    $("createBtn").disabled = false;
  }
}

async function joinRoom(code) {
  const room = String(code || "").replace(/\D/g, "");
  if (room.length !== 5) return note("رمز الغرفة خمسة أرقام.");
  note("");
  try {
    const data = await (await fetch(`/api/rooms/${room}`, { cache: "no-store" })).json();
    if (!data.ok) throw new Error(data.error);
    showRoom(room);
  } catch (err) {
    note(err.message || "تعذّر الوصول إلى الخادم");
  }
}

function showOnline() {
  $("onlineHome").hidden = false;
  $("createBtn").addEventListener("click", createRoom);
  $("joinForm").addEventListener("submit", (event) => {
    event.preventDefault();
    joinRoom($("joinCode").value);
  });
  $("inviteBtn").addEventListener("click", async () => {
    const url = `${location.origin}/?room=${$("roomCode").textContent}`;
    try {
      await navigator.clipboard.writeText(url);
      toast("نُسخ رابط الدعوة");
    } catch {
      toast(url);
    }
  });
  $("otherRoomBtn").addEventListener("click", () => {
    $("roomPanel").hidden = true;
    $("roomPick").hidden = false;
    history.replaceState(null, "", "/");
  });

  const params = new URLSearchParams(location.search);
  if (params.has("missing")) {
    history.replaceState(null, "", "/");
    note("هذه الغرفة غير موجودة أو انتهت — أنشئ غرفة جديدة أو أدخل رمزاً آخر.");
  } else if (params.get("room")) joinRoom(params.get("room"));
}

if (await isOnline()) showOnline();
else showLocal();
