/** Ordered schema migrations. Never edit a migration that has shipped; add a new one. */
export const migrations: string[] = [
  `
  CREATE TABLE clubs (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    coordinator_name TEXT NOT NULL,
    coordinator_phone TEXT NOT NULL,
    timezone TEXT NOT NULL,
    weather_lat REAL NOT NULL,
    weather_lng REAL NOT NULL
  );

  CREATE TABLE residents (
    id TEXT PRIMARY KEY,
    club_id TEXT NOT NULL REFERENCES clubs(id),
    name TEXT NOT NULL,
    preferred_name TEXT NOT NULL,
    age INTEGER,
    phone TEXT NOT NULL,
    address TEXT NOT NULL,
    area_label TEXT NOT NULL,
    lat REAL NOT NULL,
    lng REAL NOT NULL,
    lives_alone INTEGER NOT NULL,
    living_with TEXT,
    photo_key TEXT,
    consent_at TEXT,
    consent_recorded_by TEXT,
    emergency_contact_name TEXT,
    emergency_contact_relation TEXT,
    emergency_contact_phone TEXT,
    call_days TEXT NOT NULL,
    call_time TEXT NOT NULL,
    care_level TEXT NOT NULL DEFAULT 'green',
    care_points INTEGER NOT NULL DEFAULT 0,
    care_reasons TEXT NOT NULL DEFAULT '[]',
    coordinator_facts TEXT NOT NULL DEFAULT '[]',
    agent_notes TEXT
  );

  CREATE TABLE volunteers (
    id TEXT PRIMARY KEY,
    club_id TEXT NOT NULL REFERENCES clubs(id),
    name TEXT NOT NULL,
    phone TEXT NOT NULL,
    year_label TEXT,
    study_label TEXT,
    photo_key TEXT,
    skills TEXT NOT NULL,
    has_car INTEGER NOT NULL,
    lat REAL NOT NULL,
    lng REAL NOT NULL,
    availability TEXT NOT NULL,
    on_shift INTEGER NOT NULL DEFAULT 0,
    free_until TEXT,
    busy_with TEXT,
    back_on TEXT,
    max_load INTEGER NOT NULL DEFAULT 2,
    active INTEGER NOT NULL DEFAULT 1
  );

  CREATE TABLE calls (
    id TEXT PRIMARY KEY,
    resident_id TEXT NOT NULL REFERENCES residents(id),
    provider_sid TEXT,
    channel TEXT NOT NULL,
    trigger TEXT NOT NULL,
    status TEXT NOT NULL,
    scheduled_for TEXT,
    started_at TEXT,
    ended_at TEXT,
    duration_s INTEGER,
    transcript TEXT NOT NULL DEFAULT '[]',
    end_reason TEXT
  );
  CREATE INDEX calls_resident ON calls(resident_id, started_at);

  CREATE TABLE call_checkins (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    call_id TEXT NOT NULL REFERENCES calls(id),
    slot TEXT NOT NULL,
    value TEXT NOT NULL,
    note TEXT,
    created_at TEXT NOT NULL
  );

  CREATE TABLE call_summaries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    call_id TEXT NOT NULL UNIQUE REFERENCES calls(id),
    resident_id TEXT NOT NULL REFERENCES residents(id),
    summary TEXT NOT NULL,
    checkin TEXT NOT NULL DEFAULT '{}',
    follow_ups TEXT NOT NULL DEFAULT '[]',
    facts TEXT NOT NULL DEFAULT '[]',
    risks TEXT NOT NULL DEFAULT '[]',
    mood TEXT,
    urgency TEXT,
    verified INTEGER NOT NULL DEFAULT 0,
    verifier_notes TEXT,
    created_at TEXT NOT NULL
  );

  CREATE TABLE needs (
    id TEXT PRIMARY KEY,
    resident_id TEXT NOT NULL REFERENCES residents(id),
    call_id TEXT REFERENCES calls(id),
    type TEXT NOT NULL,
    description TEXT NOT NULL,
    urgency TEXT NOT NULL,
    window_start TEXT,
    window_end TEXT,
    status TEXT NOT NULL,
    needs_pair INTEGER NOT NULL DEFAULT 0,
    match_note TEXT,
    created_at TEXT NOT NULL,
    completed_at TEXT
  );

  CREATE TABLE assignments (
    id TEXT PRIMARY KEY,
    need_id TEXT NOT NULL REFERENCES needs(id),
    volunteer_id TEXT NOT NULL REFERENCES volunteers(id),
    partner_id TEXT REFERENCES volunteers(id),
    status TEXT NOT NULL,
    score REAL,
    reasons TEXT NOT NULL DEFAULT '[]',
    offered_at TEXT NOT NULL,
    responded_at TEXT,
    completed_at TEXT,
    hours REAL,
    partner_hours REAL
  );

  CREATE TABLE alerts (
    id TEXT PRIMARY KEY,
    resident_id TEXT NOT NULL REFERENCES residents(id),
    call_id TEXT REFERENCES calls(id),
    kind TEXT NOT NULL,
    message TEXT NOT NULL,
    created_at TEXT NOT NULL,
    acknowledged_at TEXT
  );

  CREATE TABLE sms_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    volunteer_id TEXT REFERENCES volunteers(id),
    assignment_id TEXT REFERENCES assignments(id),
    direction TEXT NOT NULL,
    body TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  `,
  `
  ALTER TABLE residents ADD COLUMN tagline TEXT;
  `,
  `
  -- Offers in the sample story stay as written; only offers sent by text time out.
  ALTER TABLE assignments ADD COLUMN times_out INTEGER NOT NULL DEFAULT 1;
  `,
  `
  ALTER TABLE residents ADD COLUMN care_changed_at TEXT;
  `,
  `
  ALTER TABLE residents ADD COLUMN care_previous_level TEXT;
  `,
  `
  -- Reported service hours count once the coordinator approves them.
  ALTER TABLE assignments ADD COLUMN hours_approved_at TEXT;
  `,
];
