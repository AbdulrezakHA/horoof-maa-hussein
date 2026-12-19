import { randomInt } from "node:crypto";
import { applyAction, pickQuestion, doAward, clone } from "../shared/engine.js";
import { answerIndex, answerKey, fitsLetter, matchAnswer, HUROOF_ANSWER_LENGTH } from "../shared/answers.js";

// النتيجة المقترحة مستقلة عن ملكية الخلية حتى انقضاء نافذة المراجعة.
const defaults = { ring: 30, first: 8, other: 15, open: 20, result: 4, select: 15 };
const duration = h => h.phase === "preview" ? 3 : h.config[h.phase] || 0;
const questionLive = h => !h.paused && ["ring", "first", "other", "open"].includes(h.phase);
export function newHuroof(old) {
  return { phase: "setup", n: (old?.n || 0) + 1, config: { ...defaults, ...old?.config }, until: 0,
    paused: false, attempts: [], participants: null, first: null, correct: null, note: "" };
}

function poolFor(room) {
  if (room.lettersBank !== room.bank) {
    room.lettersBank = room.bank;
    room.validQuestions = Object.fromEntries(Object.entries(room.bank).map(([letter, list]) => {
      const valid = list.filter(q => fitsLetter(q, letter));
      return [letter, [...new Map(valid.map(q => [q.text, q])).values()]];
    }));
    room.letterIndex = answerIndex(Object.values(room.validQuestions).flat());
    room.letterPools = {};
  }
  return room.validQuestions;
}

export function unavailable(room) {
  const bank = poolFor(room);
  return Object.values(room.state.cells).filter(c => !c.owner && !bank[c.letter]?.length).map(c => c.letter);
}

export function runHuroof(room, type, p, now = Date.now()) {
  let st = room.state;
  const h = { ...st.huroof };
  const set = phase => {
    h.phase = phase;
    h.n++;
    h.until = now + duration(h) * 1000;
  };
  function ask(id) {
    const bank = poolFor(room);
    const valid = Object.values(st.cells).filter(c => !c.owner && bank[c.letter]?.length);
    let cell = valid.find(c => c.id === id);
    const old = st.current.question;
    h.note = "";
    if (!valid.length || cell && old?.letter === cell.letter && bank[cell.letter].length < 2) {
      h.note = `لا يوجد بديل لحرف ${cell?.letter || old?.letter} · انتقلنا إلى خلية أخرى دون نقطة`;
      cell = valid.find(c => c.id !== id);
      if (!cell) {
        h.phase = "end";
        h.note = "نفدت الأسئلة البديلة · انتهت المباراة دون نقطة سهرة";
        h.until = 0;
        return;
      }
    }
    cell ||= valid[randomInt(valid.length)];
    let q = pickQuestion(bank, cell.letter, room.letterPools);
    if (q.text === old?.text && bank[cell.letter].length > 1) {
      do { q = pickQuestion(bank, cell.letter, room.letterPools); } while (q.text === old.text);
    }
    st = applyAction(st, room.board, { type: "select", payload: { cellId: cell.id, question: q } });
    Object.assign(h, { first: null, correct: null, retried: false, attempts: [], started: 0, void: false, skipped: false, skipVotes: [] });
    set("preview");
  }
  function reveal(correct) {
    h.correct = correct;
    st = { ...st, current: { ...st.current, answerRevealed: true } };
    set("result");
  }
  if (type === "huroofConfig") {
    h.config = { ...h.config };
    for (const key of Object.keys(defaults)) if (Number.isFinite(Number(p[key]))) h.config[key] = Math.min(180, Math.max(1, Math.round(p[key])));
  } else if (type === "huroofStart" && h.phase === "setup") {
    if (unavailable(room).length) return st;
    h.participants = p.participants;
    ask();
  } else if (type === "huroofPause" && !h.paused) {
    h.paused = now;
  } else if (type === "huroofResume" && h.paused) {
    h.until += now - h.paused;
    h.started += now - h.paused;
    h.paused = false;
  } else if (h.paused || !h.participants) return st;
  else if (type === "huroofTick" && h.until && now >= h.until) {
    if (h.phase === "preview") {
      st = { ...st, current: { ...st.current, revealed: true } };
      h.started = now;
      set("ring");
    } else if (h.phase === "first") set("other");
    else if (h.phase === "other") set("open");
    else if (h.phase === "select") ask();
    else if (h.phase !== "result") reveal(null);
    else if (!h.correct || h.void) ask(st.current.cellId);
    else {
      st = clone(st);
      doAward(st, room.board, st.current.cellId, st.players[h.correct].team, h.correct);
      if (st.winner) { h.phase = "end"; h.until = 0; }
      else set("select");
    }
  } else {
    const pl = st.players[p.id];
    if (!pl || p.n !== h.n || !h.participants.includes(p.id) || now >= h.until) return st;
    if (type === "huroofCell" && h.phase === "select" && p.id === h.correct && Object.hasOwn(st.cells, p.cellId) && !st.cells[p.cellId].owner) ask(p.cellId);
    else if (type === "huroofSkip" && questionLive(h)) {
      // الأصوات للسؤال كله، حتى عند انتقال المحاولة إلى الخصم أو الجميع.
      if (h.skipVotes?.includes(p.id)) return st;
      h.skipVotes = [...(h.skipVotes || []), p.id];
      if (h.participants.every(id => h.skipVotes.includes(id))) {
        h.skipped = true;
        reveal(null);
      }
    } else if (type === "huroofRing" && h.phase === "ring") {
      h.first = p.id;
      const fastest = Math.min(pl.fastest ?? Infinity, now - h.started);
      st = { ...st, players: { ...st.players, [pl.id]: { ...pl, buzzes: pl.buzzes + 1, fastest } } };
      set("first");
    } else if (type === "huroofAnswer" && canWrite(st, p.id)) {
      const text = String(p.text || "").trim();
      if (text.length > HUROOF_ANSWER_LENGTH || !answerKey(text)) return st;
      poolFor(room);
      const q = st.current.question;
      const { status, reason } = matchAnswer(q, text, { index: room.letterIndex, letter: q.letter });
      h.attempts = [...h.attempts, { playerId: p.id, team: pl.team, text, status, reason, at: now, n: h.n }];
      if (status === "correct") reveal(p.id);
      else if (h.phase === "first") {
        if (status === "near" && !h.retried) h.retried = true;
        else set("other");
      }
    } else return st;
  }
  return { ...st, huroof: h, rev: st.rev + 1 };
}

