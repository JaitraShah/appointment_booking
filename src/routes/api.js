const express = require('express');
const { getPool } = require('../db/connection');
const { dayjs, combineDateTime, formatDateTime, toIsoString, normalizeDateTime } = require('../utils/datetime');

const router = express.Router();

const logRouteError = (scope, error) => {
  console.error(scope, { msg: error.message });
};

function ensureStudent(req, res, next) {
  const user = req.session && req.session.user;
  if (!user) return res.status(401).json({ ok: false, msg: 'Auth required' });
  if (user.role !== 'Student') return res.status(403).json({ ok: false, msg: 'Student access only' });
  return next();
}

function ensureAdvisor(req, res, next) {
  const user = req.session && req.session.user;
  if (!user) return res.status(401).json({ ok: false, msg: 'Auth required' });
  if (user.role !== 'Advisor') return res.status(403).json({ ok: false, msg: 'Advisor access only' });
  return next();
}

const students = [
  { id: 1, name: 'Student One' },
  { id: 2, name: 'Student Two' },
];

const advisors = [
  { id: 5, name: 'Advisor One' },
  { id: 6, name: 'Advisor Two' },
];

const alumni = [
  { id: 3, name: 'Alumni One' },
  { id: 4, name: 'Alumni Two' },
];

function mapSession(row) {
  const start = normalizeDateTime(row.start_at || row.start_time_full || combineDateTime(row.date, row.start_time));
  const end = normalizeDateTime(row.end_at || row.end_time_full || combineDateTime(row.date, row.end_time));
  return {
    id: row.id,
    student_id: row.student_id,
    advisor_id: row.advisor_id,
    topic: row.topic,
    start_time: row.start_at,
    end_time: row.end_at,
    status: row.status,
    created_at: row.created_at,
    start_at_iso: toIsoString(start),
    end_at_iso: toIsoString(end),
    start_at_formatted: formatDateTime(start),
    end_at_formatted: formatDateTime(end),
  };
}

function mapReview(row) {
  const created = normalizeDateTime(row.created_at);
  return {
    id: row.id,
    student_id: row.student_id,
    alumni_id: row.alumni_id,
    title: row.title,
    content: row.content,
    status: row.status,
    alumni_feedback: row.alumni_feedback,
    created_at: row.created_at,
    created_at_iso: toIsoString(created),
    created_at_formatted: formatDateTime(created),
  };
}

function findById(collection, id) {
  return collection.find((item) => item.id === id);
}

