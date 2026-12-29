-- 不保留帳號、原句、回覆、票證或個人年齡資料。
CREATE TABLE IF NOT EXISTS agent_safety_events (
  id TEXT PRIMARY KEY,
  rule_id TEXT NOT NULL CHECK (rule_id IN ('self_harm','emergency','red_flag','youth_finger','injury','weight_guard','campus','medical_claims_guard','gear_safety_guard','rope_procedure_guard')),
  action TEXT NOT NULL CHECK (action IN ('emergency','see_doctor','info')),
  overridden INTEGER NOT NULL DEFAULT 0 CHECK (overridden IN (0,1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_agent_safety_events_created ON agent_safety_events(created_at,rule_id);
