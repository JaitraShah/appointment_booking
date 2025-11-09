const JSON_HEADERS = { 'Content-Type': 'application/json' };
const dateTimeFormatter = new Intl.DateTimeFormat('en-GB', {
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
  timeZone: 'UTC',
});

async function api(path, options = {}) {
  const res = await fetch(path, {
    headers: JSON_HEADERS,
    credentials: 'same-origin',
    ...options,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.ok === false) {
    const message = json.msg || res.statusText || `Request failed (${res.status})`;
    const error = new Error(message);
    error.status = res.status;
    throw error;
  }
  return json;
}

function dataOrThrow(response) {
  return typeof response.data === 'undefined' ? response : response.data;
}

function setBanner(id, msg, type) {
  const el = document.getElementById(id);
  if (!el) return;
  el.className = `banner ${type}`;
  el.textContent = msg;
  el.style.display = 'block';
}
const info = (id, msg) => setBanner(id, msg, 'info');
const success = (id, msg) => setBanner(id, msg, 'success');
const error = (id, msg) => setBanner(id, msg, 'error');

function dropdownInit() {
  document.querySelectorAll('.dropdown > button').forEach((btn) => {
    btn.addEventListener('click', () => {
      const menu = btn.parentElement.querySelector('.dropdown-menu');
      if (menu) menu.classList.toggle('show');
    });
  });
}

function formatDateTime(formatted, iso, date, time) {
  if (formatted) return formatted;
  const source = iso
    || (date && time ? `${date}T${time}` : (date ? `${date}T00:00:00` : ''));
  if (!source) return '';
  const value = new Date(source.endsWith('Z') ? source : `${source}Z`);
  if (Number.isNaN(value.getTime())) return source;
  return dateTimeFormatter.format(value);
}

function isFuture(iso, date, time) {
  const source = iso
    || (date && time ? `${date}T${time}` : (date ? `${date}T00:00:00` : null));
  if (!source) return false;
  return new Date(source.endsWith('Z') ? source : `${source}Z`) > new Date();
}

async function guard() {
  try {
    const me = await api('/api/me');
    const user = me.data || null;
    const locationPath = window.location.pathname;
    if (!user) {
      if (!/index\.html$|\/$|register\.html$/.test(locationPath)) window.location.href = '/index.html';
    } else if (/index\.html$|\/$|register\.html$/.test(locationPath)) {
      if (user.role === 'Student') window.location.href = '/student-dashboard.html';
      else if (user.role === 'Alumni') window.location.href = '/alumni-dashboard.html';
      else if (user.role === 'Advisor') window.location.href = '/advisor-dashboard.html';
    }
    return user;
  } catch (e) {
    console.error('Unable to determine auth state', e);
    return null;
  }
}

async function onHeaderCommon() {
  dropdownInit();
  document.getElementById('logoutBtn')?.addEventListener('click', async () => {
    try {
      await api('/api/logout', { method: 'POST' });
    } catch (e) {
      console.warn('Logout failed', e);
    } finally {
      window.location.href = '/index.html?msg=Logged%20out';
    }
  });
}

async function onIndex() {
  const form = document.getElementById('loginForm');
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const payload = {
      email: form.email.value.trim(),
      password: form.password.value,
    };
    try {
      const res = await api('/api/login', { method: 'POST', body: JSON.stringify(payload) });
      const role = res.data?.role;
      if (role === 'Student') window.location.href = '/student-dashboard.html?msg=Welcome';
      else if (role === 'Alumni') window.location.href = '/alumni-dashboard.html?msg=Welcome';
      else if (role === 'Advisor') window.location.href = '/advisor-dashboard.html?msg=Welcome';
      else window.location.href = '/index.html?msg=Logged%20in';
    } catch (e) {
      error('msg', e.message);
    }
  });
}

