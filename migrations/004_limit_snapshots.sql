CREATE TABLE IF NOT EXISTS limit_snapshots (
  device_id CHAR(36) NOT NULL PRIMARY KEY,
  developer_id CHAR(36) NOT NULL,
  session_id VARCHAR(200),
  five_hour_pct DOUBLE NULL,
  five_hour_resets_at DATETIME(3) NULL,
  seven_day_pct DOUBLE NULL,
  seven_day_resets_at DATETIME(3) NULL,
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY limit_snapshots_developer_idx (developer_id, updated_at),
  CONSTRAINT limit_snapshots_developer_fk FOREIGN KEY (developer_id)
    REFERENCES developers (id) ON DELETE CASCADE,
  CONSTRAINT limit_snapshots_device_fk FOREIGN KEY (device_id)
    REFERENCES devices (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
