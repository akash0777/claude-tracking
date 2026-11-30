CREATE TABLE IF NOT EXISTS developers (
  id CHAR(36) NOT NULL PRIMARY KEY,
  name VARCHAR(120) NOT NULL,
  email VARCHAR(254),
  email_lookup VARCHAR(254) GENERATED ALWAYS AS (NULLIF(LOWER(email), '')) STORED,
  active TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY developers_email_unique (email_lookup)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS devices (
  id CHAR(36) NOT NULL PRIMARY KEY,
  developer_id CHAR(36) NOT NULL,
  name VARCHAR(120) NOT NULL,
  token_hash CHAR(64) NOT NULL UNIQUE,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  last_seen_at DATETIME(3),
  revoked_at DATETIME(3),
  KEY devices_developer_idx (developer_id),
  CONSTRAINT devices_developer_fk FOREIGN KEY (developer_id)
    REFERENCES developers (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS usage_events (
  event_key CHAR(64) NOT NULL PRIMARY KEY,
  developer_id CHAR(36) NOT NULL,
  device_id CHAR(36) NOT NULL,
  session_id VARCHAR(200),
  event_kind VARCHAR(40) NOT NULL,
  metric_name VARCHAR(120) NOT NULL,
  metric_type VARCHAR(40),
  model VARCHAR(100),
  project VARCHAR(120),
  value DOUBLE NOT NULL DEFAULT 1,
  occurred_at DATETIME(3) NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY usage_events_time_idx (occurred_at),
  KEY usage_events_developer_time_idx (developer_id, occurred_at),
  KEY usage_events_project_time_idx (project, occurred_at),
  KEY usage_events_session_idx (device_id, session_id, occurred_at),
  CONSTRAINT usage_events_developer_fk FOREIGN KEY (developer_id)
    REFERENCES developers (id) ON DELETE CASCADE,
  CONSTRAINT usage_events_device_fk FOREIGN KEY (device_id)
    REFERENCES devices (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS admin_login_limits (
  email_hash CHAR(64) NOT NULL PRIMARY KEY,
  window_started_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  attempts INT NOT NULL DEFAULT 0,
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