function parseDate(value) {
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

router.post('/sessions', async (req, res) => {
  try {
    const { student_id, advisor_id, topic, start_time, end_time } = req.body || {};
    const studentId = parseInt(student_id, 10);
    const advisorId = parseInt(advisor_id, 10);
    if (!studentId || !advisorId) {
      return res.status(400).json({ ok: false, msg: 'student_id and advisor_id required' });
    }
    if (!topic || !topic.trim()) {
      return res.status(400).json({ ok: false, msg: 'Topic is required' });
    }
    const start = parseDate(start_time);
    const end = parseDate(end_time);
    if (!start || !end || start >= end) {
      return res.status(400).json({ ok: false, msg: 'Invalid time range' });
    }
    if (!findById(students, studentId)) {
      return res.status(400).json({ ok: false, msg: `Unknown student #${studentId}` });
    }
    if (!findById(advisors, advisorId)) {
      return res.status(400).json({ ok: false, msg: `Unknown advisor #${advisorId}` });
    }
    const pool = getPool();
    const startFull = normalizeDateTime(start);
    const endFull = normalizeDateTime(end);
    const durationMinutes = Math.max(15, endFull.diff(startFull, 'minute'));
    const [result] = await pool.query(
      'INSERT INTO sessions (student_id, advisor_id, topic, start_time_full, end_time_full, `date`, start_time, duration_minutes, status) VALUES (?,?,?,?,?,?,?,?,?)',
      [
        studentId,
        advisorId,
        topic.trim(),
        startFull.format('YYYY-MM-DD HH:mm:ss'),
        endFull.format('YYYY-MM-DD HH:mm:ss'),
        startFull.format('YYYY-MM-DD'),
        startFull.format('HH:mm:ss'),
        durationMinutes,
        'booked',
      ]
    );
    res.json({ ok: true, id: result.insertId });
  } catch (error) {
    logRouteError('POST /api/sessions', error);
    res.status(500).json({ ok: false, msg: 'Failed to create session' });
  }
});

router.post('/essay-reviews', async (req, res) => {
  try {
    const { student_id, alumni_id, title, content } = req.body || {};
    const studentId = parseInt(student_id, 10);
    const alumniId = parseInt(alumni_id, 10);
    if (!studentId || !alumniId) {
      return res.status(400).json({ ok: false, msg: 'student_id and alumni_id required' });
    }
    if (!title || !title.trim() || !content || !content.trim()) {
      return res.status(400).json({ ok: false, msg: 'Title and content are required' });
    }
    if (!findById(students, studentId)) {
      return res.status(400).json({ ok: false, msg: `Unknown student #${studentId}` });
    }
    if (!findById(alumni, alumniId)) {
      return res.status(400).json({ ok: false, msg: `Unknown alumni #${alumniId}` });
    }
    const pool = getPool();
    const [result] = await pool.query(
      'INSERT INTO essay_reviews (student_id, alumni_id, title, content, status) VALUES (?,?,?,?,?)',
      [studentId, alumniId, title.trim(), content.trim(), 'submitted']
    );
    res.json({ ok: true, id: result.insertId });
  } catch (error) {
    logRouteError('POST /api/essay-reviews', error);
    res.status(500).json({ ok: false, msg: 'Failed to submit essay' });
  }
});

router.post('/students/:id/select-alumni', async (req, res) => {
  try {
    const studentId = parseInt(req.params.id, 10);
    const alumniId = parseInt((req.body || {}).alumni_id, 10);
    if (!studentId || !alumniId) {
      return res.status(400).json({ ok: false, msg: 'student_id and alumni_id required' });
    }
    if (!findById(students, studentId)) {
      return res.status(400).json({ ok: false, msg: `Unknown student #${studentId}` });
    }
    if (!findById(alumni, alumniId)) {
      return res.status(400).json({ ok: false, msg: `Unknown alumni #${alumniId}` });
    }
    const pool = getPool();
    await pool.query('INSERT INTO alumni_selection (student_id, alumni_id) VALUES (?, ?)', [studentId, alumniId]);
    res.json({ ok: true });
  } catch (error) {
    logRouteError('POST /api/students/:id/select-alumni', error);
    res.status(500).json({ ok: false, msg: 'Failed to save selection' });
  }
});

router.get('/overview', async (req, res) => {
  try {
    const pool = getPool();
    const weekStart = dayjs().startOf('week').format('YYYY-MM-DD HH:mm:ss');
    const now = dayjs().format('YYYY-MM-DD HH:mm:ss');

    const [[{ sessionsThisWeek }]] = await pool.query(
      `SELECT COUNT(*) AS sessionsThisWeek
       FROM sessions
       WHERE COALESCE(start_time_full, STR_TO_DATE(CONCAT(date, ' ', start_time), '%Y-%m-%d %H:%i:%s')) BETWEEN ? AND ?`,
      [weekStart, now]
    );
    const [[{ reviewsSubmitted }]] = await pool.query('SELECT COUNT(*) AS reviewsSubmitted FROM essay_reviews');

    const quickStats = {
      sessionsThisWeek: sessionsThisWeek || 0,
      reviewsSubmitted: reviewsSubmitted || 0,
      advisorsCount: advisors.length,
      alumniCount: alumni.length,
      studentsCount: students.length,
    };

    const [sessionRows] = await pool.query(
      `SELECT id, student_id, advisor_id, topic,
        COALESCE(start_time_full, STR_TO_DATE(CONCAT(date, ' ', start_time), '%Y-%m-%d %H:%i:%s')) AS when_time,
        created_at
       FROM sessions
       ORDER BY created_at DESC
       LIMIT 5`
    );
    const [reviewRows] = await pool.query(
      'SELECT id, student_id, alumni_id, title, created_at FROM essay_reviews ORDER BY created_at DESC LIMIT 5'
    );

    const recentActivity = [
      ...sessionRows.map((row) => ({
        type: 'session',
        title: row.topic,
        who: `Student #${row.student_id} ↔ Advisor #${row.advisor_id}`,
        when: row.created_at || row.when_time,
      })),
      ...reviewRows.map((row) => ({
        type: 'review',
        title: row.title,
        who: `Student #${row.student_id} → Alumni #${row.alumni_id}`,
        when: row.created_at,
      })),
    ].sort((a, b) => dayjs(b.when).valueOf() - dayjs(a.when).valueOf()).slice(0, 10);

    const [selectionRows] = await pool.query(
      'SELECT student_id, alumni_id FROM alumni_selection ORDER BY selected_at DESC LIMIT 1'
    );

    res.json({
      ok: true,
      quickStats,
      recentActivity,
      latestSelection: selectionRows.length ? selectionRows[0] : null,
    });
  } catch (error) {
    logRouteError('GET /api/overview', error);
    res.status(500).json({ ok: false, msg: 'Failed to load overview' });
  }
});

router.get('/profile/advisor/:id', async (req, res) => {
  try {
    const advisorId = parseInt(req.params.id, 10);
    const pool = getPool();
    const [rows] = await pool.query(
      `SELECT id, student_id, advisor_id, topic,
        COALESCE(start_time_full, STR_TO_DATE(CONCAT(date, ' ', start_time), '%Y-%m-%d %H:%i:%s')) AS start_at,
        COALESCE(end_time_full, DATE_ADD(STR_TO_DATE(CONCAT(date, ' ', start_time), '%Y-%m-%d %H:%i:%s'), INTERVAL duration_minutes MINUTE)) AS end_at,
        status,
        created_at
       FROM sessions
       WHERE advisor_id=?
       ORDER BY start_at ASC`,
      [advisorId]
    );
    const now = dayjs();
    const upcoming = [];
    const past = [];
    rows.forEach((row) => {
      const target = dayjs(row.start_at).isAfter(now) ? upcoming : past;
      target.push(mapSession(row));
    });
    res.json({ ok: true, upcoming, past });
  } catch (error) {
    logRouteError('GET /api/profile/advisor', error);
    res.status(500).json({ ok: false, msg: 'Failed to load advisor profile' });
  }
});

router.get('/profile/alumni/:id', async (req, res) => {
  try {
    const alumniId = parseInt(req.params.id, 10);
    const pool = getPool();
    const [rows] = await pool.query(
      'SELECT id, student_id, alumni_id, title, content, status, alumni_feedback, created_at FROM essay_reviews WHERE alumni_id=? ORDER BY created_at DESC',
      [alumniId]
    );
    res.json({ ok: true, reviews: rows.map(mapReview) });
  } catch (error) {
    logRouteError('GET /api/profile/alumni', error);
    res.status(500).json({ ok: false, msg: 'Failed to load alumni profile' });
  }
});

router.get('/profile/student/:id', async (req, res) => {
  try {
    const studentId = parseInt(req.params.id, 10);
    const pool = getPool();
    const [sessionsRows] = await pool.query(
      `SELECT id, student_id, advisor_id, topic,
        COALESCE(start_time_full, STR_TO_DATE(CONCAT(date, ' ', start_time), '%Y-%m-%d %H:%i:%s')) AS start_at,
        COALESCE(end_time_full, DATE_ADD(STR_TO_DATE(CONCAT(date, ' ', start_time), '%Y-%m-%d %H:%i:%s'), INTERVAL duration_minutes MINUTE)) AS end_at,
        status,
        created_at
       FROM sessions
       WHERE student_id=?
       ORDER BY start_at DESC`,
      [studentId]
    );
    const [reviewRows] = await pool.query(
      'SELECT id, student_id, alumni_id, title, content, status, alumni_feedback, created_at FROM essay_reviews WHERE student_id=? ORDER BY created_at DESC',
      [studentId]
    );
    const [selectionRows] = await pool.query(
      'SELECT alumni_id FROM alumni_selection WHERE student_id=? ORDER BY selected_at DESC LIMIT 1',
      [studentId]
    );
    res.json({
      ok: true,
      sessions: sessionsRows.map(mapSession),
      reviews: reviewRows.map(mapReview),
      latestSelectedAlumni: selectionRows.length ? selectionRows[0].alumni_id : null,
    });
  } catch (error) {
    logRouteError('GET /api/profile/student', error);
    res.status(500).json({ ok: false, msg: 'Failed to load student profile' });
  }
});

router.get('/student/slots', ensureStudent, async (req, res) => {
  try {
    const pool = getPool();
    const { advisorId, date } = req.query;
    const conditions = ['s.is_booked = 0', 's.slot_date >= CURDATE()'];
    const params = [];
    if (advisorId) {
      conditions.push('s.advisor_id = ?');
      params.push(parseInt(advisorId, 10));
    }
    if (date) {
      conditions.push('s.slot_date = ?');
      params.push(date);
    }
    const [rows] = await pool.query(
      `SELECT s.id, s.advisor_id, u.name AS advisor_name, s.slot_date, s.start_time, s.end_time
         FROM advisor_slots s
         LEFT JOIN users u ON u.id = s.advisor_id
         WHERE ${conditions.join(' AND ')}
         ORDER BY s.slot_date, s.start_time`,
      params
    );
    const slots = rows.map((slot) => {
      const start = combineDateTime(slot.slot_date, slot.start_time);
      const end = combineDateTime(slot.slot_date, slot.end_time);
      return {
        ...slot,
        start_at_iso: toIsoString(start),
        end_at_iso: toIsoString(end),
        start_at_formatted: formatDateTime(start),
        end_at_formatted: formatDateTime(end),
      };
    });
    res.json({ ok: true, slots });
  } catch (error) {
    logRouteError('GET /api/student/slots', error);
    res.status(500).json({ ok: false, msg: 'Failed to load slots' });
  }
});

router.post('/student/bookings', ensureStudent, async (req, res) => {
  const user = req.session.user;
  const slotId = parseInt((req.body || {}).slot_id, 10);
  if (!slotId) return res.status(400).json({ ok: false, msg: 'slot_id is required' });
  const pool = getPool();
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [[slot]] = await conn.query('SELECT * FROM advisor_slots WHERE id = ? FOR UPDATE', [slotId]);
    if (!slot) {
      await conn.rollback();
      return res.status(404).json({ ok: false, msg: 'Slot not found' });
    }
    if (slot.is_booked) {
      await conn.rollback();
      return res.status(400).json({ ok: false, msg: 'Slot already booked' });
    }
    await conn.query(
      'INSERT INTO bookings (slot_id, student_id, advisor_id, status) VALUES (?,?,?,?)',
      [slotId, user.id, slot.advisor_id, 'booked']
    );
    await conn.query('UPDATE advisor_slots SET is_booked = 1 WHERE id = ?', [slotId]);
    await conn.commit();
    res.json({ ok: true });
  } catch (error) {
    await conn.rollback();
    if (error.code === 'ER_DUP_ENTRY') {
      return res.status(400).json({ ok: false, msg: 'Slot already booked' });
    }
    logRouteError('POST /api/student/bookings', error);
    res.status(500).json({ ok: false, msg: 'Booking failed' });
  } finally {
    conn.release();
  }
});

