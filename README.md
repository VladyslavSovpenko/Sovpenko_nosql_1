# Sovpenko_nosql_1 — аналітична платформа для музичного стрімінгового сервісу

Домашнє завдання 1 з дисципліни NoSQL and Vector Databases. Датасет [Spotify Tracks Dataset](https://www.kaggle.com/datasets/maharshipandya/-spotify-tracks-dataset) (~114 000 треків) завантажується в MongoDB Atlas і перетворюється на документоорієнтовану схему. Поверх неї написано аналітичні запити, а також підібрано індекси й перевірено їх через `explain()`.

## Структура репозиторію

```
.
├── .env                  # рядок підключення (не комітиться)
├── .env.example          # шаблон для .env
├── .gitignore
├── requirements.txt
├── scripts/
│   ├── 01_load_data.py   # завантаження CSV → tracks_raw
│   └── 02_transform.js   # агрегація tracks_raw → tracks (MQL)
├── queries/
│   ├── part2_queries.js  # запити частини 2
│   └── part3_indexes.js  # індекси частини 3
├── run_local.sh          # прогін усього проєкту з MongoDB у Docker
├── logs/                 # вивід скриптів (генерується run_local.sh)
├── screenshots/          # місце для скріншотів з Atlas / термінала
└── README.md
```

## Налаштування оточення та запуск

**Потрібно:** Python 3.11+, [mongosh](https://www.mongodb.com/try/download/shell), акаунт MongoDB Atlas (кластер M0), акаунт Kaggle.

1. **Кластер Atlas.** Створити кластер M0 (AWS, найближчий регіон). У Database Access додати користувача, у Network Access дозволити свій IP. Рядок підключення взяти в Connect → Drivers.
2. **Залежності:**
   ```bash
   python -m venv .venv && source .venv/bin/activate
   pip install -r requirements.txt
   ```
3. **`.env`:**
   ```bash
   cp .env.example .env
   # вписати свій MONGO_URI
   ```
4. **Датасет.** Покласти `dataset.csv` у корінь проєкту. Можна завантажити вручну з Kaggle або через CLI (потрібен `~/.kaggle/kaggle.json`):
   ```bash
   kaggle datasets download -d maharshipandya/-spotify-tracks-dataset --unzip
   ```
5. **Запуск скриптів по черзі:**
   ```bash
   python scripts/01_load_data.py                              # CSV → spotify.tracks_raw
   mongosh "$MONGO_URI" --file scripts/02_transform.js          # tracks_raw → tracks
   mongosh "$MONGO_URI" --file queries/part2_queries.js         # частина 2
   mongosh "$MONGO_URI" --file queries/part3_indexes.js         # частина 3 (індекси)
   ```
   Кожен скрипт ідемпотентний: перед роботою він видаляє колекцію або індекси, які створює, тож його можна запускати повторно.

**Альтернатива без Atlas.** `run_local.sh` піднімає MongoDB 8.0 у Docker, завантажує датасет, ставить залежності й по черзі запускає всі скрипти. Вивід кожного кроку зберігається в `logs/`:
```bash
bash run_local.sh
```

## Частина 1 — схема даних

У CSV 114 000 рядків. Один рядок без виконавця й назви відкидається, тому в `tracks_raw`, а після трансформації і в `tracks`, лежить **113 999** документів. Приклад документа:

```json
{
  "_id": { "$oid": "6b1682c2ce1bcd15683c3640" },
  "track_id": "5SuOikwiRyPMVoIQDJUgSV",
  "track_name": "Comedy",
  "album_name": "Comedy",
  "artists": ["Gen Hoshino"],
  "explicit": false,
  "popularity": 73,
  "popularity_tier": "high",
  "duration_ms": 230666,
  "duration_sec": 230.7,
  "track_genre": "acoustic",
  "audio_features": {
    "danceability": 0.676,
    "energy": 0.461,
    "loudness": -6.746,
    "speechiness": 0.143,
    "acousticness": 0.0322,
    "instrumentalness": 0.00000101,
    "liveness": 0.358,
    "valence": 0.715,
    "tempo": 87.917,
    "key": 1,
    "mode": 0,
    "time_signature": 4
  }
}
```

| Поле | Тип | Опис |
| --- | --- | --- |
| `track_id` | string | ID треку в Spotify. Один трек може повторюватися в кількох жанрах |
| `track_name`, `album_name` | string | Назва треку й альбому |
| `artists` | array of string | Виконавці: рядок `"A;B"` розбитий на масив, пробіли обрізані |
| `explicit` | bool | Чи є explicit-контент |
| `popularity` | int 0–100 | Популярність |
| `popularity_tier` | string | `high` (≥ 70), `medium` (40–69), `low` (< 40) |
| `duration_ms`, `duration_sec` | int, double | Тривалість у мс і в секундах (1 знак після коми) |
| `track_genre` | string | Жанр |
| `audio_features` | object | Усі аудіохарактеристики треку |

### Чому аудіохарактеристики винесені в `audio_features`

У сирому `tracks_raw` документ має понад 20 полів на одному рівні, і назва альбому стоїть упереміш із `speechiness` та `liveness`. Але дванадцять із них описують одне й те саме: як звучить трек. Тому я розглядаю їх як одну сутність — «звуковий профіль». У `tracks` метадані (`track_name`, `artists`, `popularity`, `track_genre`) лишилися зверху, а профіль переїхав в `audio_features`.

Що це дало на практиці в цій роботі:
- У запитах одразу видно, з якою групою полів працюєш. У завданнях 1 і 4 частини 2 усі умови по звуку мають префікс `audio_features.`, а умови по метаданих (`duration_ms`, `explicit`) — ні.
- Профіль можна взяти цілком однією проєкцією `{ audio_features: 1 }`. Це зручно, якщо поверх бази колись з'явиться рекомендаційна модель: їй потрібен саме вектор фіч, а не назва альбому.
- Нову фічу (наприклад, `loudness_normalized`) можна додати всередину об'єкта, і решта схеми цього не помітить.

**Коли вкладення вигідне.** Коли дані мають зв'язок 1:1 з документом, читаються разом із ним і мають обмежений розмір. `audio_features` підходить під усі три пункти: у треку рівно один профіль, без треку він не має сенсу, і в ньому завжди 12 чисел.

**Коли вкладення шкодить:**
- Якщо всередині необмежено росте масив. Наприклад, якби ми вкладали в трек історію прослуховувань, документ дійшов би до ліміту 16 МБ, а кожне оновлення переписувало б великий документ.
- Якщо ті самі дані повторюються в багатьох документах і змінюються. Профіль артиста (країна, кількість підписників) не варто вкладати в кожен трек: змінився профіль — оновлюй тисячі копій. Таке краще тримати в окремій колекції `artists` і підтягувати через `$lookup`.
- Шляхи стають довшими. Їх треба писати в лапках (`"audio_features.tempo"`) у фільтрах, індексах і `$group`, і помилитися в назві вкладеного поля легше: такий запит не впаде, а просто нічого не знайде.

### Чому виконавці зберігаються масивом

У CSV виконавці записані одним рядком через крапку з комою, наприклад `"Rauw Alejandro;Lyanno;Brray"` (трек LOKERA із завдання 1). Для бази це просто текст. Щоб знайти всі треки Lyanno, довелося б писати регулярний вираз і стежити, щоб він не спіймав схоже ім'я. До того ж індекс для такого пошуку майже не допомагає.

Після `$split` + `$trim` поле `artists` стало масивом `["Rauw Alejandro", "Lyanno", "Brray"]`, і простіше стало ось що:
- Пошук треків артиста — це звичайна рівність `{ artists: "Lyanno" }`. MongoDB сама перевіряє кожен елемент масиву.
- Індекс по `artists` буде multikey: у кожного виконавця свій ключ, тож пошук за артистом іде через індекс, а не перебором колекції.
- Аналітика по артистах. Завдання 2 частини 2 повністю тримається на `$unwind: "$artists"`: кожен трек розгортається в окремий рядок на кожного виконавця, і далі звичайний `$group`. З рядком довелося б розбивати його всередині кожного запиту.
- З'являються оператори масивів: `$all` (треки, де разом є Bad Bunny і Rauw Alejandro), `$size` (тільки колаборації з трьох виконавців), `$elemMatch`.

## Частина 2 — запити

Скрипт: [`queries/part2_queries.js`](queries/part2_queries.js).

### Завдання 1. Треки для вечірки

Фільтр по вкладених полях `audio_features.danceability > 0.7`, `audio_features.energy > 0.7` і діапазону `duration_ms` від 180 000 до 300 000. У виводі лише корисні поля, відсортовані за популярністю (топ-10), плюс загальна кількість через `countDocuments`.

**Результат:** знайдено **7 311** треків. Топ за популярністю:

| Трек | Виконавці | Жанр | Popularity | danceability / energy | Тривалість, с |
| --- | --- | --- | --- | --- | --- |
| Calm Down (with Selena Gomez) | Rema, Selena Gomez | pop | 92 | 0.801 / 0.806 | 239.3 |
| LOKERA | Rauw Alejandro, Lyanno, Brray | latin | 91 | 0.834 / 0.828 | 195.3 |
| LOKERA | Rauw Alejandro, Lyanno, Brray | latino | 91 | 0.834 / 0.828 | 195.3 |
| Party | Bad Bunny, Rauw Alejandro | reggaeton | 90 | 0.829 / 0.799 | 227.6 |

LOKERA трапляється двічі, бо в датасеті він належить до двох жанрів. Тобто 7 311 — це кількість документів, а унікальних треків серед них менше.

### Завдання 2. Виконавці, у яких усі треки популярні

Пайплайн: `$unwind` по `artists` → `$group` по парі (артист, `track_id`) → `$group` по артисту (`$sum`, `$min`, `$avg`) → `$match` (≥ 3 треки, мінімальна популярність ≥ 60) → `$round` середнього до 1 знака → сортування → `$limit: 20`.

У датасеті той самий `track_id` повторюється в різних жанрах (трек може бути одночасно в `pop` і `dance`). Без проміжного групування по (артист, `track_id`) такий трек рахувався б кілька разів, і артисти з одним-двома треками помилково проходили б поріг «≥ 3 треки». Тому спочатку прибираю дублікати, а потім рахую статистику.

**Результат (топ-20):**

| # | Виконавець | Треків | Мін. popularity | Сер. popularity |
| --- | --- | --- | --- | --- |
| 1 | Harry Styles | 3 | 89 | 92 |
| 2 | Olivia Rodrigo | 5 | 86 | 87.4 |
| 3 | IVE | 3 | 79 | 84 |
| 4 | Morgan Wallen | 3 | 81 | 83.3 |
| 5 | One Direction | 5 | 80 | 83 |
| 6 | Lil Nas X | 8 | 77 | 82.8 |
| 7 | Måneskin | 5 | 76 | 82.6 |
| 8 | TV Girl | 3 | 80 | 81.7 |
| 9 | Luke Combs | 3 | 79 | 80.3 |
| 10 | Mora | 6 | 69 | 80.3 |
| 11 | Maroon 5 | 3 | 70 | 79.7 |
| 12 | Mitski | 6 | 75 | 78.3 |
| 13 | Mark Ronson | 3 | 74 | 78.3 |
| 14 | LE SSERAFIM | 4 | 75 | 78 |
| 15 | Beach Bunny | 3 | 73 | 78 |
| 16 | Shubh | 5 | 69 | 77.8 |
| 17 | SZA | 4 | 65 | 77.8 |
| 18 | Jhay Cortez | 3 | 75 | 77.7 |
| 19 | Mother Mother | 3 | 76 | 77.3 |
| 20 | Tiago PZK | 4 | 72 | 77 |

Сортування йде за середньою популярністю (за спаданням). При рівності вище стоїть артист з більшою мінімальною популярністю.

### Завдання 3. Нетипові треки

1. `$group` по `track_genre` рахує `avg_tempo` (`$avg`) і `$stdDevPop` темпу.
2. `$addFields` рахує поріг `avg + 2 * stdDev`.
3. `$lookup` у ту саму колекцію `tracks` бере треки цього ж жанру (`localField`/`foreignField`), а в `pipeline` через `$expr` фільтрує ті, у кого темп вищий за поріг (передається через `let`).
4. Жанри без нетипових треків відкидаються. `avg_tempo` і `outlier_threshold` округлюються до 1 знака, але порівняння йде з неокругленим порогом.

**Результат:** нетипові треки є у **112** жанрах зі 114, усього **3 506** треків. Наприклад, для `acoustic` (збігається з прикладом у завданні):

```json
{
  "genre": "acoustic",
  "avg_tempo": 119,
  "outlier_threshold": 178.5,
  "outliers_count": 34,
  "outlier_tracks": [
    { "track_name": "Fast Car", "popularity": 61, "artists": ["Boyce Avenue", "Kina Grannis"], "audio_features": { "tempo": 204.961 } },
    { "track_name": "Running Up That Hill (A Deal With God) - Acoustic", "popularity": 51, "artists": ["Jonah Baker"], "audio_features": { "tempo": 203.816 } }
  ]
}
```

### Завдання 4. Треки для фонової роботи

Фільтр: `audio_features.loudness < -10`, `audio_features.speechiness < 0.1`, `audio_features.instrumentalness > 0.5`, `explicit: false`. Сортування за популярністю, топ-10 і загальна кількість.

**Результат:** знайдено **9 324** треки. Топ за популярністю:

| Трек | Виконавці | Жанр | Popularity | loudness | speechiness | instrumentalness |
| --- | --- | --- | --- | --- | --- | --- |
| everything i wanted | Billie Eilish | electro | 86 | -14.454 | 0.0994 | 0.657 |
| Clean White Noise - Loopable with no fade | White Noise Baby Sleep, White Noise for Babies | sleep | 85 | -28.46 | 0 | 1 |
| Experience | Ludovico Einaudi, Daniel Hope, I Virtuosi Italiani | ambient | 79 | -10.634 | 0.0376 | 0.961 |

## Частина 3 — індекси та оптимізація (додатковий блок)

Скрипт: [`queries/part3_indexes.js`](queries/part3_indexes.js). Для кожного запиту він виводить короткий підсумок `explain("executionStats")`: ланцюжок стадій, назву індексу, `nReturned`, `totalKeysExamined`, `totalDocsExamined` і `executionTimeMillis`.

### Завдання 1. `track_genre = "pop"`, `danceability ≥ 0.7`, сортування за `popularity`

Індекс за правилом ESR (Equality → Sort → Range):

```js
db.tracks.createIndex({ track_genre: 1, popularity: -1, "audio_features.danceability": 1 })
```

| | До індексу | Після індексу |
| --- | --- | --- |
| Стадії плану | `SORT -> COLLSCAN` | `FETCH -> IXSCAN` |
| `indexName` | — | `genre_popularity_danceability` |
| `totalDocsExamined` | 113 999 | 354 |
| `totalKeysExamined` | 0 | 412 |
| `nReturned` | 354 | 354 |
| `executionTimeMillis` | 26 | 1 |

**Що змінилося.** Без індексу MongoDB робить `COLLSCAN`: переглядає всі ~114 тис. документів, а потім сортує результат у пам'яті (стадія `SORT`). З індексом план стає `FETCH → IXSCAN`. Сервер одразу переходить до ключів `track_genre = "pop"`, які вже впорядковані за `popularity`, тому окрема стадія `SORT` зникає. Значення `danceability` перевіряються прямо в ключах індексу: переглянуто 412 ключів, а завантажено лише 354 документи, тобто рівно ті, що потрапили в результат.

**Як зрозуміти, що індекс використовується:**
- у `winningPlan` є стадія `IXSCAN` з `indexName: "genre_popularity_danceability"`, а `COLLSCAN` немає;
- немає стадії `SORT`, тобто порядок дає сам індекс;
- `totalDocsExamined` дорівнює або близький до `nReturned` і в рази менший за розмір колекції.

Вивід отримано локально на MongoDB 8.0 у Docker (`run_local.sh`), повний лог у `logs/part3.log`.

### Завдання 2. Індекс для пошуку музики для роботи

```js
db.tracks.createIndex({
  explicit: 1,
  "audio_features.instrumentalness": 1,
  "audio_features.speechiness": 1
})
```

`explicit` перевіряється на рівність, тому стоїть першим. Обидва аудіополя — діапазони. Першим із них іде `instrumentalness > 0.5`, бо ця умова відсікає більшість треків. А `speechiness < 0.1` підходить переважній частині датасету, тож як перше діапазонне поле майже нічого не звужувала б.

| | До індексу | Після індексу |
| --- | --- | --- |
| Стадії плану | `COLLSCAN` | `FETCH -> IXSCAN` |
| `indexName` | — | `explicit_instrumentalness_speechiness` |
| `totalDocsExamined` | 113 999 | 16 141 |
| `totalKeysExamined` | 0 | 16 602 |
| `nReturned` | 16 141 | 16 141 |
| `executionTimeMillis` | 48 | 13 |

Індекс використовується: у плані `IXSCAN` з потрібним `indexName`, а документів прочитано рівно стільки, скільки повернуто. Виграш тут менший, ніж у завданні 1: запит повертає ~14% колекції, тому стадія `FETCH` усе одно читає багато документів.

### Завдання 3. Чи є запит покривним (covered query)?

```js
db.tracks.find({ track_genre: "pop", popularity: { $gte: 70 } })
```

**Ні, запит не покривний.** Покривний запит — це той, на який MongoDB відповідає лише з ключів індексу, не читаючи самих документів (`totalDocsExamined: 0`, у плані немає `FETCH`). Для цього мають виконуватися дві умови:
1. Усі поля фільтра входять в індекс. Тут це виконано: `track_genre` і `popularity` — перші два поля індексу `genre_popularity_danceability`, тож індекс для фільтра використовується (`IXSCAN`).
2. Усі поля, які повертає запит, теж є в індексі. Тут ні: запит без проєкції повертає документ повністю, а `track_name`, `artists`, `audio_features` та інших полів в індексі немає. До того ж за замовчуванням повертається `_id`, якого в цьому індексі теж немає.

Це підтверджує `explain()`: план `FETCH -> IXSCAN`, `nReturned: 317`, `totalDocsExamined: 317`.

Запит стане покривним, якщо обмежити проєкцію полями індексу й прибрати `_id`:

```js
db.tracks.find(
  { track_genre: "pop", popularity: { $gte: 70 } },
  { _id: 0, track_genre: 1, popularity: 1 }
)
```

Тоді план стає `PROJECTION_COVERED -> IXSCAN` з `totalKeysExamined: 317` і `totalDocsExamined: 0`. Скрипт частини 3 виводить обидва варіанти для порівняння.
