/* نسخ روابط الدخول وفتحها — تُستعمل حيثما ظهر رمز QR. */
import { icon, toast } from "/js/ds.js";

/** نسخ نص؛ على عنوان الشبكة (http) لا توجد واجهة الحافظة، فنستعمل الطريقة القديمة. */
export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {}
  const box = document.createElement("textarea");
  box.value = text;
  box.readOnly = true;
  box.className = "ds-offscreen";
  document.body.appendChild(box);
  box.select();
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {}
  box.remove();
  return ok;
}

async function copyAndTell(url) {
  if (await copyText(url)) toast("نُسخ الرابط", "check");
  else toast(url, "warning", 8000);
}

/** زر «نسخ الرابط»؛ getUrl تُسأل عند الضغط لأن رابط الإنترنت قد يتغيّر. */
export function copyButton(getUrl) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "ds-btn ds-btn--sm";
  b.append(icon("copy"), document.createTextNode("نسخ الرابط"));
  b.addEventListener("click", () => copyAndTell(getUrl()));
  return b;
}

/** يفتح رابطاً في نافذة مستقلة يمكن سحبها إلى شاشة ثانية. */
export function openWindow(url, name = "_blank") {
  const w = window.open(url, name, "popup,width=520,height=900");
  if (!w) location.assign(url);
}

/** يجعل عنصراً (إطار رمز QR) قابلاً للنقر والتشغيل من لوحة المفاتيح؛ url فارغ يعطّله. */
export function openOnClick(el, url, open = openWindow) {
  el.classList.toggle("is-link", !!url);
  el.onclick = url ? () => open(url) : null;
  el.onkeydown = url ? (e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), open(url)) : null;
  if (url) {
    el.tabIndex = 0;
    el.setAttribute("role", "link");
    el.setAttribute("aria-label", "فتح الرابط");
  } else {
    el.removeAttribute("tabindex");
    el.removeAttribute("role");
  }
}
