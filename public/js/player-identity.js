/** هوية واحدة لهذا الجوال، قبل اختيار نظام المضيف وبعد الانتقال إلى اللعب. */
function stored(name, valid, generate) {
  for (const key of ["localStorage", "sessionStorage"]) {
    try {
      const storage = window[key];
      const previous = storage.getItem(name) || "";
      if (valid.test(previous)) return previous;
      const value = generate();
      storage.setItem(name, value);
      return value;
    } catch {}
  }
  return generate();
}

export const playerIdOnThisPhone = () => stored("horoof-player-id", /^[A-Za-z0-9_-]{6,40}$/, () =>
  "p" + [...crypto.getRandomValues(new Uint8Array(12))].map(b => b.toString(36).padStart(2, "0")).join("").slice(0, 18));
export const playerKeyOnThisPhone = () => stored("horoof-player-key", /^[a-f0-9]{36}$/, () =>
  [...crypto.getRandomValues(new Uint8Array(18))].map(b => b.toString(16).padStart(2, "0")).join(""));
