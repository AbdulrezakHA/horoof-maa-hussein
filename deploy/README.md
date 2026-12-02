# تشغيل اللعبة على خادم خاص (VPS)

هذا الشرح لصاحب الخادم. المطلوب: ‏Debian أو Ubuntu مع صلاحية `sudo`، ودومين (أو نطاق فرعي مجاني مثل DuckDNS) يشير إلى عنوان الخادم.

## التثبيت (مرة واحدة)

```bash
sudo apt-get update && sudo apt-get install -y git
git clone -b online https://github.com/AbdulrezakHA/horoof-maa-hussein.git
cd horoof-maa-hussein
sudo DOMAIN=game.example.com bash deploy/install.sh
```

استبدل `game.example.com` بالدومين الفعلي. سيطلب السكربت كلمة سر صفحات تعديل الأسئلة.

## ماذا يفعل السكربت

- ينشئ مستخدماً منفصلاً `horoof` بلا صلاحيات إدارية، ويضع اللعبة في `/opt/horoof`.
- يشغّلها خدمةً باسم `horoof` تستمع على `127.0.0.1:3000` فقط (لمنفذ آخر: `sudo PORT=3100 DOMAIN=… bash deploy/install.sh`).
- يثبّت ما ينقص من git وcurl وNode (المطلوب الإصدار 18 أو أحدث).
- إن لم يكن على المنفذين 80 و443 خادم ويب آخر، يثبّت Caddy ويفعّل HTTPS. لا يعدّل الجدار الناري.
- يفعّل تحديثاً تلقائياً كل دقيقتين من فرع `online`.

**تنبيه:** كل ما يُرفع إلى فرع `online` يعمل على الخادم تلقائياً (بمستخدم `horoof` وحده). أنت هنا تثق بصاحب المستودع وبحسابه على GitHub.

## إن كان على الخادم nginx

```nginx
server {
    server_name game.example.com;
    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_read_timeout 75s;
    }
}
```

ثم فعّل HTTPS كعادتك (مثلاً `sudo certbot --nginx -d game.example.com`). أبقِ سطر `X-Forwarded-For` كما هو: حدود المحاولات تعتمد عليه.

## التحديث التلقائي

- يتأجل ما دامت غرفة فيها متصلون، لست ساعات على الأكثر.
- إعادة التشغيل تمحو الغرف الجارية.
- إن لم تعمل النسخة الجديدة يعود إلى السابقة، وينتظر رفعاً جديداً.
- تعديلات الأسئلة التي تمت من الموقع تُنسخ إلى `/var/lib/horoof/backups` ثم تحل محلها نسخة GitHub. الأفضل التعديل على الجهاز ثم الرفع.
- تغيير `deploy/update.sh` أو `deploy/install.sh` لا يسري وحده: نفّذ `git pull` ثم أعد تشغيل `install.sh`.

## أوامر مفيدة

```bash
systemctl status horoof                             # هل تعمل؟
journalctl -u horoof -n 50                          # سجل اللعبة
journalctl -u horoof-update -n 30                   # سجل التحديثات
sudo systemctl start horoof-update                  # تحديث الآن
sudo systemctl disable --now horoof-update.timer    # إيقاف التحديث التلقائي
```

تغيير كلمة السر: عدّل `ADMIN_PASSWORD` في `/etc/horoof.env` ثم `sudo systemctl restart horoof`.

## الحذف الكامل

```bash
sudo systemctl disable --now horoof horoof-update.timer
sudo rm -rf /etc/systemd/system/horoof* /usr/local/sbin/horoof-update /etc/horoof.env /etc/horoof.install /opt/horoof /var/lib/horoof
sudo userdel horoof
sudo systemctl daemon-reload
```

وإن كان Caddy قد أُعدّ: احذف سطر `import /etc/caddy/horoof.caddy` من `/etc/caddy/Caddyfile`، واحذف الملف `/etc/caddy/horoof.caddy`.
