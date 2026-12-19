/**
 * عميل الاتصال بالخادم — WebSocket مع إعادة اتصال تلقائية.
 * يعمل على نفس الجهاز أو عبر الشبكة المحلية.
 */

export class Transport {
  /**
   * @param {'screen'|'referee'|'player'|'buzzer'} role
   * @param {string} room اسم الغرفة
   * @param {string} pairCode رمز الاقتران (للحكم فقط)
   * @param {object} extra حقول إضافية تُرسل مع hello (مثل team لجرس اللاعب)
   */
  constructor(role, room = "main", pairCode = "", extra = {}) {
    this.role = role;
    this.room = room;
    this.pairCode = pairCode;
    this.extra = extra;
    this.ws = null;
    this.ready = false;
    this.retry = 0;
    this.closed = false;
    this.serverOffset = 0; // فرق الوقت بين الخادم والمتصفح
    this.onState = () => {};
    this.onStatus = () => {};
    this.onAction = () => {};
    this.onPairing = () => {};
    this.onBuzzed = () => {};
  }

  url() {
    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    return `${proto}//${location.host}/ws?room=${encodeURIComponent(this.room)}`;
  }

  connect() {
    if (this.closed) return;
    this.onStatus(this.retry === 0 ? "connecting" : "reconnecting");

    let ws;
    try {
      ws = new WebSocket(this.url());
    } catch (err) {
      this.scheduleReconnect();
      return;
    }
    this.ws = ws;
    // قد يبقى المقبس مفتوحاً محلياً بعد انقطاع الشبكة، حتى عند محاولة إغلاقه.
    const disconnect = () => {
      if (this.ws !== ws) return;
      clearTimeout(openTimer);
      clearInterval(this.heartbeat);
      this.ready = false;
      this.ws = null;
      ws.onopen = ws.onmessage = ws.onclose = ws.onerror = null;
      try { ws.close(); } catch {}
      this.onStatus("offline");
      this.scheduleReconnect();
    };
    const openTimer = setTimeout(disconnect, 10000);
    let missed = 0;

    ws.onopen = () => {
      clearTimeout(openTimer);
      this.retry = 0;
      // منشئ الغرفة (أونلاين) يحمل مفتاحها على جهازه: شاشته ترى رمز الحكم، ولوحة حكمه تدخل بلا رمز
      let hostKey;
      if (this.role === "screen" || this.role === "referee") {
        try {
          hostKey = localStorage.getItem(`hive-host-${this.room}`) || undefined;
        } catch {}
      }
      ws.send(JSON.stringify({ t: "hello", role: this.role, room: this.room, pairCode: this.pairCode, hostKey, ...this.extra }));
      this.onStatus("online");
      // نبض المتصفح الأصلي غير مرئي للصفحة. افحص ردّ الخادم دون الاعتماد على ساعة الجوال
      // حتى لا تُحتسب مدة نوم الصفحة على أنها نبضات فائتة.
      this.heartbeat = setInterval(() => {
        if (missed >= 2) return disconnect();
        missed++;
        if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ t: "ping" }));
      }, 2000);
    };

    ws.onmessage = (ev) => {
      missed = 0;
      let msg;
      try {
        msg = JSON.parse(ev.data);
      } catch {
        return;
      }
      if (msg.t === "state") {
        this.ready = true;
        this.serverOffset = msg.serverTime - Date.now();
        this.onState(msg);
      } else if (msg.t === "pong") {
        this.serverOffset = msg.serverTime - Date.now();
      } else if (msg.t === "noroom") {
        // الغرفة انتهت أو الرمز خاطئ: نعود إلى شاشة البداية
        this.closed = true;
        location.replace(`/?missing=${encodeURIComponent(msg.room || "")}`);
      } else if (msg.t === "pairing") {
        this.onPairing(msg);
      } else if (msg.t === "buzzed") {
        this.onBuzzed(msg);
      } else if (this.onMessage) {
        this.onMessage(msg); // رسائل أخرى (مثل kicked للاعب)
      }
    };

    ws.onclose = ws.onerror = disconnect;
  }

  scheduleReconnect() {
    if (this.closed) return;
    const delay = Math.min(8000, 600 * Math.pow(1.6, this.retry++));
    setTimeout(() => this.connect(), delay);
  }

  /** يرسل إجراءً للحكم (يتجاهله الخادم إن كان الدور ليس referee). */
  send(action) {
    return this.sendRaw({ t: "action", action });
  }

  /** يرسل رسالة خام كما هي (يستخدمها جرس اللاعب: { t: "buzz" }). */
  sendRaw(msg) {
    // لا نرحّل جرساً أو قراراً من الدور القديم. ننتظر حالة الخادم قبل أي مشاركة.
    if (!this.ready || this.ws?.readyState !== WebSocket.OPEN) return false;
    if ((msg.t === "pictureFrame" || msg.t === "pictureShown") && this.ws.bufferedAmount > 65536) return false;
    this.ws.send(JSON.stringify(msg));
    return true;
  }

  /** يرسل ضغطة جرس. */
  buzz() {
    this.sendRaw({ t: "buzz" });
  }

  close() {
    this.closed = true;
    try { this.ws?.close(); } catch {}
  }

  setPairCode(code) {
    this.pairCode = code;
    this.retry = 0;
    try { this.ws?.close(); } catch {}
  }
}

/** الوقت المتبقي بالملي ثانية حسب ساعة الخادم. */
export function remainingMs(timer, serverOffset) {
  if (!timer || !timer.running || !timer.endsAt) return 0;
  return Math.max(0, timer.endsAt - (Date.now() + serverOffset));
}

/** يعيد الخادم لقطة حالة كاملة عند الاتصال. */
export async function fetchState(room = "main") {
  const res = await fetch(`/api/state?room=${encodeURIComponent(room)}`);
  if (!res.ok) throw new Error("تعذّر جلب الحالة");
  return res.json();
}
