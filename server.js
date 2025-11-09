const express = require('express');
const session = require('express-session');
const bodyParser = require('body-parser');
const mysql = require('mysql2/promise');
const fs = require('fs');
const path = require('path');
const { setPool } = require('./src/db/connection');
const apiRouter = require('./src/routes/api');
const { dayjs, combineDateTime, formatDateTime, toIsoString } = require('./src/utils/datetime');

const DB_HOST = '127.0.0.1';
const DB_USER = 'root';
const DB_PASS = 'root';
const DB_NAME = 'university_portal';
const FIXED_TIMES = ['09:00','10:00','12:00','14:00','16:00'];
const INITIAL_STUDENTS = [
  { email: 'stu_ana@uni.test', name: 'Ana Patel', password: 'password', profile: { major: 'Business Analytics', year: 'Junior' } },
  { email: 'stu_vik@uni.test', name: 'Vikram Rao', password: 'password', profile: { major: 'Mechanical Engineering', year: 'Senior' } },
  { email: 'stu_zoe@uni.test', name: 'Zoe Fernandes', password: 'password', profile: { major: 'Computer Science', year: 'Sophomore' } },
];

const INITIAL_ADVISORS = [
  { email: 'adv_alex@uni.test', name: 'Dr. Alex Parker', password: 'password', profile: { specialization: 'Software Engineering', years: 10 } },
  { email: 'adv_riya@uni.test', name: 'Prof. Riya Mehta', password: 'password', profile: { specialization: 'Product Strategy', years: 8 } },
  { email: 'adv_omar@uni.test', name: 'Dr. Omar Khan', password: 'password', profile: { specialization: 'Data Science', years: 7 } },
];

const INITIAL_ALUMNI = [
  { email: 'alumni_sam@uni.test', name: 'Samir Shah', password: 'password', profile: { graduation_year: 2018, expertise: 'Resume Review, Interview Prep' } },
  { email: 'alumni_lee@uni.test', name: 'Leena Nair', password: 'password', profile: { graduation_year: 2017, expertise: 'Statement of Purpose Guidance' } },
];

const USER_SEEDS = [
  ...INITIAL_STUDENTS.map((student) => ({ ...student, role: 'Student', profileTable: 'students', profileValues: [student.profile.major, student.profile.year] })),
  ...INITIAL_ADVISORS.map((advisor) => ({ ...advisor, role: 'Advisor', profileTable: 'advisors', profileValues: [advisor.profile.specialization, advisor.profile.years] })),
  ...INITIAL_ALUMNI.map((alumni) => ({ ...alumni, role: 'Alumni', profileTable: 'alumni', profileValues: [alumni.profile.graduation_year, alumni.profile.expertise] })),
];

const ADVISOR_SLOT_TIMES = [
  { start: '10:00:00', end: '11:00:00' },
  { start: '15:00:00', end: '16:00:00' },
];

const ADVISOR_EMAILS = INITIAL_ADVISORS.map((advisor) => advisor.email);
const REQUIRED_USER_EMAILS = USER_SEEDS.map((seed) => seed.email);
const SLOT_DAY_RANGE = 7;
const isDev = process.env.NODE_ENV !== 'production';

const app = express();
app.use(express.json());
app.use(bodyParser.json());
app.use(bodyParser.urlencoded({ extended: true }));
app.use(session({ secret: 'demo-secret', resave: false, saveUninitialized: false }));
app.use(express.static(path.join(__dirname, 'public')));
app.locals.dataInitialized = false;
app.locals.initializing = null;

const logRequest = (req, res, next) => {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return next();
  const safeBody = { ...req.body };
  if (safeBody.password) safeBody.password = '***';
  if (safeBody.token) safeBody.token = '***';
  console.log(`[${new Date().toISOString()}] ${req.method} ${req.originalUrl}`, safeBody);
  next();
};

app.use(logRequest);

app.use(async (req, res, next) => {
  if (!req.session?.user) return next();
  if (app.locals.dataInitialized) return next();
  try {
    const { ran, logs } = await ensureDataInitialized();
    if (ran && logs.length) {
      console.log('Auto-initialized data:\n - ' + logs.join('\n - '));
    }
  } catch (error) {
    logRouteError('autoInitMiddleware', error);
  }
  return next();
});

let pool;

async function applySchema() {
  try {
    const schemaPath = path.join(__dirname, 'src', 'db', 'schema.sql');
    if (!fs.existsSync(schemaPath)) return;
    const raw = fs.readFileSync(schemaPath, 'utf8');
    const statements = raw
      .split(/;\s*\n/)
      .map((s) => s.trim())
      .filter(Boolean);
    for (const statement of statements) {
      try {
        await pool.query(statement);
      } catch (error) {
        if (
          ['ER_DUP_FIELDNAME', 'ER_DUP_KEYNAME', 'ER_FK_DUP_NAME'].includes(error.code)
          || [1060, 1061, 1832, 1826].includes(error.errno)
        ) {
          continue;
        }
        throw error;
      }
    }
  } catch (error) {
    logRouteError('applySchema', error);
  }
}
const ok = (res, data = null, msg = '') => res.json({ ok: true, msg, data });
const err = (res, msg, code = 400) => res.status(code).json({ ok: false, msg });
const wantsJson = (req) => {
  const accept = (req.headers.accept || '').toLowerCase();
  const type = (req.headers['content-type'] || '').toLowerCase();
  return accept.includes('application/json') || type.includes('application/json') || req.xhr;
};
const sendForbidden = (req, res, msg = 'Forbidden') => {
  if (wantsJson(req)) return res.status(403).json({ ok: false, msg });
  return res.status(403).sendFile(path.join(__dirname, 'public', '403.html'));
};
const requireAuth = (req, res, next) => { if (!req.session.user) return err(res, 'Auth required', 401); next(); };
const requireRole = role => (req, res, next) => {
  if (!req.session.user) return err(res, 'Auth required', 401);
  if (req.session.user.role !== role) return sendForbidden(req, res, `${role}s only`);
  next();
};
const appendQuery = (base, params) => {
  const query = new URLSearchParams(params).toString();
  if (!query) return base;
  return `${base}${base.includes('?') ? '&' : '?'}${query}`;
};
const respondSuccess = (req, res, { redirectTo, msg = '', data = null } = {}) => {
  if (wantsJson(req)) return res.json({ ok: true, msg, data });
  if (redirectTo) return res.redirect(appendQuery(redirectTo, { msg, type: 'success' }));
  return res.json({ ok: true, msg, data });
};
const respondError = (req, res, { redirectTo, msg = 'Request failed', status = 400 } = {}) => {
  if (wantsJson(req)) return res.status(status).json({ ok: false, msg });
  if (status === 403 && !redirectTo) {
    return res.status(403).sendFile(path.join(__dirname, 'public', '403.html'));
  }
  if (redirectTo) return res.redirect(appendQuery(redirectTo, { error: msg }));
  return res.status(status).send(msg);
};
const logRouteError = (scope, error) => {
  console.error(scope, { msg: error.message });
};
const sessionDateTime = (row) => {
  if (row.start_time_full) {
    const instance = dayjs(row.start_time_full);
    return instance.isValid() ? instance : combineDateTime(row.date, row.start_time);
  }
  return combineDateTime(row.date, row.start_time);
};
const formatSessionRow = (row) => {
  const start = sessionDateTime(row);
  const end = start ? start.add(row.duration_minutes || 60, 'minute') : null;
  return {
    ...row,
    start_at_iso: toIsoString(start),
    start_at_formatted: formatDateTime(start),
    end_at_iso: toIsoString(end),
    end_at_formatted: formatDateTime(end),
    date: start ? start.format('YYYY-MM-DD') : row.date,
    start_time: start ? start.format('HH:mm:ss') : row.start_time,
  };
};
const formatEssayRow = (row) => ({
  ...row,
  submitted_at_iso: toIsoString(row.submitted_at),
  submitted_at_formatted: formatDateTime(row.submitted_at),
  completed_at_iso: toIsoString(row.completed_at),
  completed_at_formatted: formatDateTime(row.completed_at),
});