async function onRegister() {
  const roleSelect = document.getElementById('role');
  const blocks = {
    Student: document.getElementById('student-fields'),
    Alumni: document.getElementById('alumni-fields'),
    Advisor: document.getElementById('advisor-fields'),
  };
  const updateBlocks = () => {
    const value = roleSelect.value;
    Object.keys(blocks).forEach((key) => {
      blocks[key].style.display = key === value ? 'block' : 'none';
    });
  };
  roleSelect.addEventListener('change', updateBlocks);
  updateBlocks();

  const form = document.getElementById('regForm');
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const payload = {
      name: form.name.value.trim(),
      email: form.email.value.trim(),
      password: form.password.value,
      role: form.role.value,
    };
    if (payload.role === 'Student') {
      payload.major = form.major.value.trim();
      payload.year = form.year.value;
    } else if (payload.role === 'Alumni') {
      payload.graduation_year = form.graduation_year.value.trim();
      payload.expertise = form.expertise.value.trim();
    } else if (payload.role === 'Advisor') {
      payload.specialization = form.specialization.value.trim();
      payload.years_experience = form.years_experience.value.trim();
    }
    try {
      await api('/api/register', { method: 'POST', body: JSON.stringify(payload) });
      window.location.href = '/index.html?msg=Registered%20successfully';
    } catch (e) {
      error('msg', e.message);
    }
  });
}

