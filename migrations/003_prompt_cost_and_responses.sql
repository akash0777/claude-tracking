ALTER TABLE prompt_events ADD COLUMN prompt_id VARCHAR(100) NULL;

CREATE TABLE IF NOT EXISTS request_events (
  event_key CHAR(64) NOT NULL PRIMARY KEY,
  developer_id CHAR(36) NOT NULL,
  device_id CHAR(36) NOT NULL,
  session_id VARCHAR(200),
  prompt_id VARCHAR(100),
  model VARCHAR(100),
  input_tokens BIGINT NOT NULL DEFAULT 0,
  output_tokens BIGINT NOT NULL DEFAULT 0,
  cache_read_tokens BIGINT NOT NULL DEFAULT 0,
  cache_creation_tokens BIGINT NOT NULL DEFAULT 0,
  cost_usd DOUBLE NOT NULL DEFAULT 0,
  occurred_at DATETIME(3) NOT NULL,
  KEY request_events_dev_time_idx (developer_id, occurred_at),
  KEY request_events_prompt_idx (device_id, prompt_id),
  CONSTRAINT request_events_developer_fk FOREIGN KEY (developer_id)
    REFERENCES developers (id) ON DELETE CASCADE,
  CONSTRAINT request_events_device_fk FOREIGN KEY (device_id)
    REFERENCES devices (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS response_events (
  event_key CHAR(64) NOT NULL PRIMARY KEY,
  developer_id CHAR(36) NOT NULL,
  device_id CHAR(36) NOT NULL,
  session_id VARCHAR(200),
  response_text TEXT NOT NULL,
  occurred_at DATETIME(3) NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY response_events_session_idx (device_id, session_id, occurred_at),
  KEY response_events_created_at_idx (created_at),
  CONSTRAINT response_events_developer_fk FOREIGN KEY (developer_id)
    REFERENCES developers (id) ON DELETE CASCADE,
  CONSTRAINT response_events_device_fk FOREIGN KEY (device_id)
    REFERENCES devices (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