router.post('/student/bookings/:id/cancel', ensureStudent, async (req, res) => {
  const user = req.session.user;
  const bookingId = parseInt(req.params.id, 10);
  if (!bookingId) return res.status(400).json({ ok: false, msg: 'booking_id is required' });
  const pool = getPool();
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [[booking]] = await conn.query(
      `SELECT b.id, b.slot_id, b.status
         FROM bookings b
        WHERE b.id = ? AND b.student_id = ?
        FOR UPDATE`,
      [bookingId, user.id]
    );
    if (!booking) {
      await conn.rollback();
      return res.status(404).json({ ok: false, msg: 'Booking not found' });
    }
    if (booking.status !== 'booked') {
      await conn.rollback();
      return res.status(400).json({ ok: false, msg: 'Only booked sessions can be cancelled' });
    }
    const [[slot]] = await conn.query('SELECT id, is_booked FROM advisor_slots WHERE id = ? FOR UPDATE', [booking.slot_id]);
    if (!slot) {
      await conn.rollback();
      return res.status(404).json({ ok: false, msg: 'Slot not found' });
    }
    await conn.query('UPDATE bookings SET status = ? WHERE id = ?', ['cancelled', bookingId]);
    await conn.query('UPDATE advisor_slots SET is_booked = 0 WHERE id = ?', [booking.slot_id]);
    await conn.commit();
    return res.json({ ok: true });
  } catch (error) {
    await conn.rollback();
    logRouteError('POST /api/student/bookings/:id/cancel', error);
    return res.status(500).json({ ok: false, msg: 'Failed to cancel booking' });
  } finally {
    conn.release();
  }
});

