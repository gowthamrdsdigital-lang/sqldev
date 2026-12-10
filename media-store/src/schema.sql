-- Media Store schema (MySQL 8.x). The app runs this automatically on start-up.
CREATE TABLE IF NOT EXISTS users (
  id            INT AUTO_INCREMENT PRIMARY KEY,
  username      VARCHAR(64)  NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL,
  role          ENUM('admin','editor','viewer') NOT NULL DEFAULT 'editor',
  display_name  VARCHAR(100) NULL,
  active        TINYINT(1)   NOT NULL DEFAULT 1,
  last_login    DATETIME     NULL,
  created_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS sessions (
  token_hash CHAR(64) PRIMARY KEY,
  user_id    INT      NOT NULL,
  expires_at DATETIME NOT NULL,
  INDEX ix_sessions_expires (expires_at),
  CONSTRAINT fk_sessions_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS folders (
  id         INT AUTO_INCREMENT PRIMARY KEY,
  name       VARCHAR(200) NOT NULL,
  parent_id  INT NULL,
  parent_key INT AS (IFNULL(parent_id, 0)) STORED,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY ux_folders_name (parent_key, name),
  CONSTRAINT fk_folders_parent FOREIGN KEY (parent_id) REFERENCES folders(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS files (
  id           CHAR(36)     PRIMARY KEY,
  name         VARCHAR(255) NOT NULL,
  kind         VARCHAR(12)  NOT NULL,
  ext          VARCHAR(10)  NOT NULL,
  mime         VARCHAR(50)  NOT NULL,
  size         BIGINT       NOT NULL,
  folder_id    INT NULL,
  storage_path VARCHAR(500) NOT NULL,
  thumb_path   VARCHAR(500) NULL,
  width        INT NULL,
  height       INT NULL,
  duration     DOUBLE NULL,
  fingerprint  CHAR(64) NULL,
  uploaded_by  INT NULL,
  uploaded_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  deleted_at   DATETIME NULL,
  web_status   VARCHAR(12) NULL,
  web_heights  VARCHAR(50) NULL,
  web_error    VARCHAR(500) NULL,
  INDEX ix_files_web (web_status),
  INDEX ix_files_uploader (uploaded_by),
  INDEX ix_files_folder (folder_id),
  INDEX ix_files_uploaded (uploaded_at),
  INDEX ix_files_fingerprint (fingerprint),
  INDEX ix_files_deleted (deleted_at),
  CONSTRAINT fk_files_folder FOREIGN KEY (folder_id) REFERENCES folders(id) ON DELETE SET NULL,
  CONSTRAINT fk_files_user FOREIGN KEY (uploaded_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS uploads (
  id          CHAR(36)     PRIMARY KEY,
  fingerprint CHAR(64)     NOT NULL UNIQUE,
  name        VARCHAR(255) NOT NULL,
  ext         VARCHAR(10)  NOT NULL,
  kind        VARCHAR(12)  NOT NULL,
  mime        VARCHAR(50)  NOT NULL,
  size        BIGINT       NOT NULL,
  folder_id   INT NULL,
  user_id     INT NOT NULL,
  created_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS settings (
  name  VARCHAR(64) PRIMARY KEY,
  value TEXT NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
