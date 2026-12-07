// queries/part2_queries.js
// Частина 2 — запити до колекції spotify.tracks
// Запуск: mongosh "ВАШ_URI" --file queries/part2_queries.js

db = db.getSiblingDB("spotify");

// =====================================================================
// Завдання 1. Треки для вечірки
// danceability > 0.7, energy > 0.7, тривалість 3–5 хв (180000–300000 мс)
// =====================================================================
const partyFilter = {
  "audio_features.danceability": { $gt: 0.7 },
  "audio_features.energy": { $gt: 0.7 },
  duration_ms: { $gte: 180000, $lte: 300000 }
};

print("\n=== Завдання 1. Треки для вечірки ===");
print("Знайдено треків: " + db.tracks.countDocuments(partyFilter));
printjson(
  db.tracks
    .find(partyFilter, {
      _id: 0,
      track_name: 1,
      artists: 1,
      track_genre: 1,
      popularity: 1,
      duration_sec: 1,
      "audio_features.danceability": 1,
      "audio_features.energy": 1
    })
    .sort({ popularity: -1 })
    .limit(10)
    .toArray()
);

// =====================================================================
// Завдання 2. Виконавці, у яких усі треки популярні
// >= 3 треки, мінімальна популярність >= 60; топ-20
// =====================================================================
// Один і той самий трек (track_id) у датасеті повторюється в кількох жанрах,
// тому спочатку прибираємо дублікати пари (артист, track_id), інакше
// кількість треків артиста буде завищена.
print("\n=== Завдання 2. Виконавці, у яких усі треки популярні ===");
printjson(
  db.tracks
    .aggregate([
      { $unwind: "$artists" },
      {
        $group: {
          _id: { artist: "$artists", track_id: "$track_id" },
          popularity: { $max: "$popularity" }
        }
      },
      {
        $group: {
          _id: "$_id.artist",
          tracks_count: { $sum: 1 },
          min_popularity: { $min: "$popularity" },
          avg_popularity: { $avg: "$popularity" }
        }
      },
      { $match: { tracks_count: { $gte: 3 }, min_popularity: { $gte: 60 } } },
      {
        $project: {
          _id: 0,
          artist: "$_id",
          tracks_count: 1,
          min_popularity: 1,
          avg_popularity: { $round: ["$avg_popularity", 1] }
        }
      },
      { $sort: { avg_popularity: -1, min_popularity: -1, tracks_count: -1 } },
      { $limit: 20 }
    ])
    .toArray()
);

// =====================================================================
// Завдання 3. Нетипові треки
// tempo треку > mean(tempo жанру) + 2 * stdDevPop(tempo жанру)
// =====================================================================
print("\n=== Завдання 3. Нетипові треки ===");
const outliers = db.tracks
  .aggregate([
    // 1) Статистика темпу по кожному жанру
    {
      $group: {
        _id: "$track_genre",
        avg_tempo: { $avg: "$audio_features.tempo" },
        std_tempo: { $stdDevPop: "$audio_features.tempo" }
      }
    },
    {
      $addFields: {
        threshold: { $add: ["$avg_tempo", { $multiply: [2, "$std_tempo"] }] }
      }
    },
    // 2) Підтягуємо треки свого жанру, темп яких вище порогу
    {
      $lookup: {
        from: "tracks",
        localField: "_id",
        foreignField: "track_genre",
        let: { thr: "$threshold" },
        pipeline: [
          { $match: { $expr: { $gt: ["$audio_features.tempo", "$$thr"] } } },
          { $sort: { "audio_features.tempo": -1 } },
          {
            $project: {
              track_name: 1,
              popularity: 1,
              artists: 1,
              "audio_features.tempo": 1
            }
          }
        ],
        as: "outlier_tracks"
      }
    },
    // 3) Лишаємо тільки жанри, де є нетипові треки
    { $match: { "outlier_tracks.0": { $exists: true } } },
    {
      $project: {
        _id: 0,
        genre: "$_id",
        avg_tempo: { $round: ["$avg_tempo", 1] },
        outlier_threshold: { $round: ["$threshold", 1] },
        outliers_count: { $size: "$outlier_tracks" },
        outlier_tracks: 1
      }
    },
    { $sort: { genre: 1 } }
  ])
  .toArray();

print("Жанрів із нетиповими треками: " + outliers.length);
print(
  "Нетипових треків усього: " +
    outliers.reduce((sum, g) => sum + g.outliers_count, 0)
);
printjson(outliers.slice(0, 3));

// =====================================================================
// Завдання 4. Треки для фонової роботи
// loudness < -10, speechiness < 0.1, instrumentalness > 0.5, explicit = false
// =====================================================================
const workFilter = {
  "audio_features.loudness": { $lt: -10 },
  "audio_features.speechiness": { $lt: 0.1 },
  "audio_features.instrumentalness": { $gt: 0.5 },
  explicit: false
};

print("\n=== Завдання 4. Треки для фонової роботи ===");
print("Знайдено треків: " + db.tracks.countDocuments(workFilter));
printjson(
  db.tracks
    .find(workFilter, {
      _id: 0,
      track_name: 1,
      artists: 1,
      track_genre: 1,
      popularity: 1,
      "audio_features.loudness": 1,
      "audio_features.speechiness": 1,
      "audio_features.instrumentalness": 1
    })
    .sort({ popularity: -1 })
    .limit(10)
    .toArray()
);