async function onStudent() {
  await onHeaderCommon();
  const advisorWrap = document.getElementById('advisors');
  const essayForm = document.getElementById('essayForm');
  const sessionsWrap = document.getElementById('mySessions');
  const essaysWrap = document.getElementById('myEssays');

  const loadSessions = async () => {
    sessionsWrap.innerHTML = '<div class="muted">Loading...</div>';
    try {
      const { bookings = [] } = await api('/api/student/upcoming');
      sessionsWrap.innerHTML = '';
      if (!bookings.length) {
        sessionsWrap.innerHTML = '<div class="muted">No upcoming sessions yet.</div>';
        return;
      }
      bookings.forEach((booking) => {
        const start = formatDateTime(booking.start_at_formatted, booking.start_at_iso, booking.slot_date, booking.start_time);
        const future = isFuture(booking.start_at_iso, booking.slot_date, booking.start_time);
        const row = document.createElement('div');
        row.className = 'row spread';
        row.style.display = 'flex';
        row.style.justifyContent = 'space-between';
        row.innerHTML = `
          <div>
            <div><strong>${booking.advisor_name || 'Advisor'}</strong></div>
            <div class="muted">${start} — <span class="badge blue">${booking.status}</span></div>
          </div>
          <div>${future ? '<button class="btn danger cancel">Cancel</button>' : ''}</div>`;
        row.querySelector('.cancel')?.addEventListener('click', async () => {
          try {
            await api(`/api/student/bookings/${booking.booking_id}/cancel`, { method: 'POST' });
            success('msg', 'Booking cancelled');
            await loadSessions();
          } catch (e) {
            error('msg', e.message);
          }
        });
        sessionsWrap.appendChild(row);
      });
    } catch (e) {
      sessionsWrap.innerHTML = '<div class="muted">Unable to load sessions.</div>';
      error('msg', e.message);
    }
  };

  const loadEssays = async () => {
    essaysWrap.innerHTML = '<div class="muted">Loading...</div>';
    try {
      const essays = dataOrThrow(await api('/api/my/essays'));
      essaysWrap.innerHTML = '';
      if (!essays.length) {
        essaysWrap.innerHTML = '<div class="muted">No essay requests yet.</div>';
        return;
      }
      essays.forEach((essay) => {
        const submitted = formatDateTime(essay.submitted_at_formatted, essay.submitted_at_iso);
        const badge = essay.status === 'completed' ? 'green' : (essay.status === 'assigned' ? 'blue' : 'amber');
        const block = document.createElement('div');
        block.innerHTML = `
          <div><strong>${essay.title}</strong></div>
          <div class="muted">Submitted: ${submitted || '—'}</div>
          <div class="muted">Status: <span class="badge ${badge}">${essay.status}</span></div>
          ${essay.status === 'completed' ? `<div class="mt-2">Rating: ${essay.rating || '-'} / 5</div><div class="muted">Feedback: ${essay.feedback || 'N/A'}</div>` : ''}`;
        essaysWrap.appendChild(block);
      });
    } catch (e) {
      essaysWrap.innerHTML = '<div class="muted">Unable to load essay requests.</div>';
      error('msg', e.message);
    }
  };

  const loadAdvisors = async () => {
    advisorWrap.innerHTML = '<div class="muted">Loading advisors...</div>';
    try {
      const advisors = dataOrThrow(await api('/api/advisors'));
      advisorWrap.innerHTML = '';
      if (!advisors.length) {
        advisorWrap.innerHTML = '<div class="muted">No advisors found.</div>';
        return;
      }
      advisors.forEach((advisor) => {
        const card = document.createElement('div');
        card.className = 'card';
        card.innerHTML = `
          <div class="row" style="display:flex; gap:12px; align-items:center;">
            <div class="avatar-icon"><i class="bi bi-person-circle"></i></div>
            <div>
              <div style="font-weight:600;">${advisor.name}</div>
              <div class="muted">${advisor.specialization || 'Advisor'}</div>
            </div>
          </div>
          <div class="mt-3">
            <button class="btn secondary view-slots">View Slots</button>
          </div>
          <div class="slots mt-2"></div>`;
        const slotsContainer = card.querySelector('.slots');
        card.querySelector('.view-slots').addEventListener('click', async () => {
          slotsContainer.innerHTML = 'Loading...';
          try {
            const { slots = [] } = await api(`/api/student/slots?advisorId=${advisor.id}`);
            if (!slots.length) {
              slotsContainer.innerHTML = '<div class="muted">No available slots yet. Ask your advisor to publish availability or run setup.</div>';
              return;
            }
            slotsContainer.innerHTML = '';
            const form = document.createElement('form');
            form.className = 'stacked';
            const select = document.createElement('select');
            select.className = 'input';
            select.name = 'slot_id';
            const defaultOption = document.createElement('option');
            defaultOption.value = '';
            defaultOption.textContent = 'Select a time';
            select.appendChild(defaultOption);

            slots.forEach((slot) => {
              const option = document.createElement('option');
              option.value = slot.id;
              const start = formatDateTime(slot.start_at_formatted, slot.start_at_iso, slot.slot_date, slot.start_time);
              const end = formatDateTime(slot.end_at_formatted, slot.end_at_iso, slot.slot_date, slot.end_time);
              option.textContent = `${start} → ${end}`;
              select.appendChild(option);
            });

            const submitBtn = document.createElement('button');
            submitBtn.type = 'submit';
            submitBtn.className = 'btn primary';
            submitBtn.innerHTML = '<i class="bi bi-calendar-check"></i> Book selected slot';

            form.appendChild(select);
            form.appendChild(submitBtn);
            const feedback = document.createElement('div');
            feedback.className = 'muted-small';
            feedback.style.marginTop = '8px';
            form.appendChild(feedback);
            form.addEventListener('submit', async (event) => {
              event.preventDefault();
              if (!select.value) {
                feedback.textContent = 'Please choose a slot before booking.';
                feedback.className = 'form-error show';
                return;
              }
              feedback.className = 'muted-small';
              feedback.textContent = 'Booking...';
              try {
                await api('/api/student/bookings', { method: 'POST', body: JSON.stringify({ slot_id: parseInt(select.value, 10) }) });
                window.location.href = '/student/upcoming?msg=Session%20booked%20successfully&type=success';
              } catch (e) {
                feedback.className = 'form-error show';
                feedback.textContent = e.message || 'Unable to book slot';
              }
            });

            slotsContainer.appendChild(form);
          } catch (e) {
            slotsContainer.innerHTML = '<div class="muted">Unable to load slots.</div>';
            error('msg', e.message);
          }
        });
        advisorWrap.appendChild(card);
      });
    } catch (e) {
      advisorWrap.innerHTML = '<div class="muted">Unable to load advisors.</div>';
      error('msg', e.message);
    }
  };

  essayForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const payload = {
      title: essayForm.title.value.trim(),
      content: essayForm.content.value.trim(),
      filename: essayForm.file.value.split('\\').pop() || '',
    };
    if (!payload.title || !payload.content) {
      error('msg', 'Title and content are required');
      return;
    }
    try {
      await api('/api/essays/submit', { method: 'POST', body: JSON.stringify(payload) });
      window.location.href = '/student/essay-requests?msg=Essay%20submitted&type=success';
    } catch (e) {
      error('msg', e.message);
    }
  });

  await Promise.all([loadAdvisors(), loadSessions(), loadEssays()]);
}