function canWrite(st, id) {
  const h = st.huroof;
  return !h.paused && h.participants?.includes(id) && (h.phase === "open" || h.phase === "other" && st.players[id].team !== st.players[h.first].team || h.phase === "first" && h.first === id);
}

export function letterView(st, client) {
  const h = st.huroof;
  const id = client?.meta?.playerId;
  const mine = h.attempts.filter(a => a.playerId === id).at(-1);
  const last = mine?.n === h.n && !h.paused ? mine : null;
  const select = h.phase === "select" && !h.paused;
  const showBoard = client?.meta?.role === "screen" || select && h.participants.includes(id) && st.players[id]?.team === st.players[h.correct].team;
  const c = st.current;
  // لون الدور يتبع صاحب الفرصة الحالية، ولا يثبّت الخلية قبل انتهاء المراجعة.
  const firstTeam = st.players[h.first]?.team;
  const turn = h.phase === "first" ? firstTeam : h.phase === "other" ? (firstTeam === "a" ? "b" : "a") :
    h.phase === "open" ? "open" : ["result", "select"].includes(h.phase) ? st.players[h.correct]?.team || null : null;
  const timer = { running: !h.paused && !!h.until, endsAt: h.until, total: duration(h) };
  const skip = questionLive(h) ? { count: h.skipVotes?.length || 0, total: h.participants.length,
    voted: !!h.skipVotes?.includes(id) } : null;
  const question = h.phase === "preview" ? { letter: c.question.letter } : c.question;
  return { ...st, cells: showBoard ? st.cells : {},
    huroof: { ...h, attempts: [], retried: undefined, skipVotes: undefined, skip, canWrite: !!canWrite(st, id),
      feedback: last?.status === "near" ? last.reason === "راعِ الحرف المطلوب" ? "اقتربت · راعِ الحرف المطلوب" : "اقتربت · حاول ضمن الوقت المتبقي" : last ? "إجابة غير صحيحة" : "" },
    current: { ...c, turn, timer, question, ...(h.paused || select ? { question: null, revealed: false, answerRevealed: false } : {}) } };
}
