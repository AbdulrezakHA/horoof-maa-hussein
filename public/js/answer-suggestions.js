import { $, btn } from "./draw-view.js";

const root = document.getElementById("suggestions");
async function load(decision) {
  try {
    const res = await fetch("/api/suggestions", decision ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(decision) } : { cache: "no-store" });
    const data = await res.json();
    if (!data.ok) throw new Error(data.error);
    if (decision?.accept) document.dispatchEvent(new Event("answerApproved"));
    const items = data.items.filter(x => x.bank === root.dataset.bank);
    root.hidden = !items.length;
    root.replaceChildren($("summary", "ds-label", `اقتراحات قُبلت أثناء اللعب (${items.length})`));
    for (const item of items) {
      const decide = accept => {
        if (accept && !document.dispatchEvent(new Event("beforeApproval", { cancelable: true }))) return alert("احفظ تعديلاتك المفتوحة قبل اعتماد البديل.");
        if (accept && !confirm(`إضافة «${item.text}» إلى بدائل «${item.answer}»؟`)) return;
        load({ id: item.id, accept });
      };
      const row = $("div", "ds-stack ds-stack--tight");
      if (item.question) row.append($("p", "ds-text", item.question));
      row.append($("strong", "ds-label", `${item.answer} · البديل: ${item.text} · عدد مرات القبول: ${item.count}`));
      const controls = $("div", "ds-cluster");
      controls.append(btn("اعتماد البديل", "ds-btn--success", () => decide(true)), btn("رفض الاقتراح", "", () => decide(false)));
      row.append(controls);
      root.append(row);
    }
  } catch (err) { if (decision) alert(err.message); }
}
load();
