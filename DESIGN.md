# نظام تصميم «سهرة الألعاب»

هذا الملف هو **القانون** لكل شاشة في كل لعبة، الحالية والقادمة.
المرجع البصري الحيّ: افتح **`/design`** أثناء تشغيل اللعبة، ففيه كل عنصر وكل حركة يعمل أمامك.

---

## القاعدة الذهبية: المكتبة أولاً

> **لا تُرسم أي لعبة عناصرها بنفسها. كل عنصر يأتي من مكتبة واحدة، وأي عنصر جديد يُضاف إلى المكتبة أولاً ثم تأخذه اللعبة منها.**

النتيجة: تغيير شكل زر أو لون أو حركة في المكتبة يغيّره في **كل الألعاب وكل الشاشات** دفعة واحدة.

### المكتبة = هذه الملفات فقط

| الملف | ما فيه |
|---|---|
| `public/css/ds.css` | المتغيّرات (الألوان والمقاسات والحركة) + كل المكوّنات (`ds-*`) + أدوات التخطيط |
| `shared/ds-theme.js` | **محرّك الثيمات**: المصدر الوحيد للألوان، ويحسب كل الدرجات |
| `public/icons.svg` | كل الرموز (SVG) |
| `public/js/ds.js` | الحركات المشتركة: `toast` و`bump` و`replay` و`confetti` و`ring` و`icon` و`fitScale` |
| `public/design.html` | صفحة العرض `/design`: كل عنصر في المكتبة يجب أن يظهر فيها |

### إضافة عنصر جديد (الطريقة الوحيدة)

1. **أضِفه إلى `ds.css`** باسم يبدأ بـ `ds-`، مبنياً على المتغيّرات فقط.
   - إن كان رمزاً: أضِفه إلى `icons.svg`.
   - إن كانت حركة مشتركة: أضِفها إلى `ds.js`.
2. **اعرضه في `/design`** بكل حالاته: العادية، والتمرير، والضغط، والتعطيل، وأي حالة خاصة.
3. **سجّله في هذا الملف** في قسم «المكوّنات».
4. **بعدها فقط** تستعمله اللعبة.

إن احتاجت لعبة شكلاً مختلفاً لعنصر موجود، فلا يُنسخ العنصر ولا يُعدَّل داخل اللعبة. يُضاف **نوع جديد** في المكتبة، مثل `ds-btn--huge`، فتستطيع أي لعبة أخرى استعماله لاحقاً.

---

## الممنوعات (يفحصها `npm run ds:check` ويفشل عندها)

1. **لا إيموجي أبداً.** كل رمز من `/icons.svg`. الاستثناء الوحيد: أن يكون المعروض نفسه إيموجي، كمحتوى لعبة.
2. **لا ألوان مكتوبة** (`#hex` و`rgb()` و`hsl()`) خارج المكتبة. الألوان من المتغيّرات فقط.
3. **لا `font-family`** إلا `var(--font-display)` أو `var(--font-body)`.
4. **لا تعريف ولا تعديل لأي `.ds-…` خارج `ds.css`**، ولا حتى `.شاشتي .ds-btn { … }`.
5. **لا أرقام مقاسات عشوائية.** المسافات من `--sp-*`، والزوايا من `--r-*`، والخطوط من `--fs-*`.
6. **لا عنصر مستعمل في لعبة إلا وهو معروض في `/design`.** الفحص يقارن كل صنف `ds-…` معرّف في `ds.css` وتستعمله الألعاب بما في `public/design.html`. (تجارب الأفاتار المؤجلة مستثناة.)

ملف اللعبة **يرتّب** العناصر في الشاشة ويربطها بالحالة، **ولا يرسمها**.

> الشاشات القديمة (قبل نظام التصميم) مدرجة في قائمة `LEGACY` داخل `scripts/check-ds.mjs`، وتُحذف منها واحدة واحدة عند نقلها. **لا يُضاف إليها أي ملف جديد أبداً.**

---

## الألوان والثيمات