async function onAlumni() {
  await onHeaderCommon();
  const pendingWrap = document.getElementById('pendingEssays');
  const assignedWrap = document.getElementById('assignedEssays');
  const completedWrap = document.getElementById('completedEssays');

  async function loadPending() {
    pendingWrap.innerHTML = '';
    try {
      const res = await api('/api/essays/pending');
      const essays = dataOrThrow(res);
      if (!essays.length) {
        pendingWrap.innerHTML = '<div class="muted">No pending requests</div>';
        return;
      }
      essays.forEach((essay) => {
        const card = document.createElement('div');
        card.className = 'card';
        const submitted = formatDateTime(essay.submitted_at_formatted, essay.submitted_at_iso);
        card.innerHTML = `
          <div class="row spread" style="display:flex; justify-content:space-between; align-items:flex-start;">
            <div>
              <strong>${essay.title}</strong>
              <div class="muted">By ${essay.student_name} — ${submitted || 'Just now'}</div>
              <div class="mt-2 muted">${essay.content || ''}</div>
            </div>
            <div><button class="btn success accept">Accept</button></div>
          </div>`;
        card.querySelector('.accept').addEventListener('click', async () => {
          try {
            await api('/api/essays/accept', { method: 'POST', body: JSON.stringify({ essayId: essay.id }) });
            success('msg', 'Essay accepted');
            await Promise.all([loadPending(), loadAssigned()]);
          } catch (e) {
            error('msg', e.message);
          }
        });
        pendingWrap.appendChild(card);
      });
    } catch (e) {
      pendingWrap.innerHTML = '<div class="muted">Unable to load requests.</div>';
      error('msg', e.message);
    }
  }

  async function loadAssigned() {
    assignedWrap.innerHTML = '';
    try {
      const res = await api('/api/my/essays');
      const payload = dataOrThrow(res);
      const essays = payload.assigned || [];
      if (!essays.length) {
        assignedWrap.innerHTML = '<div class="muted">No assigned reviews</div>';
        return;
      }
      essays.forEach((essay) => {
        const submitted = formatDateTime(essay.submitted_at_formatted, essay.submitted_at_iso);
        const card = document.createElement('div');
        card.className = 'card';
        card.innerHTML = `
          <div><strong>${essay.title}</strong></div>
          <div class="muted">Student: ${essay.student_name} • Submitted: ${submitted || '—'}</div>
          <div class="mt-2" style="white-space:pre-wrap;">${essay.content || ''}</div>
          <form class="mt-3 complete-form">
            <div class="grid cols-2">
              <div class="field">
                <label class="label" for="rating-${essay.id}">Rating (1-5)</label>
                <input class="input" id="rating-${essay.id}" name="rating" type="number" min="1" max="5" required>
              </div>
              <div class="field">
                <label class="label" for="feedback-${essay.id}">Feedback</label>
                <input class="input" id="feedback-${essay.id}" name="feedback" required>
              </div>
            </div>
            <button class="btn primary" type="submit">Submit Review</button>
          </form>`;
        card.querySelector('.complete-form').addEventListener('submit', async (event) => {
          event.preventDefault();
          const form = event.currentTarget;
          const formData = new FormData(form);
          const payload = {
            essayId: essay.id,
            rating: formData.get('rating'),
            feedback: formData.get('feedback'),
          };
          try {
            await api('/api/essays/complete', { method: 'POST', body: JSON.stringify(payload) });
            success('msg', 'Review submitted');
            await Promise.all([loadAssigned(), loadCompleted()]);
          } catch (e) {
            error('msg', e.message);
          }
        });
        assignedWrap.appendChild(card);
      });
    } catch (e) {
      assignedWrap.innerHTML = '<div class="muted">Unable to load assigned essays.</div>';
      error('msg', e.message);
    }
  }

  async function loadCompleted() {
    completedWrap.innerHTML = '';
    try {
      const res = await api('/api/my/essays');
      const payload = dataOrThrow(res);
      const essays = payload.completed || [];
      if (!essays.length) {
        completedWrap.innerHTML = '<div class="muted">No completed reviews yet</div>';
        return;
      }
      essays.forEach((essay) => {
        const completed = formatDateTime(essay.completed_at_formatted, essay.completed_at_iso);
        const row = document.createElement('div');
        row.className = 'row spread';
        row.style.display = 'flex';
        row.style.justifyContent = 'space-between';
        row.innerHTML = `
          <div>
            <div><strong>${essay.title}</strong></div>
            <div class="muted">Student: ${essay.student_name} — Completed: ${completed || '—'}</div>
          </div>
          <div>Rating: <span class="badge green">${essay.rating || '-'}/5</span></div>`;
        completedWrap.appendChild(row);
      });
    } catch (e) {
      completedWrap.innerHTML = '<div class="muted">Unable to load completed reviews.</div>';
      error('msg', e.message);
    }
  }

  await Promise.all([loadPending(), loadAssigned(), loadCompleted()]);
}

