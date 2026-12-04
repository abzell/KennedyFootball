-- Audit log of teacher corrections to a locked week's results (week_score).
CREATE TABLE IF NOT EXISTS score_correction (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  week_id INTEGER NOT NULL,
  team_id INTEGER NOT NULL,
  before_json TEXT NOT NULL,
  after_json TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_score_correction_week ON score_correction(week_id);
