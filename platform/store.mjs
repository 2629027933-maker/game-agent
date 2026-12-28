import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

export function openStore(file) {
  if (file !== ":memory:") mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec("PRAGMA busy_timeout = 2500");
  db.exec(`
    CREATE TABLE IF NOT EXISTS game_snapshot (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      generation INTEGER NOT NULL,
      payload TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS game_event (
      id INTEGER PRIMARY KEY,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      kind TEXT NOT NULL,
      payload TEXT NOT NULL
    );
  `);
  const read = db.prepare("SELECT generation, payload FROM game_snapshot WHERE id = 1");
  const recent = db.prepare("SELECT payload FROM game_event ORDER BY id DESC LIMIT 30");
  const counts = db.prepare("SELECT kind, COUNT(*) AS total FROM game_event GROUP BY kind");
  const add = db.prepare("INSERT INTO game_event (kind, payload) VALUES (?, ?)");
  const insert = db.prepare("INSERT OR IGNORE INTO game_snapshot (id, generation, payload) VALUES (1, 1, ?)");
  const update = db.prepare("UPDATE game_snapshot SET generation = generation + 1, payload = ? WHERE id = 1 AND generation = ?");

  return {
    load() {
      const row = read.get();
      if (!row) return null;
      return { generation: row.generation, snapshot: JSON.parse(row.payload), events: recent.all().reverse().map(item => JSON.parse(item.payload)) };
    },
    summary() {
      return Object.fromEntries(counts.all().map(row => [row.kind, row.total]));
    },
    save(generation, snapshot, events) {
      db.exec("BEGIN IMMEDIATE");
      try {
        const payload = JSON.stringify(snapshot);
        const result = generation === 0 ? insert.run(payload) : update.run(payload, generation);
        if (result.changes !== 1) {
          db.exec("ROLLBACK");
          return null;
        }
        for (const event of events) add.run(event.kind, JSON.stringify(event));
        db.exec("COMMIT");
        return generation + 1;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
    close() { db.close(); },
  };
}