async function onAdvisor() {
  await onHeaderCommon();
  const upcomingWrap = document.getElementById('upcoming');
  const refreshButton = document.getElementById('refreshSchedule');

  async function renderUpcoming() {
    upcomingWrap.innerHTML = '<div class="muted">Loading...</div>';
    try {
      const { bookings = [] } = await api('/api/advisor/upcoming');
      upcomingWrap.innerHTML = '';
      if (!bookings.length) {
        upcomingWrap.innerHTML = '<div class="muted">No upcoming sessions yet.</div>';
        return;
      }
      bookings.forEach((booking) => {
        const start = formatDateTime(booking.start_at_formatted, booking.start_at_iso, booking.slot_date, booking.start_time);
        const row = document.createElement('div');
        row.className = 'row spread';
        row.style.display = 'flex';
        row.style.justifyContent = 'space-between';
        row.innerHTML = `
          <div>
            <strong>${start}</strong>
            <div class="muted">Student: ${booking.student_name || '—'} • <span class="badge blue">${booking.status}</span></div>
          </div>
          <div></div>`;
        upcomingWrap.appendChild(row);
      });
    } catch (e) {
      upcomingWrap.innerHTML = '<div class="muted">Unable to load upcoming sessions.</div>';
      error('msg', e.message);
    }
  }

  refreshButton?.addEventListener('click', async () => {
    await renderUpcoming();
  });

  await renderUpcoming();
}

async function onProfile() {
  await onHeaderCommon();
  try {
    const res = await api('/api/profile');
    const { user, roleData } = res.data;
    document.getElementById('avatarImg').src = user.avatar || 'assets/images/profile1.jpg';
    document.getElementById('nameTxt').textContent = user.name;
    document.getElementById('emailTxt').textContent = user.email;
    document.getElementById('roleTxt').textContent = user.role;
    const form = document.getElementById('profileForm');
    form.name.value = user.name;
    form.avatar.value = user.avatar || '';
    const roleBlock = document.getElementById('roleBlock');
    if (user.role === 'Student') {
      roleBlock.innerHTML = `<div class="grid cols-2 mt-3">
        <div class="field"><label class="label">Major</label><input class="input" name="major" value="${roleData.major || ''}"></div>
        <div class="field"><label class="label">Year</label><select class="input" name="year">${['Freshman', 'Sophomore', 'Junior', 'Senior'].map((year) => `<option ${roleData.year === year ? 'selected' : ''}>${year}</option>`).join('')}</select></div>
      </div>`;
    } else if (user.role === 'Alumni') {
      roleBlock.innerHTML = `<div class="grid cols-2 mt-3">
        <div class="field"><label class="label">Graduation Year</label><input class="input" name="graduation_year" value="${roleData.graduation_year || ''}"></div>
        <div class="field"><label class="label">Expertise</label><input class="input" name="expertise" value="${roleData.expertise || ''}"></div>
      </div>`;
    } else if (user.role === 'Advisor') {
      roleBlock.innerHTML = `<div class="grid cols-2 mt-3">
        <div class="field"><label class="label">Specialization</label><input class="input" name="specialization" value="${roleData.specialization || ''}"></div>
        <div class="field"><label class="label">Years Experience</label><input class="input" name="years_experience" value="${roleData.years_experience || 0}"></div>
      </div>`;
    }
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const formData = new FormData(form);
      const payload = Object.fromEntries(formData.entries());
      try {
        await api('/api/profile', { method: 'POST', body: JSON.stringify(payload) });
        success('msg', 'Profile updated');
      } catch (e) {
        error('msg', e.message);
      }
    });
  } catch (e) {
    error('msg', e.message);
  }
}

document.addEventListener('DOMContentLoaded', async () => {
  const user = await guard();
  const msg = new URLSearchParams(window.location.search).get('msg');
  if (msg) info('msg', msg);
  const path = window.location.pathname;
  if (/index\.html$|\/$/.test(path)) onIndex();
  else if (/register\.html$/.test(path)) onRegister();
  else if (/student-dashboard\.html$/.test(path)) onStudent();
  else if (/alumni-dashboard\.html$/.test(path)) onAlumni();
  else if (/advisor-dashboard\.html$/.test(path)) onAdvisor();
  else if (/profile\.html$/.test(path)) onProfile();
});
