#!/usr/bin/env bash
# تثبيت «سهرة الألعاب» على خادم Linux (‏Debian / Ubuntu مع systemd). يُشغَّل مرة واحدة:
#   sudo DOMAIN=game.example.com bash deploy/install.sh
# إعادة تشغيله آمنة (يحتفظ بالدومين والمنفذ وكلمة السر).
set -euo pipefail

REPO_URL=${REPO_URL:-https://github.com/AbdulrezakHA/horoof-maa-hussein.git}
BRANCH=${BRANCH:-online}
APP_USER=horoof
APP_DIR=/opt/horoof
STATE_DIR=/var/lib/horoof
SETTINGS=/etc/horoof.install
ENV_FILE=/etc/horoof.env
SRC_DIR=$(cd "$(dirname "$0")" && pwd)

say() { printf '\n== %s\n' "$*"; }
die() { printf '\nخطأ: %s\n' "$*" >&2; exit 1; }

[ "$(id -u)" = 0 ] || die "شغّله بصلاحية الجذر (sudo)"
command -v systemctl >/dev/null || die "هذا السكربت يحتاج systemd"

# ما اختير في تثبيت سابق يبقى ما لم يُمرَّر غيره
SAVED_DOMAIN="" SAVED_PORT=""
# shellcheck disable=SC1090
if [ -f "$SETTINGS" ]; then . "$SETTINGS"; fi
DOMAIN=${DOMAIN:-$SAVED_DOMAIN}
PORT=${PORT:-${SAVED_PORT:-3000}}
[[ "$PORT" =~ ^[0-9]+$ ]] || die "المنفذ غير صالح: $PORT"
[[ -z "$DOMAIN" || "$DOMAIN" =~ ^[A-Za-z0-9.-]+$ ]] || die "اكتب الدومين وحده بلا https:// ولا مسار"

say "البرامج المطلوبة"
missing=()
command -v git >/dev/null || missing+=(git)
command -v curl >/dev/null || missing+=(curl ca-certificates)
command -v node >/dev/null || missing+=(nodejs)
if [ ${#missing[@]} -gt 0 ]; then
  command -v apt-get >/dev/null || die "ثبّت يدوياً: ${missing[*]} ثم أعد التشغيل"
  apt-get update
  apt-get install -y "${missing[@]}"
fi
NODE=$(command -v node) || die "لم يُعثر على Node"
NODE_MAJOR=$("$NODE" -p 'process.versions.node.split(".")[0]')
[ "$NODE_MAJOR" -ge 18 ] || die "إصدار Node قديم ($NODE_MAJOR). ثبّت الإصدار 18 أو أحدث من nodejs.org ثم أعد التشغيل"
case "$(readlink -f "$NODE")" in
  /root/*|/home/*) die "‏Node مثبّت داخل مجلد مستخدم (nvm مثلاً). ثبّته على مستوى النظام ثم أعد التشغيل" ;;
esac

if ! systemctl is-active --quiet horoof && command -v ss >/dev/null && ss -ltnH "sport = :$PORT" | grep -q .; then
  die "المنفذ $PORT مستعمل. اختر غيره: sudo PORT=3100 DOMAIN=... bash deploy/install.sh"
fi

say "مستخدم منفصل بلا صلاحيات إدارية"
id "$APP_USER" >/dev/null 2>&1 || useradd --system --user-group --home-dir "$APP_DIR" --shell /usr/sbin/nologin "$APP_USER"

say "ملفات اللعبة"
if [ ! -d "$APP_DIR/.git" ]; then
  install -d -o "$APP_USER" -g "$APP_USER" "$APP_DIR"
  runuser -u "$APP_USER" -- env HOME="$APP_DIR" git clone --branch "$BRANCH" "$REPO_URL" "$APP_DIR"
fi
install -d -m 755 "$STATE_DIR"
install -d -o "$APP_USER" -g "$APP_USER" -m 750 "$STATE_DIR/backups"

say "الإعدادات"
password_line=""
if [ -f "$ENV_FILE" ]; then password_line=$(grep '^ADMIN_PASSWORD=' "$ENV_FILE" || true); fi
if [ -z "$password_line" ] && [ -t 0 ]; then
  echo "كلمة سر صفحات تعديل الأسئلة والكلمات (لا تظهر أثناء الكتابة، واتركها فارغة لإقفال التعديل):"
  read -rs password
  echo
  if [ -n "$password" ]; then
    password=${password//\\/\\\\}
    password=${password//\"/\\\"}
    password_line="ADMIN_PASSWORD=\"$password\""
  fi
fi
(
  umask 077
  {
    echo "PORT=$PORT"
    # الخادم يستمع محلياً فقط؛ الوصول من الإنترنت عبر وسيط HTTPS
    echo "HOST=127.0.0.1"
    if [ -n "$DOMAIN" ]; then echo "PUBLIC_URL=https://$DOMAIN"; fi
    if [ -n "$password_line" ]; then printf '%s\n' "$password_line"; fi
  } > "$ENV_FILE"
)
printf 'SAVED_DOMAIN=%q\nSAVED_PORT=%q\n' "$DOMAIN" "$PORT" > "$SETTINGS"

say "خدمة اللعبة والتحديث التلقائي"
cat > /etc/systemd/system/horoof.service <<UNIT
[Unit]
Description=Horoof party games
After=network-online.target
Wants=network-online.target

[Service]
User=$APP_USER
WorkingDirectory=$APP_DIR
Environment=ONLINE=1
EnvironmentFile=$ENV_FILE
ExecStart=$NODE server/index.js --no-tunnel
Restart=always
RestartSec=3
NoNewPrivileges=true
PrivateTmp=true
PrivateDevices=true
ProtectHome=true
ProtectSystem=strict
ReadWritePaths=$APP_DIR

[Install]
WantedBy=multi-user.target
UNIT

# نسخة من سكربت التحديث خارج المستودع: ما يُرفع إلى GitHub لا يعمل بصلاحية الجذر أبداً
install -m 755 "$SRC_DIR/update.sh" /usr/local/sbin/horoof-update

cat > /etc/systemd/system/horoof-update.service <<UNIT
[Unit]
Description=Pull the latest Horoof version
After=network-online.target

[Service]
Type=oneshot
Environment=APP_DIR=$APP_DIR APP_USER=$APP_USER BRANCH=$BRANCH PORT=$PORT STATE_DIR=$STATE_DIR
ExecStart=/usr/local/sbin/horoof-update
UNIT

cat > /etc/systemd/system/horoof-update.timer <<UNIT
[Unit]
Description=Check for Horoof updates

[Timer]
OnBootSec=2min
OnUnitActiveSec=2min

[Install]
WantedBy=timers.target
UNIT

systemctl daemon-reload
systemctl enable horoof horoof-update.timer
systemctl restart horoof horoof-update.timer

ok=""
for _ in $(seq 1 20); do
  sleep 1
  case "$(curl -fsS --max-time 3 "http://127.0.0.1:$PORT/api/health" 2>/dev/null || true)" in
    *horoof-maa-hussein*) ok=1; break ;;
  esac
done
[ -n "$ok" ] || die "اللعبة لم تعمل. راجع: journalctl -u horoof -n 50"
echo "اللعبة تعمل على http://127.0.0.1:$PORT"

if [ -z "$DOMAIN" ]; then
  say "بقي ربطها بالإنترنت"
  echo "أعد التشغيل مع دومين: sudo DOMAIN=game.example.com bash deploy/install.sh"
  exit 0
fi

say "HTTPS للدومين $DOMAIN"
manual="وجّه وسيطك الحالي إلى 127.0.0.1:$PORT (المثال في deploy/README.md)"
if ! command -v caddy >/dev/null; then
  if command -v ss >/dev/null && ss -ltnH '( sport = :80 or sport = :443 )' | grep -q .; then
    echo "المنفذ 80 أو 443 يستعمله خادم ويب آخر، فلن ألمسه. $manual"
    exit 0
  fi
  { command -v apt-get >/dev/null && apt-get install -y caddy; } || die "تعذّر تثبيت Caddy. ثبّته من caddyserver.com/docs/install ثم أعد التشغيل"
elif ! systemctl is-active --quiet caddy; then
  echo "‏Caddy مثبّت لكنه متوقف، فلن أغيّر إعداده. $manual"
  exit 0
fi

CADDYFILE=/etc/caddy/Caddyfile
printf '%s {\n\treverse_proxy 127.0.0.1:%s\n}\n' "$DOMAIN" "$PORT" > /etc/caddy/horoof.caddy
chmod 644 /etc/caddy/horoof.caddy
cp "$CADDYFILE" "$CADDYFILE.before-horoof"
if ! grep -qF 'import /etc/caddy/horoof.caddy' "$CADDYFILE"; then
  printf '\nimport /etc/caddy/horoof.caddy\n' >> "$CADDYFILE"
fi
if ! caddy validate --config "$CADDYFILE" --adapter caddyfile >/dev/null 2>&1; then
  cp "$CADDYFILE.before-horoof" "$CADDYFILE"
  die "إعداد Caddy لم يُقبل (ربما الدومين معرّف فيه مسبقاً). أعدتُ Caddyfile كما كان"
fi
systemctl reload caddy
echo "جاهز: https://$DOMAIN  (تأكد أن الدومين يشير إلى الخادم وأن المنفذين 80 و443 مفتوحان)"