- الثيم = **بضعة ألوان أساسية** في `shared/ds-theme.js` (`DS_THEMES`): المسرح، وألوان اللعب، والخلايا، والفريقان.
- لكل لون أساسي يحسب المحرّك تلقائياً، في فضاء OKLab:
  - `--x-hi`: لمعة الوجه.
  - `--x-side`: جدار الزر.
  - `--x-ink`: النص فوقه.
  - `--x-glow`: ظل النص.
- ألوان `ds.css` الافتراضية **مولَّدة**: لا تُعدَّل يدوياً. عدّل `ds-theme.js` ثم شغّل:
  ```
  npm run ds:theme
  ```
- في اللعبة:
  ```js
  import { applyTheme, applyTeams } from "/shared/ds-theme.js";
  applyTheme("ramadan");                       // كل الشاشات تتغيّر معاً
  applyTeams({ a: "#19a974", b: "#e0453a" });  // ألوان الفرق التي اختارها الحكم
  ```
- **الفرق:** ضع `ds-team-a` أو `ds-team-b` على العنصر أو أحد آبائه، فيأخذ كل ما بداخله لون الفريق ودرجاته. لا تُكتب ألوان الفريق يدوياً.

| الدور | المتغيّر |
|---|---|
| الإجراء الأساسي | `--sun` |
| صح / نجاح | `--mint` |
| مخالفة / خطر | `--coral` |
| معلومة | `--sky` |
| قرعة / زينة | `--grape` و`--bubble` |
| الخلفية (المسرح) | `--stage` و`--stage-2` و`--stage-3` |
| خلايا الحروف | `--cream` (+ `-hi` و`-side` و`-ink`) |
| الحبر (الحدود) والورق | `--ink` و`--paper` (ثابتان) |

---

## الخطوط

- **العناوين والأزرار والأرقام:** بالو بهيجان (`Baloo Bhaijaan 2`) عبر `--font-display` (معتمد).
- **النصوص:** تجوّل (`Tajawal`) عبر `--font-body`.
- رابط التحميل الوحيد المسموح (غير حاجب للصفحة) في `<head>` كل صفحة:
  ```html
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Baloo+Bhaijaan+2:wght@500;700;800&family=Tajawal:wght@500;700;800&display=swap"
        rel="stylesheet" media="print" onload="this.media='all'" />
  ```

## المقاسات
إطار الصور المربّعة: `ds-canvas ds-canvas--square` يحافظ على نسبة ١:١ داخل المسرح أو لوحة المراجعة. ورقة الرسم العادية تبقى ٤:٣.
بنك الصور (`/photos-bank`): معرض `ds-gallery` ببطاقات `ds-gallery-tile` (+ `--empty` لجواب بلا صور) وشارة `ds-gallery-count` («+3»)، وشبكة `ds-focus-grid` (٤×٤ فوق الصورة لاختيار أهم قطعة)، ومنزلق `ds-range`.

كل المقاسات تكبر تلقائياً على التلفاز: `ds-tv` على `<body>` تجعل `--scale` = 1.45.
للمعاينة المصغّرة استعمل `ds-scaled` مع `fitScale()`.

| المجموعة | المتغيّرات | القاعدة |
|---|---|---|
| المسافات | `--sp-1` 4px · `--sp-2` 8 · `--sp-3` 12 · `--sp-4` 16 · `--sp-5` 20 · `--sp-6` 24 · `--sp-8` 32 · `--sp-10` 40 · `--sp-12` 48 · `--sp-16` 64 | **مضاعفات 4 فقط** |
| الخطوط | `--fs-xs` … `--fs-md` (النصوص) · `--fs-lg` و`--fs-xl` (العناوين الصغيرة) · `--fs-2xl` و`--fs-3xl` (عناوين الشاشات) · `--fs-hero` (الفوز) | النص العادي ≥ `--fs-md` |
| الزوايا | `--r-sm` 12 · `--r-md` 16 · `--r-lg` 24 · `--r-xl` 36 · `--r-pill` | زاوية واحدة لكل مستوى تداخل |
| الحدود والعمق | `--line` / `--line-thin` · `--lift` / `--lift-sm` | الحدود دائماً بلون `--ink` |
| اللمس | `--tap` 48px | **لا زر على الجوال أصغر من 48px** |
| الأيقونات | `ds-icon` (1.25em) · `--sm` · `--lg` · `--xl` | الأيقونة بحجم النص المحيط |
| العرض | `--content-max` · `--phone-max` · `--safe` (هامش التلفاز) | المحتوى لا يلمس أطراف التلفاز |

