/**
 * قناة الرسم المباشر، خارج حالة اللعبة: رسّام واحد يكتب، والباقون يشاهدون.
 * الخادم يحفظ سجل الرسمة ويرسله كاملاً لمن يتصل متأخراً أو يعيد التحميل.
 */
import { createLog, applyDraw } from "../shared/draw-log.js";

// حدّ المعدّل: رصيد يتجدّد (رسائل وبايتات)، ويتّسع لإعادة مزامنة رسمة كاملة دفعة واحدة
const RATE = { msgs: 1500, msgsPerSec: 120, bytes: 8_000_000, bytesPerSec: 800_000 };

export function createDrawChannel() {
  const log = createLog();
  const clients = new Set();
  let drawer = null;
  const send = (conn, m) => {
    if (conn.open) conn.send(JSON.stringify({ t: "draw", m }));
  };
  const relay = (m, except) => {
    for (const c of clients) if (c !== except) send(c, m);
  };

  /** يجعل المتصل هو الرسّام (من انضم من قبل أو ينضمّ الآن). */
  const claim = (conn) => {
    clients.add(conn);
    drawer = conn;
    conn.drawRate ||= { msgs: RATE.msgs, bytes: RATE.bytes, at: Date.now() };
  };
  /** ما يرسمه الإصبع الآن: يثبت الخط ويسقط الشكل غير المكتمل. */
  const settle = () => {
    const m = applyDraw(log, { k: log.live?.k === "stroke" ? "end" : "cancel" });
    if (m) relay(m);
  };

  return {
    log,
    claim,
    settle,
    /** ورقة جديدة للجميع (دور جديد). */
    clear() {
      const m = applyDraw(log, { k: "reset" });
      relay(m);
    },
    /** ينضمّ متصل ويستلم الرسمة. canDraw: يصير هو الرسّام (وآخر من انضم هو المعتمد). */
    join(conn, canDraw = false) {
      clients.add(conn);
      if (canDraw) claim(conn);
      send(conn, { k: "sync", ops: log.ops, live: log.live });
    },
    leave(conn) {
      if (!clients.delete(conn) || conn !== drawer) return;
      drawer = null;
      // انقطع وإصبعه على الورقة: يبقى ما رسمه
      settle();
    },
    /** رسالة رسم واردة بحجم bytes. يعيد false إن لم يكن مرسلها الرسّام أو لم تصحّ. */
    handle(conn, message, bytes = 0) {
      if (conn !== drawer) return false;
      const r = conn.drawRate;
      const now = Date.now();
      const secs = (now - r.at) / 1000;
      r.at = now;
      r.msgs = Math.min(RATE.msgs, r.msgs + secs * RATE.msgsPerSec) - 1;
      r.bytes = Math.min(RATE.bytes, r.bytes + secs * RATE.bytesPerSec) - bytes;
      if (r.msgs < 0 || r.bytes < 0) {
        conn.close(1008, "draw rate");
        return false;
      }
      const m = applyDraw(log, message);
      if (m) relay(m, conn);
      return !!m;
    },
  };
}