router.get('/student/upcoming', ensureStudent, async (req, res) => {
  try {
    const pool = getPool();
    const user = req.session.user;
    const [rows] = await pool.query(
      `SELECT b.id AS booking_id, b.status, s.slot_date, s.start_time, s.end_time, s.advisor_id, u.name AS advisor_name
         FROM bookings b
         JOIN advisor_slots s ON s.id = b.slot_id
         LEFT JOIN users u ON u.id = s.advisor_id
         WHERE b.student_id = ? AND b.status = 'booked'
         ORDER BY s.slot_date, s.start_time`,
      [user.id]
    );
    const bookings = rows.map((booking) => {
      const start = combineDateTime(booking.slot_date, booking.start_time);
      const end = combineDateTime(booking.slot_date, booking.end_time);
      return {
        ...booking,
        start_at_iso: toIsoString(start),
        end_at_iso: toIsoString(end),
        start_at_formatted: formatDateTime(start),
        end_at_formatted: formatDateTime(end),
      };
    });
    res.json({ ok: true, bookings });
  } catch (error) {
    logRouteError('GET /api/student/upcoming', error);
    res.status(500).json({ ok: false, msg: 'Failed to load bookings' });
  }
});

router.get('/advisor/slots', ensureAdvisor, async (req, res) => {
  res.status(403).json({ ok: false, msg: 'Schedule is managed automatically' });
});