الأرقام المباشرة مسموحة فقط في ثلاثة أماكن:
- كتلة المتغيّرات في أعلى `ds.css`.
- متغيّر حجم في رأس مكوّن، مثل `--hw: calc(92px * var(--scale))`.
- مسافات الحركة داخل `@keyframes`.

---

## التخطيط (الألعاب ترتّب شاشاتها بهذه فقط)

| الصنف | الاستعمال |
|---|---|
| `ds-phone` | شاشة الجوال: عمود واحد بعرض مريح |
| `ds-container` | صفحة عريضة (لوحة الحكم على الكمبيوتر، صفحات الإدارة) |
| `ds-stack` (`--tight` / `--loose`) | عمود بمسافات ثابتة |
| `ds-cluster` (`--tight` / `--center` / `--between`) | صف يلتفّ: أزرار، شارات |
| `ds-tvroot` / `ds-tvstage` / `ds-tvlayer` (+ `--rows` / `--solid`) / `ds-tvside` / `ds-tvfloat` (+ `--top`) / `ds-tvmain` | **شاشة التلفاز**: مسرح 16:9 يتكيّف مع أي شاشة (`fitScale`)، وطبقات فوقه، وعمود جانبي، وعناصر عائمة |
| `ds-duo` | عمودان متساويان (النتيجة، فريقان) |
| `ds-row` | صف بلا التفاف: أيقونة ثم نص (`ds-text`) يأخذ الباقي |
| `ds-grid` (+ `--min` / `--2` عمودان دائماً) | شبكة بطاقات تتكيّف مع العرض |
| `ds-center` | محتوى في المنتصف |

خلفية الشاشة: `ds-stage` لمساحة محدّدة، و`ds-page` لصفحة تتمرّر.

---

## قالب شاشة الحكم

صفحة الحكم **عمود واحد دائماً** (`ds-col`): عرض الجوال على الهاتف، وأقصى 760px على الشاشات العريضة.

- **ممنوع** وضع بطاقات أو قوائم جنباً إلى جنب، أو شبكة بطاقات طويلة (masonry).
- **الترتيب من الأعلى:** `ds-appbar` ← (داخل اللعبة) `ds-now` ← `ds-tabs` ← اللوحة النشطة.
- **القوائم الطويلة** (اللاعبون، السجل، المجموعات، المواضيع) كل منها في تبويب مستقل، لا بجانب قائمة أخرى.
- **رموز QR** صغيرة (`ds-qr--sm`) وتُكبَّر بالضغط داخل `ds-sheet`.
- **النصوص القصيرة:** لا زر ولا بطاقة يلتفّ نصها على ثلاثة أسطر؛ بطاقات الألعاب في `ds-grid ds-grid--2` مع `ds-game-tile--fit`.
- **الجوالات الرفيعة:** المقاس الأساسي يتقلّص وحده تحت عرض 390px (خطوط ومسافات وأزرار)؛ اكتب المقاسات بالـ `rem`/`em` أو متغيّرات `--sp-*`/`--fs-*`، واختبر على 320px.
- **الألوان والثيم** تُضبط في الصفحة الرئيسية فقط (قبل اللعبة)؛ داخل اللعبة تُحرَّر الفرق فقط (الأسماء، نقل اللاعب، إخراجه).

---

## المكوّنات

