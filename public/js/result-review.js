import { $, btn } from "./draw-view.js";
import { deadlinePill } from "./role-ready.js";

let key;
export function renderReview(review, transport, tv = false) {
  const root = document.getElementById("reviewPanel");
  const next = JSON.stringify(review);
  if (key === next) return;
  key = next;
  root.replaceChildren();
  root.hidden = !review || !review.active && !review.message && !review.choices?.length;
  if (root.hidden) return;
  const now = () => Date.now() + transport.serverOffset;
  const send = (t, data) => transport.sendRaw({ t, id: review.id, ...data });
  const modal = review.active || tv;
  root.className = modal ? "ds-modal is-open" : "ds-stack ds-stack--tight";
  const box = $("div", "ds-card ds-stack ds-stack--tight ds-center");
  root.append(box);
  if (review.active) {
    const head = $("div", "ds-cluster ds-cluster--center ds-cluster--tight");
    head.append($("h2", "ds-title ds-title--sm", "مراجعة القرار"), deadlinePill(review.until, now));
    const details = $("div", "ds-center");
    const copy = $("div", "ds-stack ds-stack--tight");
    box.append(head, details);
    if (review.src) {
      details.dataset.picture = "";
      const image = $("img", "ds-phone-picture");
      image.src = review.src;
      image.alt = "الصورة موضع المراجعة";
      details.append(image);
    }
    details.append(copy);
    if (review.question) copy.append($("p", "ds-text", review.question));
    if (review.answer) copy.append($("p", "ds-text", `المعتمد: ${review.answer}`));
    copy.append($("strong", "ds-label", `المراجعة: ${review.text}`), $("p", "ds-text", `عند الاتفاق: ${review.effect}`));
    if (review.canVote) {
      const vote = $("div", "ds-duo");
      vote.append(btn("أوافق على التصحيح", "ds-btn--success ds-btn--block", () => send("reviewVote", { agree: true })),
        btn("أُبقي النتيجة", "ds-btn--block", () => send("reviewVote", { agree: false })));
      box.append(vote);
    } else box.append($("p", "ds-hint", "تصويت سري على الجوال · يلزم اتفاق أغلبية كل فريق"));
    return;
  }
  if (review.message) box.append($("p", "ds-text", review.message));
  if (tv) {
    setTimeout(() => { if (next === key) root.hidden = true; }, 2000);
    return;
  }
  if (review.until) box.append(deadlinePill(review.until, now));
  for (const c of review.choices) box.append(btn(c.label, "ds-btn--sm ds-btn--block", () => send("reviewRequest", { index: c.index })));
}
