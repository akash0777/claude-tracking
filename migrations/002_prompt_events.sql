CREATE TABLE IF NOT EXISTS prompt_events (
  event_key CHAR(64) NOT NULL PRIMARY KEY,
  developer_id CHAR(36) NOT NULL,
  device_id CHAR(36) NOT NULL,
  session_id VARCHAR(200),
  model VARCHAR(100),
  project VARCHAR(120),
  prompt_text LONGTEXT NOT NULL,
  occurred_at DATETIME(3) NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY prompt_events_developer_time_idx (developer_id, occurred_at),
  KEY prompt_events_time_idx (occurred_at),
  KEY prompt_events_created_at_idx (created_at),
  KEY prompt_events_device_created_idx (device_id, created_at),
  FULLTEXT KEY prompt_events_text_search_idx (prompt_text),
  CONSTRAINT prompt_events_developer_fk FOREIGN KEY (developer_id)
    REFERENCES developers (id) ON DELETE CASCADE,
  CONSTRAINT prompt_events_device_fk FOREIGN KEY (device_id)
    REFERENCES devices (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
