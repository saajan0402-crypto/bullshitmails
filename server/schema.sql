-- BullShitJobs 会社用サーバー（BullShitTimecards / BullShitProjects）のデータベース（Cloudflare D1）
-- 何度流しても壊れないように IF NOT EXISTS で作る

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL DEFAULT 'member',        -- admin / member
  hire_date TEXT,                              -- 入社日 YYYY-MM-DD（有給の自動付与に使う）
  weekly_days REAL NOT NULL DEFAULT 5,         -- 週の所定労働日数（比例付与の判定）
  weekly_hours REAL NOT NULL DEFAULT 40,       -- 週の所定労働時間
  daily_hours REAL,                            -- 1日の標準労働時間（空なら会社の設定）
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

-- 端末ごとの合言葉（中身は SHA-256 だけ保存）
CREATE TABLE IF NOT EXISTS devices (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  last_seen TEXT,
  revoked INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS devices_user ON devices(user_id);

-- 招待コード（1回だけ・7日間有効。中身は SHA-256 だけ保存）
CREATE TABLE IF NOT EXISTS invites (
  code_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  created_by TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT
);

CREATE TABLE IF NOT EXISTS settings (
  k TEXT PRIMARY KEY,
  v TEXT NOT NULL
);

-- 1人1日1行。出勤・退勤・休憩（JSON）。日をまたぐ勤務は出勤した日の行に入れる
CREATE TABLE IF NOT EXISTS days (
  user_id TEXT NOT NULL,
  date TEXT NOT NULL,
  clock_in TEXT,
  clock_out TEXT,
  breaks TEXT NOT NULL DEFAULT '[]',
  note TEXT NOT NULL DEFAULT '',
  updated_by TEXT,
  updated_at TEXT,
  manual INTEGER NOT NULL DEFAULT 0,           -- 手で直した日（本人・管理者）
  PRIMARY KEY (user_id, date)
);

CREATE TABLE IF NOT EXISTS leaves (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  date TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'paid',           -- paid（有給） / special（特別休暇）
  unit TEXT NOT NULL DEFAULT 'full',           -- full / am / pm / hour
  hours REAL,
  request_id TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS leaves_user_date ON leaves(user_id, date);

CREATE TABLE IF NOT EXISTS grants (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  grant_date TEXT NOT NULL,
  days REAL NOT NULL,
  source TEXT NOT NULL DEFAULT 'manual',       -- auto（法定の自動付与） / manual
  note TEXT NOT NULL DEFAULT '',
  deleted INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS grants_auto ON grants(user_id, grant_date) WHERE source = 'auto';

-- 申請（打刻の修正・休暇）
CREATE TABLE IF NOT EXISTS requests (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  type TEXT NOT NULL,                          -- fix / leave
  date TEXT NOT NULL,
  payload TEXT NOT NULL DEFAULT '{}',
  reason TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending',      -- pending / approved / rejected / cancelled
  decided_by TEXT,
  decided_at TEXT,
  comment TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS requests_status ON requests(status, created_at);

-- 変更の記録（誰がいつ何を変えたか）
CREATE TABLE IF NOT EXISTS audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_id TEXT,
  target_user TEXT,
  date TEXT,
  action TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '{}',
  at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS audit_target ON audit(target_user, at);

-- 案件（中身は JSON。rev で先祖返りを防ぐ）
CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  data TEXT NOT NULL,
  rev INTEGER NOT NULL DEFAULT 1,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_by TEXT,
  updated_at TEXT NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0
);

-- 案件ごとの細かな原価・売上のメモ（食材・スパイスの仕入れなど）。月別の損益に足し込む
CREATE TABLE IF NOT EXISTS project_entries (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  date TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'cost',           -- cost / revenue
  item TEXT NOT NULL DEFAULT '',
  amount INTEGER NOT NULL DEFAULT 0,
  created_by TEXT,
  created_at TEXT NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS project_entries_project ON project_entries(project_id, date);

-- 社員ごとの休日の設定（振替休日など）。off＝この日は休み、work＝会社の休みの日だけど出勤日
CREATE TABLE IF NOT EXISTS user_holidays (
  user_id TEXT NOT NULL,
  date TEXT NOT NULL,
  kind TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  updated_by TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, date)
);

-- Claude（claude.ai のカスタムコネクタ）との連携。コード・トークンはハッシュだけ保存
CREATE TABLE IF NOT EXISTS oauth_clients (id TEXT PRIMARY KEY, name TEXT NOT NULL DEFAULT '', redirect_uris TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS oauth_connect_codes (code_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires_at TEXT NOT NULL, used_at TEXT, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS oauth_codes (code_hash TEXT PRIMARY KEY, client_id TEXT NOT NULL, user_id TEXT NOT NULL, redirect_uri TEXT NOT NULL, challenge TEXT NOT NULL, scope TEXT NOT NULL DEFAULT '', expires_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS oauth_grants (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, client_id TEXT NOT NULL, client_name TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, last_used TEXT, revoked INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS oauth_tokens (hash TEXT PRIMARY KEY, kind TEXT NOT NULL, grant_id TEXT NOT NULL, client_id TEXT NOT NULL, user_id TEXT NOT NULL, expires_at TEXT NOT NULL, revoked INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS oauth_tokens_grant ON oauth_tokens(grant_id);
