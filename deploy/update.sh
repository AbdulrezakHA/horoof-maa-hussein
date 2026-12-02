#!/usr/bin/env bash
# يسحب آخر نسخة من GitHub ويعيد تشغيل اللعبة. يستدعيه مؤقّت systemd كل دقيقتين.
# يعمل بصلاحية الجذر لإعادة تشغيل الخدمة فقط؛ كل ما يلمس مجلد اللعبة يعمل بمستخدمها.
set -euo pipefail

APP_DIR=${APP_DIR:-/opt/horoof}
APP_USER=${APP_USER:-horoof}
BRANCH=${BRANCH:-online}
PORT=${PORT:-3000}
STATE_DIR=${STATE_DIR:-/var/lib/horoof}
SERVICE=${SERVICE:-horoof}
MAX_DEFER=${MAX_DEFER:-21600} # أقصى تأجيل أثناء اللعب: ٦ ساعات
HEALTH_TRIES=${HEALTH_TRIES:-20}

as_app() { runuser -u "$APP_USER" -- env HOME="$APP_DIR" "$@"; }
repo() { as_app git -C "$APP_DIR" "$@"; }
health() { curl -fsS --max-time 5 "http://127.0.0.1:$PORT/api/health" 2>/dev/null || true; }
healthy() {
  for _ in $(seq 1 "$HEALTH_TRIES"); do
    sleep 1
    case "$(health)" in *horoof-maa-hussein*) return 0 ;; esac
  done
  return 1
}

exec 9>"$STATE_DIR/update.lock"
flock -n 9 || exit 0

repo fetch --quiet origin "$BRANCH"
old=$(repo rev-parse HEAD)
new=$(repo rev-parse "origin/$BRANCH")
if [ "$old" = "$new" ]; then
  rm -f "$STATE_DIR/pending-since"
  exit 0
fi
# نسخة فشلت سابقاً: ننتظر نسخة أحدث منها
if [ "$(cat "$STATE_DIR/failed" 2>/dev/null || true)" = "$new" ]; then exit 0; fi

# لا نقطع سهرة جارية: نؤجّل ما دام في غرفةٍ متصلون
active=$(health | sed -n 's/.*"active":\([0-9]*\).*/\1/p')
if [ "${active:-0}" -gt 0 ]; then
  [ -f "$STATE_DIR/pending-since" ] || date +%s > "$STATE_DIR/pending-since"
  waited=$(($(date +%s) - $(cat "$STATE_DIR/pending-since")))
  if [ "$waited" -lt "$MAX_DEFER" ]; then
    echo "تحديث مؤجَّل: غرف قيد اللعب: $active"
    exit 0
  fi
fi

# تعديلات تمت من الموقع نفسه (أسئلة وكلمات) تُنسخ جانباً قبل أن تحل محلها نسخة GitHub
backup="$STATE_DIR/backups/$(date +%Y%m%d-%H%M%S)"
changed=()
while IFS= read -r -d '' file; do changed+=("$file"); done < <(repo ls-files -z --modified --others --exclude-standard)
saved=0
for file in ${changed[@]+"${changed[@]}"}; do
  [ -e "$APP_DIR/$file" ] || continue
  as_app mkdir -p "$backup/$(dirname "$file")"
  as_app cp -P "$APP_DIR/$file" "$backup/$file"
  saved=$((saved + 1))
done
if [ "$saved" -gt 0 ]; then echo "نُسخت تعديلات الخادم ($saved) إلى $backup"; fi

repo reset --hard --quiet "$new"
systemctl restart "$SERVICE" || true
rm -f "$STATE_DIR/pending-since"
if healthy; then
  rm -f "$STATE_DIR/failed"
  echo "حُدِّثت اللعبة: ${old:0:7} -> ${new:0:7}"
  exit 0
fi

echo "النسخة ${new:0:7} لم تعمل — العودة إلى ${old:0:7}" >&2
echo "$new" > "$STATE_DIR/failed"
repo reset --hard --quiet "$old"
for file in ${changed[@]+"${changed[@]}"}; do
  if [ -e "$backup/$file" ]; then as_app cp -P "$backup/$file" "$APP_DIR/$file"; fi
done
systemctl restart "$SERVICE" || true
exit 1