router.post('/advisor/slots', ensureAdvisor, async (req, res) => {
  res.status(403).json({ ok: false, msg: 'Manual slot creation disabled' });
});

router.put('/advisor/slots/:id', ensureAdvisor, async (req, res) => {
  res.status(403).json({ ok: false, msg: 'Manual slot updates disabled' });
});

router.delete('/advisor/slots/:id', ensureAdvisor, async (req, res) => {
  res.status(403).json({ ok: false, msg: 'Manual slot deletion disabled' });
});

router.get('/advisor/upcoming', ensureAdvisor, async (req, res) => {
  try {
    const pool = getPool();
    const user = req.session.user;
    const [rows] = await pool.query(
      `SELECT b.id AS booking_id, s.slot_date, s.start_time, s.end_time, b.status,
              u.name AS student_name, b.student_id
         FROM bookings b
         JOIN advisor_slots s ON s.id = b.slot_id
         LEFT JOIN users u ON u.id = b.student_id
         WHERE b.advisor_id = ? AND b.status = 'booked'
         ORDER BY s.slot_date, s.start_time`,
      [user.id]
    );
    const bookings = rows.map((booking) => {
      const start = combineDateTime(booking.slot_date, booking.start_time);
      const end = combineDateTime(booking.slot_date, booking.end_time);
      return {
        ...booking,
        start_at_iso: toIsoString(start),
        end_at_iso: toIsoString(end),
        start_at_formatted: formatDateTime(start),
        end_at_formatted: formatDateTime(end),
      };
    });
    res.json({ ok: true, bookings });
  } catch (error) {
    logRouteError('GET /api/advisor/upcoming', error);
    res.status(500).json({ ok: false, msg: 'Failed to load upcoming sessions' });
  }
});

module.exports = router;