async function bookSlotTransactional(studentId, slotId) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [[slot]] = await conn.query('SELECT id, advisor_id, is_booked FROM advisor_slots WHERE id = ? FOR UPDATE', [slotId]);
    if (!slot) {
      await conn.rollback();
      return { ok: false, status: 404, msg: 'Slot not found' };
    }
    if (slot.is_booked) {
      await conn.rollback();
      return { ok: false, status: 400, msg: 'Slot already booked' };
    }
    await conn.query(
      'INSERT INTO bookings (slot_id, student_id, advisor_id, status) VALUES (?,?,?,?)',
      [slotId, studentId, slot.advisor_id, 'booked']
    );
    await conn.query('UPDATE advisor_slots SET is_booked = 1 WHERE id = ?', [slotId]);
    await conn.commit();
    return { ok: true };
  } catch (error) {
    await conn.rollback();
    if (error.code === 'ER_DUP_ENTRY') {
      return { ok: false, status: 400, msg: 'Slot already booked' };
    }
    logRouteError('bookSlotTransactional', error);
    return { ok: false, status: 500, msg: 'Booking failed' };
  } finally {
    conn.release();
  }
}

async function cancelBookingTransactional(studentId, bookingId) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [[booking]] = await conn.query(
      'SELECT id, slot_id, status FROM bookings WHERE id = ? AND student_id = ? FOR UPDATE',
      [bookingId, studentId]
    );
    if (!booking) {
      await conn.rollback();
      return { ok: false, status: 404, msg: 'Booking not found' };
    }
    if (booking.status !== 'booked') {
      await conn.rollback();
      return { ok: false, status: 400, msg: 'Booking is not active' };
    }
    const [[slot]] = await conn.query('SELECT id FROM advisor_slots WHERE id = ? FOR UPDATE', [booking.slot_id]);
    if (!slot) {
      await conn.rollback();
      return { ok: false, status: 404, msg: 'Slot not found' };
    }
    await conn.query('UPDATE bookings SET status = ? WHERE id = ?', ['cancelled', bookingId]);
    await conn.query('UPDATE advisor_slots SET is_booked = 0 WHERE id = ?', [booking.slot_id]);
    await conn.commit();
    return { ok: true };
  } catch (error) {
    await conn.rollback();
    logRouteError('cancelBookingTransactional', error);
    return { ok: false, status: 500, msg: 'Failed to cancel booking' };
  } finally {
    conn.release();
  }
}

async function seedDevData() {
  const logs = [];
  const userSeeds = USER_SEEDS;

  const userIds = {};
  let changed = false;

  for (const seed of userSeeds) {
    const [[existing]] = await pool.query('SELECT id FROM users WHERE email = ?', [seed.email]);
    let userId;
    if (existing) {
      userId = existing.id;
    } else {
      const [insert] = await pool.query(
        'INSERT INTO users(name,email,password,role,avatar) VALUES (?,?,?,?,?)',
        [seed.name, seed.email, seed.password, seed.role, null]
      );
      userId = insert.insertId;
      logs.push(`User created: ${seed.email}`);
      changed = true;
    }
    userIds[seed.email] = userId;

    if (seed.profileTable === 'students') {
      const [major, year] = seed.profileValues;
      await pool.query(
        'INSERT INTO students(user_id, major, year) VALUES (?,?,?) ON DUPLICATE KEY UPDATE major=VALUES(major), year=VALUES(year)',
        [userId, major, year]
      );
    } else if (seed.profileTable === 'advisors') {
      const [specialization, years] = seed.profileValues;
      await pool.query(
        'INSERT INTO advisors(user_id, specialization, years_experience) VALUES (?,?,?) ON DUPLICATE KEY UPDATE specialization=VALUES(specialization), years_experience=VALUES(years_experience)',
        [userId, specialization, years]
      );
    } else if (seed.profileTable === 'alumni') {
      const [graduationYear, expertise] = seed.profileValues;
      await pool.query(
        'INSERT INTO alumni(user_id, graduation_year, expertise) VALUES (?,?,?) ON DUPLICATE KEY UPDATE graduation_year=VALUES(graduation_year), expertise=VALUES(expertise)',
        [userId, graduationYear, expertise]
      );
    }
  }

  const advisorEmails = ['adv_alex@uni.test', 'adv_riya@uni.test', 'adv_omar@uni.test'];
  const slotTimes = ADVISOR_SLOT_TIMES;
  const today = dayjs().startOf('day');

  for (const email of ADVISOR_EMAILS) {
    const advisorId = userIds[email];
    if (!advisorId) continue;
    for (let offset = 1; offset <= SLOT_DAY_RANGE; offset += 1) {
      const slotDate = today.add(offset, 'day').format('YYYY-MM-DD');
      for (const slot of slotTimes) {
        const [[existingSlot]] = await pool.query(
          'SELECT id FROM advisor_slots WHERE advisor_id = ? AND slot_date = ? AND start_time = ? AND end_time = ? LIMIT 1',
          [advisorId, slotDate, slot.start, slot.end]
        );
        if (!existingSlot) {
          await pool.query(
            'INSERT INTO advisor_slots (advisor_id, slot_date, start_time, end_time, is_booked) VALUES (?,?,?,?,0)',
            [advisorId, slotDate, slot.start, slot.end]
          );
          logs.push(`Slot created: ${email} on ${slotDate} at ${slot.start}`);
          changed = true;
        }
      }
    }
  }

  const studentOne = userIds['stu_ana@uni.test'];
  const studentTwo = userIds['stu_vik@uni.test'];
  const studentThree = userIds['stu_zoe@uni.test'];
  const alumniOne = userIds['alumni_sam@uni.test'];
  const alumniTwo = userIds['alumni_lee@uni.test'];

  if (studentOne && alumniOne) {
    const [[pending]] = await pool.query(
      'SELECT id FROM essay_requests WHERE student_id = ? AND alumni_id = ? AND status = "pending" LIMIT 1',
      [studentOne, alumniOne]
    );
    if (!pending) {
      await pool.query(
        `INSERT INTO essay_requests (student_id, alumni_id, title, description, status, student_note)
         VALUES (?,?,?,?, 'pending', ?)`,
        [studentOne, alumniOne, 'Scholarship SOP Review', 'Need polish on scholarship statement of purpose.', 'Focus on introduction.']
      );
      logs.push('Essay request seeded (pending) for Ana Patel');
      changed = true;
    }
  }

  if (studentTwo && alumniOne) {
    const [[accepted]] = await pool.query(
      'SELECT id FROM essay_requests WHERE student_id = ? AND alumni_id = ? AND status = "accepted" LIMIT 1',
      [studentTwo, alumniOne]
    );
    if (!accepted) {
      await pool.query(
        `INSERT INTO essay_requests (student_id, alumni_id, title, description, status, student_note, alumni_note, updated_at)
         VALUES (?,?,?,?, 'accepted', ?, ?, NOW())`,
        [studentTwo, alumniOne, 'Internship Cover Letter', 'Draft cover letter for summer internship.', 'Please focus on tone.', 'Review scheduled for Friday.']
      );
      logs.push('Essay request seeded (accepted) for Vikram Rao');
      changed = true;
    }
  }

  if (studentTwo && alumniTwo) {
    const [[completed]] = await pool.query(
      'SELECT id FROM essay_requests WHERE student_id = ? AND alumni_id = ? AND status = "completed" LIMIT 1',
      [studentTwo, alumniTwo]
    );
    if (!completed) {
      await pool.query(
        `INSERT INTO essay_requests (student_id, alumni_id, title, description, status, student_note, alumni_note, updated_at)
         VALUES (?,?,?,?, 'completed', ?, ?, NOW())`,
        [studentTwo, alumniTwo, 'Graduate Application Essay', 'Final review before submitting to grad school.', 'Highlight research experience.', 'Looks strong overall!']
      );
      logs.push('Essay request seeded (completed) for Vikram Rao');
      changed = true;
    }
  }

  if (studentThree && alumniTwo) {
    const [[declined]] = await pool.query(
      'SELECT id FROM essay_requests WHERE student_id = ? AND alumni_id = ? AND status = "declined" LIMIT 1',
      [studentThree, alumniTwo]
    );
    if (!declined) {
      await pool.query(
        `INSERT INTO essay_requests (student_id, alumni_id, title, description, status, student_note, alumni_note, updated_at)
         VALUES (?,?,?,?, 'declined', ?, ?, NOW())`,
        [studentThree, alumniTwo, 'Motivation Letter Draft', 'Short motivation letter for leadership program.', 'Would love feedback on tone.', 'Schedule is full this week, please reassign.']
      );
      logs.push('Essay request seeded (declined) for Zoe Fernandes');
      changed = true;
    }
  }

  await pool.query(
    "INSERT INTO meta(`key`,`value`) VALUES ('initialized','1') ON DUPLICATE KEY UPDATE `value`='1'"
  );

  return { changed, logs };
}

