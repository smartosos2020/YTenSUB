-- Strongly consistent fixed-window counters for login code sends and login attempts.
-- KV is eventually consistent across locations, so it cannot enforce these limits reliably.
CREATE TABLE IF NOT EXISTS rate_limits (
  key TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  count INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_rate_limits_window_start ON rate_limits (window_start);
