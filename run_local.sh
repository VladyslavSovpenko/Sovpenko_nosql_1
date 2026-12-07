#!/usr/bin/env bash
# Локальний прогін: MongoDB 8.0 у Docker + усі скрипти. Логи -> logs/
set -u
cd "$(dirname "$0")"
mkdir -p logs
exec > >(tee logs/run.log) 2>&1

echo "== 1. MongoDB у Docker =="
docker rm -f nosql_hw1 >/dev/null 2>&1
docker run -d --name nosql_hw1 -p 27017:27017 -v "$PWD":/work mongo:8.0 || exit 1
for i in $(seq 1 30); do docker exec nosql_hw1 mongosh --quiet --eval 'db.runCommand({ping:1}).ok' >/dev/null 2>&1 && break; sleep 2; done
echo "MongoDB готова"

echo "== 2. Датасет =="
if [ ! -s dataset.csv ]; then
  curl -L --fail -o dataset.csv https://huggingface.co/datasets/maharshipandya/spotify-tracks-dataset/resolve/main/dataset.csv || exit 1
fi
wc -l dataset.csv

echo "== 3. Python-оточення =="
[ -f .env ] || echo "MONGO_URI=mongodb://localhost:27017/" > .env
python3 -m venv .venv && . .venv/bin/activate
pip install -q -r requirements.txt || pip install -q pymongo python-dotenv tqdm pandas
python --version

echo "== 4. 01_load_data.py =="
MONGO_URI=mongodb://localhost:27017/ python scripts/01_load_data.py 2>&1 | grep -v '%|' > logs/01_load.log; tail -5 logs/01_load.log

echo "== 5. 02_transform.js =="
docker exec nosql_hw1 mongosh --quiet --file /work/scripts/02_transform.js > logs/02_transform.log 2>&1; tail -40 logs/02_transform.log

echo "== 6. part2 =="
docker exec nosql_hw1 mongosh --quiet --file /work/queries/part2_queries.js > logs/part2.log 2>&1; wc -l logs/part2.log

echo "== 7. part3 =="
docker exec nosql_hw1 mongosh --quiet --file /work/queries/part3_indexes.js > logs/part3.log 2>&1; cat logs/part3.log

echo "== ГОТОВО =="
