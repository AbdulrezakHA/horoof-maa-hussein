import { hydrateIcons } from "/js/ds.js";

/* =========================================================================
   زر «يتوفر تحديث» — يظهر على جهاز التشغيل وحده (الخادم يقرر ذلك)،
   ولا يظهر شيء إن لم يوجد إنترنت أو لم يوجد إصدار أحدث.
   ========================================================================= */

const RECHECK = 30 * 60 * 1000;

async function status() {
  const res = await fetch("/api/update", { cache: "no-store" });
  return res.json();
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export async function mountUpdate(slot) {
  let busy = false;

  const button = (id, cls, iconName, text) =>
    `<button class="ds-btn ${cls}" id="${id}" type="button"><span data-i="${iconName}"></span>${text}</button>`;

  // نافذة واحدة فوق الصفحة، كي لا تزيح البطاقة محتوى شاشة التلفاز
  const modal = document.createElement("div");
  modal.className = "ds-modal ds-update";
  modal.setAttribute("role", "dialog");
  modal.setAttribute("aria-modal", "true");
  document.body.append(modal);
  const close = () => modal.classList.remove("is-open");

  function dialog(title, body, actions = []) {
    modal.innerHTML = `<div class="ds-card ds-stack ds-center">
      <div class="ds-card-title"><span data-i="gift"></span> <span data-title></span></div>
      <p class="ds-text ds-text--soft ds-update-body" data-body></p>
      <div class="ds-cluster ds-cluster--center">${actions.map((x) => button(x.id, x.cls, x.icon, x.text)).join("")}</div>
    </div>`;
    // نصوص من خارج اللعبة (ملاحظات الإصدار) تُكتب نصاً لا HTML
    modal.querySelector("[data-title]").textContent = title;
    modal.querySelector("[data-body]").textContent = body;
    hydrateIcons(modal);
    for (const x of actions) modal.querySelector(`#${x.id}`).addEventListener("click", x.run);
    modal.classList.add("is-open");
  }

  function confirmFirst(info) {
    const target = info.latest.version;
    const failed = info.last && !info.last.ok && info.last.version === target;
    const news = failed ? "تعذّر تثبيته في المحاولة السابقة وبقيت نسختك كما هي." : info.latest.notes || "";
    dialog(
      `تحديث اللعبة إلى ${target}؟`,
      `${news} تتوقف اللعبة لحظات، ويتغير رمز الحكم ورابط الإنترنت، فالأفضل التحديث قبل بدء السهرة. أسئلتك المعدّلة تبقى كما هي.`.trim(),
      [
        { id: "updateYes", cls: "ds-btn--success", icon: "check", text: "نعم، حدّث", run: () => install(info) },
        { id: "updateNo", cls: "", icon: "close", text: "لاحقاً", run: close },
      ],
    );
  }

  function offer(info) {
    slot.innerHTML = button("updateGo", "ds-btn--primary ds-btn--sm", "gift", "");
    const open = slot.querySelector("#updateGo");
    open.append(`يتوفر تحديث ${info.latest.version}`);
    hydrateIcons(slot);
    open.addEventListener("click", () => confirmFirst(info));
    slot.hidden = false;
  }

  async function install(info) {
    busy = true;
    const target = info.latest.version;
    dialog("جارٍ تنزيل التحديث…", "لا تغلق نافذة الخادم السوداء.");
    try {
      const res = await fetch("/api/update/apply", { method: "POST", headers: { "X-Horoof-Update": "1" } });
      const data = await res.json();
      if (!data.ok) throw new Error(data.error);
    } catch (err) {
      busy = false;
      dialog("لم يكتمل التحديث", err.message || "تعذّر التنزيل", [
        { id: "updateRetry", cls: "ds-btn--primary", icon: "undo", text: "حاول مجدداً", run: () => install(info) },
        { id: "updateClose", cls: "", icon: "close", text: "إغلاق", run: close },
      ]);
      return;
    }
    dialog("جارٍ التثبيت وإعادة التشغيل…", "تعود الصفحة وحدها خلال لحظات.");
    for (let i = 0; i < 120; i++) {
      await wait(1500);
      try {
        const now = await status();
        if (now.current === target || (now.last && !now.last.ok && now.last.version === target)) return location.reload();
      } catch {
        /* الخادم يعيد التشغيل */
      }
    }
    dialog("طال الانتظار", "أغلق نافذة الخادم السوداء ثم شغّل اللعبة من جديد.");
  }

  async function refresh() {
    if (busy) return;
    try {
      const info = await status();
      if (info.supported && info.latest) offer(info);
      else slot.hidden = true;
    } catch {
      slot.hidden = true;
    }
  }

  await refresh();
  setInterval(refresh, RECHECK);
}
