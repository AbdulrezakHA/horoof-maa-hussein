import { randomUUID } from "node:crypto";
import { PHOTO_GAMES } from "../shared/photos.js";
import { drawPoints, DRAW_STEAL_POINTS } from "../shared/draw.js";
import { letterOfAnswer } from "../shared/letters.js";

// لا نأخذ النص أو الفريق أو النقاط من طالب المراجعة. الفهارس هي ترتيب الوصول للخادم.
export function createResultReview(room, { online, update, pass, suggest }) {
  let window, ballot, timer;
  const current = () => room.state.photos[PHOTO_GAMES[room.state.game]] || room.state[room.state.game];
  function clear() {
    clearTimeout(timer);
    ballot = window = null;
  }
  function sync() {
    const { game } = room.state;
    const g = current();
    if (game === "huroof" && g.skipped) return clear();
    const clue = game === "codenames" && g.phase === "guess" && !g.guesses && !g.awaiting;
    if (room.mode !== "host" || !g?.participants || !clue && !(game === "draw" ? g.phase === "turnEnd" :
        (PHOTO_GAMES[game] || game === "huroof") && g.phase === "result")) return clear();
    const key = `${game}:${clue || game === "draw" ? g.turn : g.n}`;
    if (window?.key === key) return;
    clear();
    const deadline = clue ? null : game === "huroof" ? "until" : "nextAt";
    window = { key, id: randomUUID(), deadline, done: new Set(), message: "", cases: [] };
    const add = item => window.cases.push({ ...item, index: window.cases.length });
    if (clue) {
      add({ label: "اعتراض على التلميح", text: `${g.clue.word || "تلميح شفهي"} · ${g.clue.count}`, effect: "إنهاء الدور دون فتح بطاقة", kind: "clue" });
      return;
    }
    const q = room.state.current.question;
    const drawing = game === "draw";
    const letters = game === "huroof";
    const rapid = game === "photoName";
    const entries = rapid ? g.decisions : [{ attempts: drawing ? g.guesses : g.attempts,
      answer: drawing ? g.card.word : letters ? q.answer : g.photo.answer, id: g.photo?.id }];
    entries.forEach((row, slot) => {
      // يُعاد بناء القائمة نفسها بعد استعادة المباراة ولو صُحّحت صورة سابقة.
      const originalRight = row.originalRight ?? row.right;
      const common = { slot, answer: row.answer, source: letters ? q.preset : drawing ? g.card.topic : row.id,
        question: letters ? q.text : drawing ? "كلمة الرسم" : rapid ? `الصورة ${slot + 1}` : g.photo.prompt,
        src: rapid ? row.src : g.photo?.src };
      const seen = new Set();
      for (const [order, a] of row.attempts.entries()) {
        if (a.status === "correct" || a.ok || letters && letterOfAnswer(a.text) !== q.letter) continue;
        const repeated = JSON.stringify([a.playerId, a.text]);
        if (seen.has(repeated)) continue;
        seen.add(repeated);
        if (rapid && originalRight) continue;
        add({ ...common, kind: "written", order, owner: a.playerId, team: a.team, points: a.points || 1,
          text: a.text, label: `مراجعة إجابتي: ${a.text}` });
      }
      if (rapid && g.config.input === "spoken") {
        add({ ...common, kind: "spoken", text: originalRight ? "سُجّلت صحيحة" : "لم تُحتسب", team: row.team,
          points: Number(!originalRight), label: `مراجعة ${row.answer} · ${originalRight ? "صحيحة" : "بلا نقطة"}` });
      }
      if (drawing && g.mode === "voice") {
        const before = Object.hasOwn(g.result, "originalTeam") ? g.result.originalTeam : g.result.team;
        const teams = before ? [null] : [g.turnTeam, g.turnTeam === "a" ? "b" : "a"];
        for (const team of teams) {
          const points = team === g.turnTeam ? drawPoints(g.card, g.hints) : DRAW_STEAL_POINTS;
          add({ ...common, kind: "spoken", team, points: team ? points : 0, text: before ? "احتُسبت الإجابة الشفهية" : "انتهى الدور بلا نقاط",
            label: !team ? "مراجعة احتساب الإجابة" : team === g.turnTeam ? "مراجعة إجابة فريق الرسام" : "مراجعة إجابة السرقة" });
        }
      }
      if (letters && !g.void) add({ ...common, kind: "void", text: "خلل في السؤال", label: "الاعتراض على السؤال", effect: "استبدال السؤال للحرف نفسه دون نقطة" });
    });
  }
  // قارِن بالقرار القائم عند فتح الاقتراع، فقد سبق تصحيح محاولة لاحقة في سجل الوصول.
  function effectOf(item) {
    if (item.effect) return item.effect;
    const { game, teams, players } = room.state;
    const g = current();
    const before = game === "huroof" ? players[g.correct]?.team : game === "draw" ? g.result.team :
      game === "photoName" ? (g.decisions[item.slot].right ? g.decisions[item.slot].team : null) : g.last.team;
    const was = game === "draw" ? g.result.points : Number(!!before);
    const points = n => n === 1 ? "نقطة" : n === 2 ? "نقطتان" : `${n} نقاط`;
    const previous = teams[before]?.name;
    if (!item.points) {
      const lost = was === 1 ? "نقطة" : was === 2 ? "نقطتين" : `${was} نقاط`;
      return `سحب ${lost} من ${previous} ${game === "draw" ? "في هذا الدور" : "لهذه الصورة"}`;
    }
    const team = teams[item.team].name;
    const award = `${points(item.points)} لـ${team}`;
    const author = players[item.owner]?.name;
    const credit = author ? `إجابة ${author}` : "المحاولة";
    if (!before) return author ? `${award} عن ${credit}` : award;
    const priority = `لأن ${credit} سبقت الإجابة المحتسبة`;
    if (before !== item.team) {
      if (was !== item.points) return `${award} وإلغاء نقطة ${previous}، ${priority}`;
      return `${award} بدلًا من ${previous}، ${priority}`;
    }
    if (was !== item.points) return `${award} بدلًا من ${was} · بقيمة الكلمة وقت ${credit} السابقة`;
    return `اعتماد ${credit} السابقة · ${points(was)} لـ${team} دون زيادة`;
  }
  const available = (x, id) => current().participants.includes(id) && (!x.owner || x.owner === id) && !window.done.has(x.index);
  function view(id) {
    if (!window || room.recoveryAt || current().paused) return null;
    const { message, deadline } = window;
    if (!ballot) return { id: window.id, message, until: deadline && current()[deadline],
      choices: window.cases.filter(x => available(x, id)).map(({ index, label }) => ({ index, label })) };
    const { item, groups, votes, until } = ballot;
    const { text, answer, question, src } = item;
    return { id: ballot.id, active: true, text, question, effect: effectOf(item), answer, src, until,
      canVote: groups.some(group => group.includes(id)) && !votes.has(id) };
  }
  function request(id, msg) {
    if (!window || room.recoveryAt || current().paused || ballot || msg.id !== window.id || !Number.isInteger(msg.index)) return;
    const item = window.cases[msg.index];
    const g = current();
    const remaining = window.deadline ? g[window.deadline] - Date.now() : 1;
    if (!item || remaining <= 0 || !available(item, id)) return;
    const ids = online(room).filter(pid => g.participants.includes(pid));
    const groups = ["a", "b"].map(team => ids.filter(pid => room.state.players[pid]?.team === team));
    window.done.add(item.index);
    ballot = { id: randomUUID(), item, groups, votes: new Map(), remaining, until: Date.now() + 15000 };
    if (groups.some(group => !group.length)) return finish(false, "غياب أحد الفريقين");
    schedule();
    update();
  }
  function vote(id, msg) {
    if (!ballot || ballot.id !== msg.id || typeof msg.agree !== "boolean" || !view(id)?.canVote) return;
    if (Date.now() >= ballot.until) return finish(false, "انتهت المهلة");
    const { groups, votes } = ballot;
    votes.set(id, msg.agree);
    const count = (group, val) => group.filter(pid => votes.get(pid) === val).length;
    if (groups.every(group => count(group, true) > group.length / 2)) return finish(true, "وافقت أغلبية كل فريق");
    if (groups.some(group => count(group, false) >= group.length / 2)) return finish(false, "لم يتحقق اتفاق الفريقين");
    update();
  }
  function finish(accepted, reason) {
    clearTimeout(timer);
    const { item: x, remaining } = ballot;
    ballot = null;
    const st = room.state;
    const g = current();
    if (window.deadline) g[window.deadline] = Date.now() + Math.max(remaining, 2200);
    window.message = `${accepted ? effectOf(x) : "بقي القرار الأصلي"} · ${reason}`;
    if (accepted) {
      if (x.kind === "clue") return pass();
      // يمكن لمحاولة أسبق وحدها أن تغيّر نتيجة صُحّحت بالفعل.
      for (const y of window.cases) if (x.slot === y.slot && (x.kind !== "written" || y.order >= x.order)) window.done.add(y.index);
      if (st.game === "huroof") {
        g.void = x.kind === "void";
        g.correct = x.owner || null;
      } else if (st.game === "draw") {
        if (g.mode === "voice" && !Object.hasOwn(g.result, "originalTeam")) g.result.originalTeam = g.result.team;
        if (g.result.team) g.score[g.result.team] -= g.result.points;
        if (x.team) g.score[x.team] += x.points;
        Object.assign(g.result, { team: x.team, points: x.points, how: !x.team ? "none" : x.team === g.turnTeam ? "draw" : "steal" });
      } else if (st.game === "photoName") {
        const row = g.decisions[x.slot];
        row.originalRight ??= row.right;
        g.score[row.team] += x.points - Number(row.right);
        row.right = !!x.points;
      } else {
        if (g.last.team) g.score[g.last.team]--;
        g.score[x.team]++;
        g.last = { ...g.last, kind: "right", team: x.team, name: st.players[x.owner].name };
      }
      if (x.kind === "written") suggest({ bank: PHOTO_GAMES[st.game] ? "photos" : st.game,
        source: x.source, question: st.game === "huroof" ? x.question : "", answer: x.answer, text: x.text });
    }
    st.rev++;
    update();
  }
  function schedule() {
    clearTimeout(timer);
    if (ballot) timer = setTimeout(() => finish(false, "انتهت المهلة دون أغلبية الفريقين"), Math.max(0, ballot.until - Date.now()));
  }
  // الفهارس تُربط بسجل المحاولات المحفوظ نفسه؛ لا ننسخ الإجابات في ملف الحالة مرتين.
  function snapshot() {
    if (!window) return null;
    return { key: window.key, done: [...window.done], message: window.message,
      ballot: ballot && { index: ballot.item.index, votes: [...ballot.votes], groups: ballot.groups, remaining: ballot.remaining, until: ballot.until } };
  }
  function restore(saved, delta) {
    sync();
    if (!window || saved?.key !== window.key) return;
    window.done = new Set(saved.done);
    window.message = saved.message;
    const b = saved.ballot;
    if (b && window.cases[b.index]) {
      ballot = { ...b, id: randomUUID(), item: window.cases[b.index], votes: new Map(b.votes), until: b.until + delta };
      schedule();
    }
  }
  return { sync, view, request, vote, clear, snapshot, restore, active: () => !!ballot };
}
