// طلب إداري واحد في المباراة. لا يوقف الساعة ولا يغيّر أهلية المشاركين أثناء التصويت.
export function createMatchConsent({ publish, decide }) {
  let pending = null;
  let timer;
  let serial = 0;

  function clear() {
    clearTimeout(timer);
    pending = null;
  }

  function request(op, groups) {
    if (pending || groups.some(ids => !ids.length)) return false;
    const until = Date.now() + 15000;
    pending = { op, groups, until, id: ++serial, votes: new Map() };
    timer = setTimeout(() => { clear(); publish(); }, 15000);
    timer.unref();
    publish();
    return true;
  }

  function vote(playerId, { id, agree }) {
    const p = pending;
    if (!p || p.id !== id || Date.now() >= p.until || typeof agree !== "boolean" || p.votes.has(playerId)) return;
    if (!p.groups.some(ids => ids.includes(playerId))) return;
    p.votes.set(playerId, agree);
    const counts = p.groups.map(ids => ({
      yes: ids.filter(pid => p.votes.get(pid) === true).length,
      no: ids.filter(pid => p.votes.get(pid) === false).length,
      half: ids.length / 2,
    }));
    if (counts.every(g => g.yes > g.half)) {
      clear();
      decide(p.op);
    } else {
      if (counts.some(g => g.no >= g.half)) clear();
      publish();
    }
  }

  function view(playerId) {
    if (!pending) return null;
    const { op, until, id, groups, votes } = pending;
    const label = { pauseNow: "الإيقاف الفوري", cancel: "إلغاء المباراة", restart: "إعادة المباراة من البداية" }[op];
    return { op, label, until, id, individual: groups.length === 1,
      canVote: groups.some(ids => ids.includes(playerId)) && !votes.has(playerId) };
  }
  return { request, vote, view, clear };
}
