// طرفا الرسم المباشر: ما يرسله الرسّام، وما يعرضه المشاهد.
import { createLog, applyDraw } from "../shared/draw-log.js";

const BATCH_MS = 40;

/**
 * وصلة القناة في صفحة: مستهلك واحد لرسائل الرسم (رسّام أو مشاهد).
 * الصفحة تمرّر لها: message() من transport.onMessage، و status() من onStatus، و tick() بعد كل حالة.
 * طلب المتابعة (drawWatch) يُرسل بعد وصول حالة، أي بعد نجاح التعريف، ويعود بالرسمة كاملة.
 */
export function createDrawFeed(transport) {
  let receive = null;
  let offline = null;
  let watching = false;
  const tick = () => {
    if (!receive || watching || transport.ws?.readyState !== WebSocket.OPEN) return;
    watching = true;
    transport.sendRaw({ t: "drawWatch" });
  };
  return {
    use(next, onOffline = null) {
      if (next === receive) return;
      receive = next;
      offline = onOffline;
      watching = false;
    },
    /** يطلب الرسمة من جديد (بعد استئناف دور متوقف مثلاً). */
    rewatch() {
      watching = false;
      tick();
    },
    tick,
    status(s) {
      if (s === "online") return;
      watching = false;
      offline?.();
    },
    message(msg) {
      if (msg.t === "draw") receive?.(msg.m);
    },
  };
}

/**
 * مرسل الرسّام. transport كائن Transport. history() يعيد عمليات الرسمة المحلية،
 * و adopt(ops) يتبنّى ما في الخادم (بعد إعادة تحميل الصفحة).
 * ما لا يُرسل أثناء الانقطاع لا يُخزَّن: تُعاد الرسمة كلها عند العودة.
 */
export function drawSender(transport, { history, adopt }) {
  let synced = false; // لا يُرسل شيء قبل وصول «sync»
  let dirty = false; // رسم هذا الجهاز شيئاً: هو المرجع من الآن
  let points = []; // نقاط تنتظر الدفعة
  let preview = null;
  let timer = null;

  const post = (m) => {
    if (synced && transport.ws?.readyState === WebSocket.OPEN) transport.sendRaw({ t: "draw", m });
  };
  function flush() {
    clearTimeout(timer);
    timer = null;
    if (points.length) post({ k: "pts", pts: points });
    if (preview) post({ k: "preview", op: preview });
    points = [];
    preview = null;
  }
  const later = () => (timer ??= setTimeout(flush, BATCH_MS));
  const now = (m) => {
    dirty = true;
    flush();
    post(m);
  };
  function drop() {
    clearTimeout(timer);
    timer = null;
    points = [];
    preview = null;
  }

  return {
    /** رسائل القناة الواردة للرسّام: يعنيه منها «sync» وحدها. */
    receive(m) {
      if (m.k !== "sync") return;
      synced = true;
      drop();
      if (!dirty && !history().length) return adopt(m.ops);
      post({ k: "reset" });
      for (const op of history()) post({ k: "op", op });
    },
    offline() {
      synced = false;
    },
    begin: (op) => now({ k: "begin", c: op.c, w: op.w, pts: [...op.pts] }),
    points(list) {
      points.push(...list);
      later();
    },
    preview(op) {
      dirty = true;
      preview = { ...op, a: [...op.a] };
      later();
    },
    end: () => now({ k: "end" }),
    cancel() {
      drop();
      post({ k: "cancel" });
    },
    op(op) {
      drop();
      now({ k: "op", op });
    },
    undo: () => now({ k: "undo" }),
    reset() {
      drop();
      now({ k: "reset" });
    },
  };
}

/** المشاهد: يرسم على painter ما يصله من القناة. يعيد دالة تُمرَّر لها رسائل «draw». */
export function drawViewer(painter) {
  let log = createLog();
  let previewing = false;
  function repaint() {
    previewing = false;
    painter.redraw(log.ops);
    if (log.live?.k === "stroke") painter.strokeFrom(log.live);
    else if (log.live) {
      painter.snapshot();
      previewing = true;
      painter.apply(log.live);
    }
  }
  return (m) => {
    if (m.k === "sync") {
      log = { ops: m.ops, live: m.live };
      return repaint();
    }
    const from = log.live?.k === "stroke" ? log.live.pts.length / 2 : 0;
    const live = log.live;
    if (!applyDraw(log, m)) return;
    if (m.k === "begin") {
      previewing = false;
      painter.strokeFrom(log.live);
    } else if (m.k === "pts") painter.strokeFrom(log.live, from);
    else if (m.k === "end") painter.strokeEnd(live);
    else if (m.k === "preview") {
      if (previewing) painter.restore();
      else painter.snapshot();
      previewing = true;
      painter.apply(log.live);
    } else if (m.k === "op" && (previewing || !live)) {
      if (previewing) painter.restore();
      previewing = false;
      painter.apply(m.op);
    } else repaint();
  };
}
