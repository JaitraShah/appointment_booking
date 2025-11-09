ALTER TABLE sessions
  ADD COLUMN topic VARCHAR(255) NULL AFTER advisor_id;

ALTER TABLE sessions
  ADD COLUMN start_time_full DATETIME NULL AFTER topic;

ALTER TABLE sessions
  ADD COLUMN end_time_full DATETIME NULL AFTER start_time_full;

ALTER TABLE sessions
  ADD COLUMN duration_minutes INT NULL AFTER end_time_full;

ALTER TABLE sessions
  ADD INDEX idx_sessions_advisor_time_full (advisor_id, start_time_full);

CREATE TABLE IF NOT EXISTS essay_reviews (
  id INT AUTO_INCREMENT PRIMARY KEY,
  student_id INT NOT NULL,
  alumni_id INT NOT NULL,
  title VARCHAR(255) NOT NULL,
  content TEXT NOT NULL,
  status ENUM('submitted','in_review','reviewed') DEFAULT 'submitted',
  alumni_feedback TEXT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_essay_reviews_alumni_status (alumni_id, status)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS alumni_selection (
  id INT AUTO_INCREMENT PRIMARY KEY,
  student_id INT NOT NULL,
  alumni_id INT NOT NULL,
  selected_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;


CREATE TABLE IF NOT EXISTS advisor_slots (
  id INT AUTO_INCREMENT PRIMARY KEY,
  advisor_id INT NOT NULL,
  slot_date DATE NOT NULL,
  start_time TIME NOT NULL,
  end_time TIME NOT NULL,
  is_booked TINYINT(1) NOT NULL DEFAULT 0,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_advisor_slots_advisor (advisor_id),
  INDEX idx_advisor_slots_date (slot_date),
  INDEX idx_advisor_slots_booked (is_booked)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS bookings (
  id INT AUTO_INCREMENT PRIMARY KEY,
  slot_id INT NOT NULL,
  student_id INT NOT NULL,
  advisor_id INT NOT NULL,
  status ENUM('booked','cancelled','completed') NOT NULL DEFAULT 'booked',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uniq_slot (slot_id),
  INDEX idx_bookings_student (student_id),
  INDEX idx_bookings_advisor (advisor_id),
  INDEX idx_bookings_status (status)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS essay_requests (
  id INT AUTO_INCREMENT PRIMARY KEY,
  student_id INT NOT NULL,
  alumni_id INT NOT NULL,
  title VARCHAR(200) NOT NULL,
  description TEXT,
  status ENUM('pending','accepted','declined','completed') NOT NULL DEFAULT 'pending',
  student_note TEXT,
  alumni_note TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NULL DEFAULT NULL ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_essay_requests_alumni_status (alumni_id, status),
  INDEX idx_essay_requests_student_status (student_id, status)
) ENGINE=InnoDB;

ALTER TABLE advisor_slots
  ADD INDEX idx_advisor_slots_slot (id);

ALTER TABLE advisor_slots
  ADD CONSTRAINT fk_advisor_slots_advisor
    FOREIGN KEY (advisor_id) REFERENCES users(id)
    ON DELETE RESTRICT;

ALTER TABLE bookings
  ADD CONSTRAINT fk_bookings_slot
    FOREIGN KEY (slot_id) REFERENCES advisor_slots(id)
    ON DELETE RESTRICT,
  ADD CONSTRAINT fk_bookings_student
    FOREIGN KEY (student_id) REFERENCES users(id)
    ON DELETE RESTRICT,
  ADD CONSTRAINT fk_bookings_advisor
    FOREIGN KEY (advisor_id) REFERENCES users(id)
    ON DELETE RESTRICT;

ALTER TABLE essay_requests
  ADD CONSTRAINT fk_essay_requests_student
    FOREIGN KEY (student_id) REFERENCES users(id)
    ON DELETE RESTRICT,
  ADD CONSTRAINT fk_essay_requests_alumni
    FOREIGN KEY (alumni_id) REFERENCES users(id)
    ON DELETE RESTRICT;

CREATE TABLE IF NOT EXISTS meta (
  `key` VARCHAR(50) PRIMARY KEY,
  `value` VARCHAR(255) NOT NULL,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB;

ALTER TABLE advisor_slots
  MODIFY is_booked TINYINT(1) NOT NULL DEFAULT 0;

CREATE UNIQUE INDEX ux_advisor_slot ON advisor_slots (advisor_id, slot_date, start_time, end_time);

ALTER TABLE bookings
  MODIFY status ENUM('booked','cancelled','completed') NOT NULL DEFAULT 'booked';

