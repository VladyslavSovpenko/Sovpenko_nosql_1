// queries/part3_indexes.js
// Частина 3 — індекси та оптимізація (додатковий блок)
// Запуск: mongosh "ВАШ_URI" --file queries/part3_indexes.js

db = db.getSiblingDB("spotify");

// Короткий підсумок explain("executionStats"), щоб порівняти "до" і "після"
function summary(label, explainResult) {
  const plan = explainResult.queryPlanner.winningPlan;
  const stats = explainResult.executionStats;

  // Збираємо назви стадій плану зверху вниз (FETCH -> IXSCAN, SORT -> COLLSCAN, ...)
  const stages = [];
  let indexName = null;
  let node = plan.queryPlan || plan; // у нових версіях план лежить у queryPlan
  while (node) {
    stages.push(node.stage);
    if (node.indexName) indexName = node.indexName;
    node = node.inputStage || (node.inputStages && node.inputStages[0]);
  }

  print(`\n--- ${label} ---`);
  printjson({
    stages: stages.join(" -> "),
    indexName: indexName,
    nReturned: stats.nReturned,
    totalKeysExamined: stats.totalKeysExamined,
    totalDocsExamined: stats.totalDocsExamined,
    executionTimeMillis: stats.executionTimeMillis
  });
}

// Для ідемпотентного запуску прибираємо всі індекси, крім _id
db.tracks.dropIndexes();

// =====================================================================
// Завдання 1. Аналіз запиту та індексація
// =====================================================================
const popFilter = {
  track_genre: "pop",
  "audio_features.danceability": { $gte: 0.7 }
};
const popSort = { popularity: -1 };

// 1.1 План без індексів: очікуємо COLLSCAN + SORT у пам'яті
summary(
  "Завдання 1 — ДО індексу",
  db.tracks.find(popFilter).sort(popSort).explain("executionStats")
);

// 1.2 Складений індекс за правилом ESR (Equality -> Sort -> Range):
//   track_genre               — точний збіг (Equality)
//   popularity                — сортування (Sort), напрям як у запиті
//   audio_features.danceability — діапазон (Range)
db.tracks.createIndex(
  { track_genre: 1, popularity: -1, "audio_features.danceability": 1 },
  { name: "genre_popularity_danceability" }
);

// 1.3 План після індексу: очікуємо IXSCAN без стадії SORT
summary(
  "Завдання 1 — ПІСЛЯ індексу",
  db.tracks.find(popFilter).sort(popSort).explain("executionStats")
);

// =====================================================================
// Завдання 2. Індекс для пошуку музики для роботи
// explicit, audio_features.instrumentalness, audio_features.speechiness
// =====================================================================
const workFilter = {
  explicit: false,
  "audio_features.instrumentalness": { $gt: 0.5 },
  "audio_features.speechiness": { $lt: 0.1 }
};

summary(
  "Завдання 2 — ДО індексу",
  db.tracks.find(workFilter).explain("executionStats")
);

// explicit — рівність, тому йде першим.
// Далі два діапазони: першим ставимо більш селективний instrumentalness > 0.5
// (під нього потрапляє менша частина треків, ніж під speechiness < 0.1),
// тож індекс швидше відсікає зайві ключі.
db.tracks.createIndex(
  {
    explicit: 1,
    "audio_features.instrumentalness": 1,
    "audio_features.speechiness": 1
  },
  { name: "explicit_instrumentalness_speechiness" }
);

summary(
  "Завдання 2 — ПІСЛЯ індексу",
  db.tracks.find(workFilter).explain("executionStats")
);

// =====================================================================
// Завдання 3. Покривний запит (факультативно)
// Індекс із завдання 1 вже існує
// =====================================================================
const coveredFilter = { track_genre: "pop", popularity: { $gte: 70 } };

// Запит як у завданні: повертає документ повністю -> НЕ покривний (є FETCH)
summary(
  "Завдання 3 — запит як є (без проєкції)",
  db.tracks.find(coveredFilter).explain("executionStats")
);

// Для порівняння: з проєкцією лише на поля індексу та без _id запит стає покривним
// (PROJECTION_COVERED -> IXSCAN, totalDocsExamined = 0)
summary(
  "Завдання 3 — з проєкцією на поля індексу",
  db.tracks
    .find(coveredFilter, { _id: 0, track_genre: 1, popularity: 1 })
    .explain("executionStats")
);