async function checkInitializationStatus() {
  if (!pool) return { missingUsers: REQUIRED_USER_EMAILS, missingSlots: ADVISOR_EMAILS, hasMeta: false };
  const placeholders = REQUIRED_USER_EMAILS.map(() => '?').join(', ');
  const [userRows] = await pool.query(
    `SELECT email FROM users WHERE email IN (${placeholders})`,
    REQUIRED_USER_EMAILS
  );
  const foundEmails = new Set(userRows.map((row) => row.email));
  const missingUsers = REQUIRED_USER_EMAILS.filter((email) => !foundEmails.has(email));

  const missingSlots = [];
  for (const email of ADVISOR_EMAILS) {
    const [[advisor]] = await pool.query('SELECT id FROM users WHERE email = ?', [email]);
    if (!advisor) {
      missingSlots.push(email);
      continue;
    }
    const [[{ c }]] = await pool.query(
      'SELECT COUNT(*) AS c FROM advisor_slots WHERE advisor_id = ? AND slot_date >= CURDATE()',
      [advisor.id]
    );
    if (c < ADVISOR_SLOT_TIMES.length * SLOT_DAY_RANGE) {
      missingSlots.push(email);
    }
  }

  const [[meta]] = await pool.query("SELECT value FROM meta WHERE `key`='initialized'");
  return { missingUsers, missingSlots, hasMeta: !!(meta && meta.value === '1') };
}

async function ensureDataInitialized(options = {}) {
  const { force = false } = options;
  if (!pool) return { ran: false, logs: [] };
  if (app.locals.initializing) return app.locals.initializing;

  app.locals.initializing = (async () => {
    let needsInitialization = force;
    if (!needsInitialization) {
      const status = await checkInitializationStatus();
      needsInitialization =
        status.missingUsers.length > 0 ||
        status.missingSlots.length > 0 ||
        !status.hasMeta;
      if (!needsInitialization) {
        app.locals.dataInitialized = true;
        return { ran: false, logs: [] };
      }
    }

    const result = await seedDevData();
    app.locals.dataInitialized = true;
    return { ran: result.changed, logs: result.logs };
  })()
    .catch((error) => {
      logRouteError('ensureDataInitialized', error);
      throw error;
    })
    .finally(() => {
      app.locals.initializing = null;
    });

  return app.locals.initializing;
}