| المكوّن | الأصناف |
|---|---|
| زر | `ds-btn` + `--primary` / `--success` / `--danger` / `--info` / `--grape` / `--team` / `--ghost` / `aria-pressed="true"` (مختار) · `--sm` / `--lg` / `--block` / `--icon` · `is-loading` + `ds-spinner` |
| الجرس الكبير | `ds-buzzer` (داخل `ds-team-a` / `ds-team-b`) |
| بطاقة | `ds-card` (+ `--stage` / `--team` / `--sm`) · `ds-card-title` |
| بطاقة لعبة | `ds-game-tile` (+ `--coral` / `--sky` / `--mint` / `--grape` / `--sm` / `--fit`) · `-art` · `-name` · `-tag` · `ds-game-row` (صف بأعمدة متساوية وبطاقات بارتفاع واحد، `--cols` لعددها: قائمة الألعاب على التلفاز؛ `ds-game-row--dense` لبطاقات أقصر حين تصير صفّين) |
| الفريق والنتيجة | `ds-team` (+ `--stack` / `is-turn` / `is-waiting`) · `ds-score` (+ `bump()`) · `ds-dots` / `ds-dot` |
| شارات ورقائق | `ds-pill` (+ `--team` / `--dark` / `--sun` / `--sky` / `--coral` / `--mint` / `--lg`) · `ds-chip` (+ `--right` / `--skip` / `--pass` / `--foul` / `--forbidden`) |
| لاعب | `ds-player` · `ds-avatar` |
| صف تصويت | `ds-vote` (+ `--right` / `--wrong` / `--skip` / `--waiting`) · `-arrow` / `-empty` / `-mark` · `ds-dock-space` تحت المحتوى عند وجود `ds-dock` |
| العدّاد | `ds-ring` (+ `--sm`، و`ring()`) · `ds-timebar` (`--p`) |
| لافتة / رسالة | `ds-banner` (+ `--success` / `--danger` / `--info` / `--team` / `--sm`، و`-text` / `-sub`) · `toast()` |
| قالب الحكم | `ds-col` (عمود واحد) · `ds-appbar` (+ `-title` / `-tools`) · `ds-tabs` / `ds-tab` (`aria-selected`) / `ds-tab-panel` · `ds-section` (+ `-head` / `-title`) · `ds-now` (+ `--info` / `--success` / `--danger` / `--team`، و`-status` / `-body` / `-actions`) · `ds-sheet` (مع `ds-modal`) · `ds-qr--sm` |
| جداول | `ds-table` (داخل `ds-table-wrap`) · `ds-textarea` · `ds-input--sm` / `ds-select--sm` · `ds-select.is-warn` / `.is-manual` · `ds-input.is-warn` · `ds-slots` (خانات متعدّدة في خلية) |
| قوائم | `ds-list` / `ds-list-item` · `ds-collapse` (بطاقة قابلة للطيّ) · `ds-kbd` · `ds-swatch` / `ds-swatches` · `ds-card--preview` · `ds-text--soft` |
| حقول | `ds-field` · `ds-label` · `ds-input` (+ `--num`) · `ds-select` · `ds-color` · `ds-hint` · `ds-switch` · `ds-seg` (+ `segmented()`) · `ds-stepper` |
| أيقونات | `ds-icon` · `ds-badge-icon` (+ `--lg`) |
| رمز QR وروابطه | `ds-qr` (+ `is-pending`) · `ds-qr-frame` (+ `is-link`: يُنقر ليفتح) · `ds-qr-wait` · `button.ds-pill` (رقاقة تُنقر) · `ds-url` (رابط LTR) · `ds-offscreen` · `ds-card.is-compact` · `ds-code` (رمز التحقق) |
| نافذة | `ds-modal` (+ `is-open`) · `ds-dock` (زر عائم أسفل الشاشة) |
| نص | `ds-text` (+ `--dim`) · `ds-word` (الكلمة الكبيرة) |
| شاشات | `ds-title` (+ `--sm` / `--xs`) · `ds-winner` · `ds-trophy` · `ds-rules` / `ds-rule` (+ `--foul`) · `ds-pager` · `ds-tvbody` (جسم متوسّط تحت ترويسة `ds-tvlayer--rows`) |
| الرسم (خربشة) | `ds-canvas` (ورقة ٤:٣، و`-note` فوقها، و`--dots` ورقة الرسّام المنقّطة) · `ds-tools` / `ds-tool` (`aria-pressed`) · `ds-nib` (`--d` حجم النقطة) · `ds-toolpop` (قائمة تطفو فوق الأدوات) · `ds-inks` / `ds-ink` (`--sw: var(--draw-1…11)`، من `DRAW_COLORS` في محرك الثيم) · `ds-ink--custom` (+ `has-color`) · `ds-shade` / `ds-shade-dot` / `ds-hue` (منتقي اللون، `colorPicker()` من `draw-ui.js`) · `ds-canvas-reset` + `is-pan` / `is-panning` (زوم الورقة وحدها، `zoomable()`) · `ds-brushring` (حدود الممحاة، `brushRing()`) · `ds-letters` / `ds-letters-word` / `ds-letterbox` (+ `is-open`) · `ds-pick` (+ `--medium` / `--hard`، و`-word` / `-meta` / `-points`) · `ds-phone--draw` · `ds-tvdraw` / `ds-tvdraw-side` |
| لوحة التلفاز | `ds-tvboard` (SVG) · `ds-tvcell` (+ `is-a` / `is-b` / `is-selected` / `is-claim` / `is-in` / `is-win`) · `-path` / `-text` / `-shine` / `-ripple` · `ds-tvbg-left` / `ds-tvbg-right` / `ds-tvgoal` |
| بطاقات الأجوبة | `ds-options` (+ `--list` للجوال، وعمودان `is-grid` فوق ٦؛ `layoutOptions()`: ٥ كحد أقصى في الصف) · `ds-fit` (محتوى شاشة التلفاز، `fitInside()` يضمن اتساعه) · `ds-option-slot` · `ds-option` (+ `aria-pressed` / `is-picked` / `is-right` / `is-fake` / `is-trap` / `is-dim`) · `-text` / `-by` / `-voters` / `-points` |
| لوحة الترتيب | `ds-rank` (+ `--sm` للجوال؛ تُملأ بـ `rankBoard()`) · `ds-rank-row` (+ `is-first` / `is-me`) · `countUp()` · `reorder()` |
| حالة اللاعب | `playerChip()` و`avatar()` من `ds.js` · `ds-player` (+ `--sm` / `is-done` / `is-waiting`) |
| السؤال المضاعف | `ds-qpanel` (+ `--center` / `is-double`) · `ds-x2` (+ `--lg`) |
| حروف مع حسين | `ds-hex` (+ `is-selected` / `is-a` / `is-b` / `is-claim` / `is-win`) · `ds-board` · `ds-letter-badge` (+ `--sm`) · `ds-qpanel` (+ `--sm` للجوال) · `ds-answer` (+ `--team` / `--dark` / `--sun` / `--sky`، و`-label`) · `ds-steps` / `ds-step` · `ds-hexkeys` |