async function initDb() {
  console.log(`Connecting to MySQL as ${DB_USER}@${DB_HOST}...`);
  const root = await mysql.createConnection({ host: DB_HOST, user: DB_USER, password: DB_PASS });
  await root.query(`CREATE DATABASE IF NOT EXISTS \`${DB_NAME}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
  await root.end();

  pool = mysql.createPool({ host: DB_HOST, user: DB_USER, password: DB_PASS, database: DB_NAME, waitForConnections: true, connectionLimit: 10 });
  setPool(pool);
  await pool.query('SELECT 1');
  console.log('Database connection verified');

  await pool.query(`CREATE TABLE IF NOT EXISTS users (
    id INT AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(100) NOT NULL,
    email VARCHAR(120) NOT NULL UNIQUE,
    password VARCHAR(255) NOT NULL,
    role ENUM('Student','Alumni','Advisor','Admin') NOT NULL,
    avatar VARCHAR(255) NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
  )`);

  await pool.query(`CREATE TABLE IF NOT EXISTS students (
    user_id INT PRIMARY KEY,
    major VARCHAR(100),
    year ENUM('Freshman','Sophomore','Junior','Senior'),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  )`);

  await pool.query(`CREATE TABLE IF NOT EXISTS alumni (
    user_id INT PRIMARY KEY,
    graduation_year YEAR,
    expertise TEXT,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  )`);

  await pool.query(`CREATE TABLE IF NOT EXISTS advisors (
    user_id INT PRIMARY KEY,
    specialization VARCHAR(120),
    years_experience INT,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  )`);

  await pool.query(`CREATE TABLE IF NOT EXISTS sessions (
    id INT AUTO_INCREMENT PRIMARY KEY,
    advisor_id INT NOT NULL,
    date DATE NOT NULL,
    start_time TIME NOT NULL,
    duration_minutes INT NOT NULL,
    status ENUM('available','booked','completed','cancelled') DEFAULT 'available',
    student_id INT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    FOREIGN KEY (advisor_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (student_id) REFERENCES users(id) ON DELETE SET NULL,
    UNIQUE KEY uniq_slot (advisor_id, date, start_time)
  )`);

  await pool.query(`CREATE TABLE IF NOT EXISTS advisor_slots (
    id INT AUTO_INCREMENT PRIMARY KEY,
    advisor_id INT NOT NULL,
    slot_date DATE NOT NULL,
    start_time TIME NOT NULL,
    end_time TIME NOT NULL,
    is_booked TINYINT(1) NOT NULL DEFAULT 0,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_advisor_slots_advisor (advisor_id, slot_date, is_booked),
    CONSTRAINT fk_advisor_slots_advisor FOREIGN KEY (advisor_id) REFERENCES users(id) ON DELETE RESTRICT
  )`);

  await pool.query(`CREATE TABLE IF NOT EXISTS bookings (
    id INT AUTO_INCREMENT PRIMARY KEY,
    slot_id INT NOT NULL,
    student_id INT NOT NULL,
    advisor_id INT NOT NULL,
    status ENUM('booked','cancelled','completed') NOT NULL DEFAULT 'booked',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uniq_slot (slot_id),
    INDEX idx_bookings_student (student_id),
    INDEX idx_bookings_advisor (advisor_id),
    INDEX idx_bookings_status (status),
    CONSTRAINT fk_bookings_slot FOREIGN KEY (slot_id) REFERENCES advisor_slots(id) ON DELETE RESTRICT,
    CONSTRAINT fk_bookings_student FOREIGN KEY (student_id) REFERENCES users(id) ON DELETE RESTRICT,
    CONSTRAINT fk_bookings_advisor FOREIGN KEY (advisor_id) REFERENCES users(id) ON DELETE RESTRICT
  )`);

  await pool.query(`CREATE TABLE IF NOT EXISTS essay_requests (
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
    INDEX idx_essay_requests_alumni (alumni_id, status),
    INDEX idx_essay_requests_student (student_id, status),
    CONSTRAINT fk_essay_requests_student FOREIGN KEY (student_id) REFERENCES users(id) ON DELETE RESTRICT,
    CONSTRAINT fk_essay_requests_alumni FOREIGN KEY (alumni_id) REFERENCES users(id) ON DELETE RESTRICT
  )`);

  await applySchema();

  const [[{ c }]] = await pool.query('SELECT COUNT(*) c FROM users');
  if (c === 0) {
    const users = [
      ['Student One','student1@university.edu','student123','Student'],
      ['Student Two','student2@university.edu','student123','Student'],
      ['Alumni One','alumni1@university.edu','alumni123','Alumni'],
      ['Alumni Two','alumni2@university.edu','alumni123','Alumni'],
      ['Advisor One','advisor1@university.edu','advisor123','Advisor'],
      ['Advisor Two','advisor2@university.edu','advisor123','Advisor'],
      ['Admin User','admin@university.edu','admin123','Admin']
    ];
    const [ins] = await pool.query('SELECT 1');
    for (const u of users) {
      const [r] = await pool.query('INSERT INTO users(name,email,password,role,avatar) VALUES (?,?,?,?,?)', [u[0],u[1],u[2],u[3],'assets/images/profile1.jpg']);
      const id = r.insertId;
      if (u[3]==='Student') await pool.query('INSERT INTO students(user_id,major,year) VALUES (?,?,?)',[id,'Computer Science','Junior']);
      if (u[3]==='Alumni') await pool.query('INSERT INTO alumni(user_id,graduation_year,expertise) VALUES (?,?,?)',[id,2020,'Resume Review, Interview Prep']);
      if (u[3]==='Advisor') await pool.query('INSERT INTO advisors(user_id,specialization,years_experience) VALUES (?,?,?)',[id,'Software Engineering',8]);
    }
    const [advisors] = await pool.query("SELECT id FROM users WHERE role='Advisor'");
    const dates = [];
    let cursor = dayjs().startOf('day');
    while (dates.length < 3) {
      cursor = cursor.add(1,'day');
      if (cursor.day() !== 0 && cursor.day() !== 6) dates.push(cursor.format('YYYY-MM-DD'));
    }
    for (const adv of advisors) {
      for (const d of dates) {
        for (const t of FIXED_TIMES) {
          await pool.query("INSERT IGNORE INTO sessions(advisor_id,date,start_time,duration_minutes,status) VALUES (?,?,?,?, 'available')", [adv.id,d,t,60]);
        }
      }
    }
    // Seed mock essays
    const [[{ ec }]] = await pool.query('SELECT COUNT(*) ec FROM essays');
    if (ec === 0) {
      const [[stu1]] = await pool.query("SELECT id FROM users WHERE email='student1@university.edu'");
      const [[stu2]] = await pool.query("SELECT id FROM users WHERE email='student2@university.edu'");
      const [[al1]] = await pool.query("SELECT id FROM users WHERE email='alumni1@university.edu'");
      // pending essays
      if (stu1) await pool.query("INSERT INTO essays(student_id,title,content,filename,status) VALUES (?,?,?,?, 'pending')", [stu1.id, 'SOP Draft Review', 'I would appreciate feedback on my SOP draft for MS CS.', 'sop_draft.pdf']);
      if (stu2) await pool.query("INSERT INTO essays(student_id,title,content,filename,status) VALUES (?,?,?,?, 'pending')", [stu2.id, 'Resume Critique', 'Looking for resume suggestions for software internships.', 'resume_v1.pdf']);
      // assigned and completed examples for alumni view
      if (stu1 && al1) {
        const [rA] = await pool.query("INSERT INTO essays(student_id,alumni_id,title,content,filename,status) VALUES (?,?,?,?,?, 'assigned')", [stu1.id, al1.id, 'Cover Letter', 'Cover letter draft for internship applications.', 'cover_letter.docx']);
        // completed one
        await pool.query("INSERT INTO essays(student_id,alumni_id,title,content,filename,status,rating,feedback,completed_at) VALUES (?,?,?,?,?, 'completed', 5, 'Well written, concise and clear!', NOW())", [stu2.id, al1.id, 'Personal Statement', 'Personal statement draft for scholarship.', 'ps.pdf']);
      }
    }
    console.log('Seeded users, slots, and mock essays');
  }
  const [advisorUsers] = await pool.query("SELECT id FROM users WHERE role='Advisor'");
  const [[{ slotCount }]] = await pool.query('SELECT COUNT(*) AS slotCount FROM advisor_slots');
  if (slotCount === 0 && advisorUsers.length) {
    const futureOffsets = [2, 4, 7];
    const timeBlocks = [
      ['09:00:00', '09:45:00'],
      ['13:00:00', '13:45:00'],
      ['16:00:00', '16:45:00'],
    ];
    for (const adv of advisorUsers) {
      for (let i = 0; i < futureOffsets.length; i += 1) {
        const offset = futureOffsets[i];
        const slotDate = dayjs().add(offset, 'day').format('YYYY-MM-DD');
        const [start, end] = timeBlocks[i % timeBlocks.length];
        await pool.query(
          'INSERT IGNORE INTO advisor_slots (advisor_id, slot_date, start_time, end_time, is_booked) VALUES (?,?,?,?,0)',
          [adv.id, slotDate, start, end]
        );
      }
    }
  }
  const [[{ requestCount }]] = await pool.query('SELECT COUNT(*) AS requestCount FROM essay_requests');
  if (requestCount === 0) {
    const [[stu1]] = await pool.query("SELECT id FROM users WHERE email='student1@university.edu'");
    const [[stu2]] = await pool.query("SELECT id FROM users WHERE email='student2@university.edu'");
    const [[al1]] = await pool.query("SELECT id FROM users WHERE email='alumni1@university.edu'");
    const [[al2]] = await pool.query("SELECT id FROM users WHERE email='alumni2@university.edu'");
    if (stu1 && al1) {
      await pool.query(
        `INSERT INTO essay_requests (student_id, alumni_id, title, description, status, student_note, created_at, updated_at)
         VALUES (?,?,?,?, 'pending', ?, NOW(), NOW())`,
        [
          stu1.id,
          al1.id,
          'Scholarship Personal Statement',
          'Looking for a second pair of eyes before submitting to the honors program.',
          'Deadline in two weeks—thank you in advance!',
        ]
      );
    }
    if (stu2 && al1) {
      await pool.query(
        `INSERT INTO essay_requests (student_id, alumni_id, title, description, status, student_note, alumni_note, created_at, updated_at)
         VALUES (?,?,?,?, 'accepted', ?, ?, NOW(), NOW())`,
        [
          stu2.id,
          al1.id,
          'Internship Cover Letter',
          'I drafted this for a software engineering internship and would love feedback on tone.',
          'Focus on the opening paragraph if possible.',
          'Starting review this weekend.',
        ]
      );
    }
    if (stu2 && al2) {
      await pool.query(
        `INSERT INTO essay_requests (student_id, alumni_id, title, description, status, student_note, alumni_note, created_at, updated_at)
         VALUES (?,?,?,?, 'completed', ?, ?, NOW() - INTERVAL 5 DAY, NOW())`,
        [
          stu2.id,
          al2.id,
          'Graduate Application Essay',
          'Final revision for the graduate application—feedback on clarity appreciated.',
          'Thanks again for the quick turnaround!',
          'Great improvement—ready to submit.',
        ]
      );
    }
  }
  console.log('DB ready');
  try {
    const status = await checkInitializationStatus();
    app.locals.dataInitialized =
      status.missingUsers.length === 0 &&
      status.missingSlots.length === 0 &&
      status.hasMeta;
  } catch (error) {
    logRouteError('initDb initialization check', error);
  }
}

// Auth
app.get('/api/me', (req,res)=> ok(res, req.session.user || null));
app.post('/api/logout', (req,res)=>{ req.session.destroy(()=> ok(res,null,'Logged out')); });

app.get('/setup', requireAuth, (req, res) => {
  if (wantsJson(req)) {
    return res.status(406).json({ ok: false, msg: 'HTML only' });
  }
  return res.sendFile(path.join(__dirname, 'public', 'setup.html'));
});

app.post('/setup/init', requireAuth, async (req, res) => {
  try {
    const result = await ensureDataInitialized({ force: true });
    const message = result.ran ? 'Initialization complete' : 'Data already initialized';
    return respondSuccess(req, res, { redirectTo: '/setup', msg: message });
  } catch (error) {
    logRouteError('POST /setup/init', error);
    return respondError(req, res, { redirectTo: '/setup', msg: 'Initialization failed', status: 500 });
  }
});

app.get('/api/health', async (req,res)=>{
  try {
    await pool.query('SELECT 1');
    ok(res, { db: true }, 'Healthy');
  } catch (e) {
    logRouteError('GET /api/health', e);
    err(res, 'Database unavailable', 500);
  }
});

app.post('/api/register', async (req,res)=>{
  try {
    const { name, email, password, role } = req.body;
    if (!name || !email || !password || !role) return err(res,'Missing fields');
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return err(res,'Invalid email');
    if (password.length < 6) return err(res,'Password too short');
    if (!['Student','Alumni','Advisor'].includes(role)) return err(res,'Invalid role');
    const [[exists]] = await pool.query('SELECT id FROM users WHERE email=?',[email]);
    if (exists) return err(res,'Email already registered');
    const [r] = await pool.query('INSERT INTO users(name,email,password,role,avatar) VALUES (?,?,?,?,?)',[name,email,password,role,'assets/images/profile2.jpg']);
    const id = r.insertId;
    if (role==='Student') {
      const { major, year } = req.body;
      if (!major || !['Freshman','Sophomore','Junior','Senior'].includes(year)) return err(res,'Student details required');
      await pool.query('INSERT INTO students(user_id,major,year) VALUES (?,?,?)',[id,major,year]);
    } else if (role==='Alumni') {
      const { graduation_year, expertise } = req.body;
      if (!graduation_year || !expertise) return err(res,'Alumni details required');
      await pool.query('INSERT INTO alumni(user_id,graduation_year,expertise) VALUES (?,?,?)',[id,graduation_year,expertise]);
    } else if (role==='Advisor') {
      const { specialization, years_experience } = req.body;
      if (!specialization) return err(res,'Advisor details required');
      await pool.query('INSERT INTO advisors(user_id,specialization,years_experience) VALUES (?,?,?)',[id,specialization,parseInt(years_experience||0,10)]);
    }
    return ok(res,null,'Registration successful');
  } catch(e) { logRouteError('POST /api/register', e); return err(res,'Registration failed'); }
});

app.post('/api/login', async (req,res)=>{
  try {
    const { email, password } = req.body;
    const [[u]] = await pool.query('SELECT * FROM users WHERE email=?',[email]);
    if (!u || u.password !== password) return err(res,'Invalid credentials',401);
    req.session.user = { id: u.id, name: u.name, role: u.role };
    return ok(res,{ role: u.role },'Logged in');
  } catch(e) { logRouteError('POST /api/login', e); return err(res,'Login failed'); }
});

// Lookup
app.get('/api/advisors', requireAuth, async (req,res)=>{
  const placeholders = ADVISOR_EMAILS.map(() => '?').join(',');
  const [rows] = await pool.query(
    `SELECT u.id, u.name, u.avatar, a.specialization, a.years_experience
       FROM users u
       JOIN advisors a ON a.user_id = u.id
      WHERE u.email IN (${placeholders})
      ORDER BY u.name`,
    ADVISOR_EMAILS
  );
  ok(res, rows);
});
app.get('/api/alumni', requireAuth, async (req,res)=>{
  const [rows] = await pool.query("SELECT u.id,u.name,u.avatar,al.graduation_year,al.expertise FROM users u JOIN alumni al ON al.user_id=u.id WHERE u.role='Alumni' ORDER BY u.name");
  ok(res, rows);
});

// Sessions
app.get('/api/sessions/available', requireAuth, requireRole('Student'), async (req,res)=>{
  const { advisorId } = req.query;
  const [rows] = await pool.query("SELECT * FROM sessions WHERE advisor_id=? AND status='available' AND CONCAT(date,' ',start_time) > NOW() ORDER BY date,start_time", [advisorId]);
  ok(res, rows);
});

app.get('/api/my/sessions', requireAuth, async (req,res)=>{
  const me = req.session.user;
  if (me.role==='Student') {
    const [rows] = await pool.query("SELECT s.*, u.name AS advisor_name FROM sessions s JOIN users u ON u.id=s.advisor_id WHERE s.student_id=? ORDER BY s.date DESC, s.start_time DESC", [me.id]);
    return ok(res, rows.map(formatSessionRow));
  } else if (me.role==='Advisor') {
    const [rows] = await pool.query("SELECT s.*, u.name AS student_name FROM sessions s LEFT JOIN users u ON u.id=s.student_id WHERE s.advisor_id=? ORDER BY s.date DESC, s.start_time DESC", [me.id]);
    return ok(res, rows.map(formatSessionRow));
  }
  return ok(res, []);
});

app.post('/api/sessions/create', requireAuth, requireRole('Advisor'), async (req,res)=>{
  try {
    const me = req.session.user;
    const { date, start_time } = req.body;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !FIXED_TIMES.includes(start_time)) return err(res,'Invalid slot');
    await pool.query("INSERT INTO sessions(advisor_id,date,start_time,duration_minutes,status) VALUES (?,?,?,?, 'available')", [me.id,date,start_time,60]);
    ok(res,null,'Slot created');
  } catch(e) { return err(res,'Slot already exists or limit reached'); }
});

app.post('/api/sessions/book', requireAuth, async (req,res)=>{
  const me = req.session.user; if (me.role!=='Student') return err(res,'Forbidden',403);
  const { sessionId } = req.body;
  const [[{ c }]] = await pool.query("SELECT COUNT(*) c FROM sessions WHERE student_id=? AND status='booked' AND CONCAT(date,' ',start_time) > NOW()", [me.id]);
  if (c>0) return err(res,'You already have an upcoming booking');
  const [[s]] = await pool.query("SELECT * FROM sessions WHERE id=? AND status='available' AND CONCAT(date,' ',start_time) > NOW()", [sessionId]);
  if (!s) return err(res,'Slot not available');
  await pool.query("UPDATE sessions SET status='booked', student_id=? WHERE id=? AND status='available'", [me.id, sessionId]);
  ok(res,null,'Session booked');
});

app.post('/api/sessions/cancel', requireAuth, async (req,res)=>{
  const me = req.session.user; const { sessionId } = req.body;
  const [[s]] = await pool.query('SELECT * FROM sessions WHERE id=?',[sessionId]);
  if (!s) return err(res,'Not found');
  const isFuture = sessionDateTime(s).isAfter(dayjs());
  if (!isFuture) return err(res,'Only future sessions can be cancelled');
  if (me.role==='Student') {
    if (s.student_id !== me.id || s.status!=='booked') return err(res,'Cannot cancel');
    await pool.query("UPDATE sessions SET status='available', student_id=NULL WHERE id=?", [sessionId]);
    return ok(res,null,'Booking cancelled');
  } else if (me.role==='Advisor') {
    if (s.advisor_id !== me.id || s.status!=='booked') return err(res,'Cannot cancel');
    await pool.query("UPDATE sessions SET status='available', student_id=NULL WHERE id=?", [sessionId]);
    return ok(res,null,'Session cancelled');
  }
  return err(res,'Forbidden',403);
});

app.post('/api/sessions/complete', requireAuth, requireRole('Advisor'), async (req,res)=>{
  const me = req.session.user; const { sessionId } = req.body;
  const [[s]] = await pool.query('SELECT * FROM sessions WHERE id=? AND advisor_id=?',[sessionId,me.id]);
  if (!s) return err(res,'Not found');
  const end = sessionDateTime(s).add(s.duration_minutes||60,'minute');
  if (end.isAfter(dayjs())) return err(res,'Can only complete after time has passed');
  await pool.query("UPDATE sessions SET status='completed' WHERE id=?", [sessionId]);
  ok(res,null,'Session marked completed');
});

app.post('/api/sessions/delete', requireAuth, requireRole('Advisor'), async (req,res)=>{
  const me = req.session.user; const { sessionId } = req.body;
  const [[s]] = await pool.query('SELECT * FROM sessions WHERE id=? AND advisor_id=?',[sessionId,me.id]);
  if (!s) return err(res,'Not found');
  const isFuture = sessionDateTime(s).isAfter(dayjs());
  if (s.status!=='available' || !isFuture) return err(res,'Only available future slots can be deleted');
  await pool.query('DELETE FROM sessions WHERE id=?',[sessionId]);
  ok(res,null,'Slot deleted');
});

// Essays
app.get('/api/my/essays', requireAuth, async (req,res)=>{
  const me = req.session.user;
  if (me.role==='Student') {
    const [rows] = await pool.query("SELECT e.*, u.name AS alumni_name FROM essays e LEFT JOIN users u ON u.id=e.alumni_id WHERE e.student_id=? ORDER BY e.submitted_at DESC", [me.id]);
    return ok(res, rows.map(formatEssayRow));
  } else if (me.role==='Alumni') {
    const [assigned] = await pool.query("SELECT e.*, u.name AS student_name FROM essays e JOIN users u ON u.id=e.student_id WHERE e.alumni_id=? AND e.status='assigned' ORDER BY e.submitted_at DESC", [me.id]);
    const [completed] = await pool.query("SELECT e.*, u.name AS student_name FROM essays e JOIN users u ON u.id=e.student_id WHERE e.alumni_id=? AND e.status='completed' ORDER BY e.completed_at DESC", [me.id]);
    return ok(res, { assigned: assigned.map(formatEssayRow), completed: completed.map(formatEssayRow) });
  }
  return ok(res, []);
});

app.get('/api/essays/pending', requireAuth, requireRole('Alumni'), async (req,res)=>{
  const [rows] = await pool.query("SELECT e.*, u.name AS student_name FROM essays e JOIN users u ON u.id=e.student_id WHERE e.status='pending' AND (e.alumni_id IS NULL OR e.alumni_id=0) ORDER BY e.submitted_at DESC");
  ok(res, rows.map(formatEssayRow));
});

app.post('/api/essays/submit', requireAuth, async (req,res)=>{
  const me = req.session.user; if (me.role!=='Student') return err(res,'Forbidden',403);
  const [[{ c }]] = await pool.query("SELECT COUNT(*) c FROM essays WHERE student_id=? AND status IN ('pending','assigned')", [me.id]);
  if (c>0) return err(res,'You already have an active essay');
  const { title, content, filename } = req.body;
  if (!title || !content) return err(res,'Title and content required');
  await pool.query("INSERT INTO essays(student_id,title,content,filename,status) VALUES (?,?,?,?, 'pending')", [me.id,title,content,filename||'']);
  ok(res,null,'Essay submitted');
});

app.post('/api/essays/accept', requireAuth, requireRole('Alumni'), async (req,res)=>{
  const me = req.session.user; const { essayId } = req.body;
  const [[e]] = await pool.query("SELECT * FROM essays WHERE id=? AND status='pending' AND (alumni_id IS NULL OR alumni_id=0)",[essayId]);
  if (!e) return err(res,'Essay not available');
  await pool.query("UPDATE essays SET alumni_id=?, status='assigned' WHERE id=? AND status='pending' AND (alumni_id IS NULL OR alumni_id=0)",[me.id,essayId]);
  ok(res,null,'Essay accepted');
});

app.post('/api/essays/complete', requireAuth, requireRole('Alumni'), async (req,res)=>{
  const me = req.session.user; const { essayId, rating, feedback } = req.body;
  if (!rating || rating<1 || rating>5 || !feedback) return err(res,'Provide rating 1-5 and feedback');
  const [[e]] = await pool.query("SELECT * FROM essays WHERE id=? AND alumni_id=? AND status='assigned'",[essayId,me.id]);
  if (!e) return err(res,'Not found');
  await pool.query("UPDATE essays SET rating=?, feedback=?, status='completed', completed_at=NOW() WHERE id=?",[parseInt(rating,10),feedback,essayId]);
  ok(res,null,'Review submitted');
});

// Essay Requests (Phase 6)
app.get('/student/essay-requests/new', requireRole('Student'), (req, res) => {
  if (wantsJson(req)) return res.status(406).json({ ok: false, msg: 'HTML only' });
  return res.sendFile(path.join(__dirname, 'public', 'student-essay-request-new.html'));
});

app.get('/student/essay-requests', requireRole('Student'), async (req, res) => {
  if (!wantsJson(req)) {
    return res.sendFile(path.join(__dirname, 'public', 'student-essay-requests.html'));
  }
  try {
    const me = req.session.user;
    const [rows] = await pool.query(
      `SELECT er.id, er.alumni_id, er.title, er.description, er.status, er.created_at, er.updated_at, er.student_note,
              u.name AS alumni_name, u.email AS alumni_email
       FROM essay_requests er
       JOIN users u ON u.id = er.alumni_id
       WHERE er.student_id = ?
       ORDER BY er.created_at DESC`,
      [me.id]
    );
    const data = rows.map((row) => ({
      ...row,
      created_at_iso: toIsoString(row.created_at),
      created_at_formatted: formatDateTime(row.created_at),
      updated_at_iso: toIsoString(row.updated_at),
      updated_at_formatted: formatDateTime(row.updated_at),
    }));
    return res.json({ ok: true, data });
  } catch (error) {
    logRouteError('GET /student/essay-requests', error);
    return res.status(500).json({ ok: false, msg: 'Failed to load requests' });
  }
});

app.post('/student/essay-requests', requireRole('Student'), async (req, res) => {
  try {
    const me = req.session.user;
    const alumniId = parseInt((req.body.alumni_id || req.body.alumniId), 10);
    const title = (req.body.title || '').trim();
    const description = (req.body.description || '').trim();
    const studentNote = (req.body.student_note || req.body.studentNote || '').trim();
    if (!alumniId) {
      return respondError(req, res, { redirectTo: '/student/essay-requests/new', msg: 'Select an alumni', status: 400 });
    }
    if (!title) {
      return respondError(req, res, { redirectTo: '/student/essay-requests/new', msg: 'Title is required', status: 400 });
    }
    const [[alumni]] = await pool.query("SELECT id FROM users WHERE id=? AND role='Alumni'", [alumniId]);
    if (!alumni) {
      return respondError(req, res, { redirectTo: '/student/essay-requests/new', msg: 'Invalid alumni selected', status: 400 });
    }
    const [result] = await pool.query(
      `INSERT INTO essay_requests (student_id, alumni_id, title, description, status, student_note)
       VALUES (?,?,?,?, 'pending', ?)`,
      [me.id, alumniId, title, description || null, studentNote || null]
    );
    return respondSuccess(req, res, {
      redirectTo: '/student/essay-requests',
      msg: 'Essay request submitted',
      data: { id: result.insertId },
    });
  } catch (error) {
    logRouteError('POST /student/essay-requests', error);
    return respondError(req, res, { redirectTo: '/student/essay-requests/new', msg: 'Failed to submit request', status: 500 });
  }
});

app.get('/alumni/requests', requireRole('Alumni'), async (req, res) => {
  if (!wantsJson(req)) {
    return res.sendFile(path.join(__dirname, 'public', 'alumni-requests.html'));
  }
  try {
    const me = req.session.user;
    const [rows] = await pool.query(
      `SELECT er.id, er.student_id, er.title, er.description, er.status, er.created_at, er.updated_at,
              er.student_note, er.alumni_note,
              s.name AS student_name, s.email AS student_email
       FROM essay_requests er
       JOIN users s ON s.id = er.student_id
       WHERE er.alumni_id = ?
       ORDER BY er.created_at DESC`,
      [me.id]
    );
    const data = rows.map((row) => ({
      ...row,
      created_at_iso: toIsoString(row.created_at),
      created_at_formatted: formatDateTime(row.created_at),
      updated_at_iso: toIsoString(row.updated_at),
      updated_at_formatted: formatDateTime(row.updated_at),
    }));
    return res.json({ ok: true, data });
  } catch (error) {
    logRouteError('GET /alumni/requests', error);
    return res.status(500).json({ ok: false, msg: 'Failed to load requests' });
  }
});

async function handleAlumniRequestAction(req, res, { nextStatus, allowedStatus, successMsg }) {
  try {
    const me = req.session.user;
    const requestId = parseInt(req.params.id, 10);
    const alumniNote = (req.body.alumni_note || req.body.alumniNote || '').trim();
    if (!requestId) {
      return respondError(req, res, { redirectTo: '/alumni/requests', msg: 'Invalid request', status: 400 });
    }
    const [[request]] = await pool.query('SELECT alumni_id, status FROM essay_requests WHERE id = ?', [requestId]);
    if (!request) {
      return respondError(req, res, { redirectTo: '/alumni/requests', msg: 'Request not found', status: 404 });
    }
    if (request.alumni_id !== me.id) {
      return respondError(req, res, { redirectTo: '/alumni/requests', msg: 'You cannot modify this request', status: 403 });
    }
    if (request.status !== allowedStatus) {
      return respondError(req, res, { redirectTo: '/alumni/requests', msg: 'Request is not in a valid state', status: 409 });
    }
    await pool.query(
      `UPDATE essay_requests
         SET status = ?, alumni_note = ?, updated_at = NOW()
       WHERE id = ?`,
      [nextStatus, alumniNote || null, requestId]
    );
    return respondSuccess(req, res, { redirectTo: '/alumni/requests', msg: successMsg, data: { id: requestId } });
  } catch (error) {
    logRouteError('Alumni request action', error);
    return respondError(req, res, { redirectTo: '/alumni/requests', msg: 'Action failed', status: 500 });
  }
}

app.post('/alumni/requests/:id/accept', requireRole('Alumni'), async (req, res) => {
  await handleAlumniRequestAction(req, res, {
    nextStatus: 'accepted',
    allowedStatus: 'pending',
    successMsg: 'Request accepted',
  });
});

app.post('/alumni/requests/:id/decline', requireRole('Alumni'), async (req, res) => {
  await handleAlumniRequestAction(req, res, {
    nextStatus: 'declined',
    allowedStatus: 'pending',
    successMsg: 'Request declined',
  });
});

app.post('/alumni/requests/:id/complete', requireRole('Alumni'), async (req, res) => {
  await handleAlumniRequestAction(req, res, {
    nextStatus: 'completed',
    allowedStatus: 'accepted',
    successMsg: 'Request marked as completed',
  });
});

if (isDev) {
  app.get('/dev/seed', async (req, res) => {
    try {
      const { changed, logs } = await seedDevData();
      res.type('text/plain').send(changed ? logs.join('\n') : 'Seed completed (no changes)');
    } catch (error) {
      logRouteError('GET /dev/seed', error);
      res.status(500).type('text/plain').send('Seed failed');
    }
  });
}

app.post('/student/bookings', requireRole('Student'), async (req, res) => {
  const slotId = parseInt(req.body.slot_id, 10);
  if (!slotId) {
    return respondError(req, res, { redirectTo: '/student/slots', msg: 'Slot selection required', status: 400 });
  }
  const result = await bookSlotTransactional(req.session.user.id, slotId);
  if (result.ok) {
    return respondSuccess(req, res, { redirectTo: '/student/upcoming', msg: 'Session booked successfully' });
  }
  return respondError(req, res, {
    redirectTo: '/student/slots',
    msg: result.msg || 'Booking failed',
    status: result.status || 500,
  });
});

app.post('/student/bookings/:id/cancel', requireRole('Student'), async (req, res) => {
  const bookingId = parseInt(req.params.id, 10);
  if (!bookingId) {
    return respondError(req, res, { redirectTo: '/student/upcoming', msg: 'Invalid booking', status: 400 });
  }
  const result = await cancelBookingTransactional(req.session.user.id, bookingId);
  if (result.ok) {
    return respondSuccess(req, res, { redirectTo: '/student/upcoming', msg: 'Booking cancelled' });
  }
  return respondError(req, res, {
    redirectTo: '/student/upcoming',
    msg: result.msg || 'Unable to cancel booking',
    status: result.status || 500,
  });
});

app.post('/advisor/slots', requireRole('Advisor'), async (req, res) => {
  return respondError(req, res, { redirectTo: '/advisor-dashboard.html', msg: 'Slot schedule is managed automatically', status: 403 });
});

app.post('/advisor/slots/:id/update', requireRole('Advisor'), async (req, res) => {
  return respondError(req, res, { redirectTo: '/advisor-dashboard.html', msg: 'Slot schedule is managed automatically', status: 403 });
});

app.post('/advisor/slots/:id/delete', requireRole('Advisor'), async (req, res) => {
  return respondError(req, res, { redirectTo: '/advisor-dashboard.html', msg: 'Slot schedule is managed automatically', status: 403 });
});

// Profile
app.get('/api/profile', requireAuth, async (req,res)=>{
  const me = req.session.user;
  const [[u]] = await pool.query('SELECT id,name,email,role,avatar FROM users WHERE id=?',[me.id]);
  let roleData = {};
  if (u.role==='Student') { [[roleData]] = await pool.query('SELECT major,year FROM students WHERE user_id=?',[u.id]); }
  else if (u.role==='Alumni') { [[roleData]] = await pool.query('SELECT graduation_year,expertise FROM alumni WHERE user_id=?',[u.id]); }
  else if (u.role==='Advisor') { [[roleData]] = await pool.query('SELECT specialization,years_experience FROM advisors WHERE user_id=?',[u.id]); }
  ok(res, { user: u, roleData: roleData || {} });
});

app.post('/api/profile', requireAuth, async (req,res)=>{
  const me = req.session.user; const { name, avatar } = req.body;
  if (name) await pool.query('UPDATE users SET name=?, avatar=? WHERE id=?',[name, avatar||null, me.id]);
  if (me.role==='Student') {
    const { major, year } = req.body; if (major && year) await pool.query('INSERT INTO students(user_id,major,year) VALUES (?,?,?) ON DUPLICATE KEY UPDATE major=VALUES(major),year=VALUES(year)',[me.id,major,year]);
  } else if (me.role==='Alumni') {
    const { graduation_year, expertise } = req.body; if (graduation_year && expertise) await pool.query('INSERT INTO alumni(user_id,graduation_year,expertise) VALUES (?,?,?) ON DUPLICATE KEY UPDATE graduation_year=VALUES(graduation_year),expertise=VALUES(expertise)',[me.id,graduation_year,expertise]);
  } else if (me.role==='Advisor') {
    const { specialization, years_experience } = req.body; if (specialization) await pool.query('INSERT INTO advisors(user_id,specialization,years_experience) VALUES (?,?,?) ON DUPLICATE KEY UPDATE specialization=VALUES(specialization),years_experience=VALUES(years_experience)',[me.id, specialization, parseInt(years_experience||0,10)]);
  }
  ok(res,null,'Profile updated');
});

app.use('/api', apiRouter);

app.get('/about', (req, res) => res.sendFile(path.join(__dirname, 'public', 'about.html')));
app.get('/faq', (req, res) => res.sendFile(path.join(__dirname, 'public', 'faq.html')));
app.get('/contact', (req, res) => res.sendFile(path.join(__dirname, 'public', 'contact.html')));
app.get('/terms', (req, res) => res.sendFile(path.join(__dirname, 'public', 'terms.html')));
app.get('/privacy', (req, res) => res.sendFile(path.join(__dirname, 'public', 'privacy.html')));

app.get('/student/slots', (req, res) => {
  if (!req.session?.user) return res.redirect('/index.html?msg=Please%20login');
  if (req.session.user.role !== 'Student') return sendForbidden(req, res, 'Students only');
  res.sendFile(path.join(__dirname, 'public', 'student-slots.html'));
});

app.get('/student/upcoming', (req, res) => {
  if (!req.session?.user) return res.redirect('/index.html?msg=Please%20login');
  if (req.session.user.role !== 'Student') return sendForbidden(req, res, 'Students only');
  res.sendFile(path.join(__dirname, 'public', 'student-upcoming.html'));
});

app.get('/advisor/slots', (req, res) => {
  if (!req.session?.user) return res.redirect('/index.html?msg=Please%20login');
  if (req.session.user.role !== 'Advisor') return sendForbidden(req, res, 'Advisors only');
  return res.redirect('/advisor-dashboard.html?msg=Schedule%20is%20managed%20automatically&type=info');
});

app.get('/advisor/upcoming', (req, res) => {
  if (!req.session?.user) return res.redirect('/index.html?msg=Please%20login');
  if (req.session.user.role !== 'Advisor') return sendForbidden(req, res, 'Advisors only');
  res.sendFile(path.join(__dirname, 'public', 'advisor-upcoming.html'));
});

// Fallback to index (no blank pages)

app.use((req, res, next) => {
  if (req.accepts('html')) return res.status(404).sendFile(path.join(__dirname, 'public', '404.html'));
  if (req.accepts('json')) return res.status(404).json({ ok: false, msg: 'Not found' });
  return res.status(404).type('txt').send('Not found');
});

app.use((error, req, res, next) => {
  logRouteError('Unhandled request', error);
  if (wantsJson(req)) return res.status(500).json({ ok: false, msg: 'Internal server error' });
  const status = error.status || 500;
  if (status === 400) return res.status(400).sendFile(path.join(__dirname, 'public', '400.html'));
  if (status === 403) return res.status(403).sendFile(path.join(__dirname, 'public', '403.html'));
  return res.status(500).sendFile(path.join(__dirname, 'public', '500.html'));
});


initDb().then(()=>{
  const base = parseInt(process.env.PORT || '3000', 10);
  const maxAttempts = 10;
  let attempt = 0;

  function tryListen(port) {
    let server;
    try {
      server = app.listen(port);
    } catch (err) {
      if (err && err.code === 'EADDRINUSE' && attempt < maxAttempts) {
        attempt += 1;
        const next = port + 1;
        console.warn(`Port ${port} in use, trying ${next}...`);
        return tryListen(next);
      }
      logRouteError('Failed to bind port', err);
      process.exit(1);
    }

    server.once('listening', ()=>{
      console.log(`Server running on http://localhost:${port}`);
    });

    server.once('error', (err)=>{
      if (err && err.code === 'EADDRINUSE' && attempt < maxAttempts) {
        attempt += 1;
        const next = port + 1;
        console.warn(`Port ${port} in use, trying ${next}...`);
        server.close(()=> tryListen(next));
      } else {
        logRouteError('Failed to start server', err);
        process.exit(1);
      }
    });
  }

  tryListen(base);
}).catch(e=>{ logRouteError('Startup failed', e); process.exit(1); });