---

## الحركة

- **`transform` و`opacity` فقط.** لا تُحرَّك المقاسات ولا المواضع، ولا `transition: all`.
- **ثلاث سرعات:**
  - `--dur-1` (120ms): ضغط.
  - `--dur-2` (220ms): انتقال.
  - `--dur-3` (420ms): دخول.
- **منحنيان:** `--ease-pop` (ارتداد مرن، كرتوني) و`--ease-out` (هادئ).
- **حركات جاهزة:**
  - تُضاف كصنف عبر `replay()`: `ds-pop-in` و`ds-rise-in` و`ds-shake` و`ds-wiggle` و`ds-squash` و`ds-flip-in` و`ds-float` و`ds-glow-turn`.
  - تبديل الصفحات: `ds-swap-out` على القديمة ثم `ds-swap-in` على الجديدة.
  - للتتابع: `style="--i: n"`.
- **تقليل الحركة:** كل الحركات تتوقّف تلقائياً إن طلب الجهاز «تقليل الحركة».

---

## سهولة الاستعمال

- **التركيز:** كل عنصر تفاعلي له حلقة تركيز ظاهرة فوراً (`--focus`).
- **التباين:** لون النص فوق أي لون يختاره المحرّك تلقائياً (`--x-ink`).
- **الاتجاه:** الصفحات `dir="rtl"`، وتُستعمل الخصائص المنطقية (`inset-inline` و`padding-inline`…). اللمعات وحدها ثابتة أعلى اليسار، لأن مصدر الضوء ثابت.

---

## الفحص

```
npm run ds:check
```

يفحص كل ملفات الواجهة، وهو جزء من `scripts/test-game.mjs`، فيفشل الاختبار عند أي مخالفة.
