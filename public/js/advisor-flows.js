(() => {
  const message = (el, type, text) => {
    if (!el) return;
    el.className = `banner ${type}`;
    el.textContent = text;
    el.style.display = 'block';
  };

  const dateTimeFormatter = new Intl.DateTimeFormat('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: 'UTC',
  });

  const formatDateTime = (date, time) => {
    if (!date) return '';
    const safeTime = time ? (time.length === 5 ? `${time}:00` : time) : null;
    const source = safeTime ? `${date}T${safeTime}Z` : `${date}T00:00:00Z`;
    const parsed = new Date(source);
    if (Number.isNaN(parsed.getTime())) return time ? `${date} ${time}` : date;
    return dateTimeFormatter.format(parsed);
  };

  async function fetchJson(url, options = {}) {
    const res = await fetch(url, {
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      ...options,
    });
    const data = await res.json().catch(() => ({ ok: false, msg: 'Invalid response' }));
    if (!res.ok || data.ok === false) throw new Error(data.msg || `Request failed (${res.status})`);
    return data;
  }

  async function initAdvisorUpcomingPage() {
    const tableBody = document.getElementById('advisor-upcoming-results');
    const feedback = document.getElementById('advisor-upcoming-feedback');
    if (!tableBody) return;
    try {
      const data = await fetchJson('/api/advisor/upcoming');
      tableBody.innerHTML = '';
      if (!data.bookings.length) {
        tableBody.innerHTML = '<tr><td colspan="4" class="muted">No booked sessions yet.</td></tr>';
        return;
      }
      data.bookings.forEach((booking) => {
        const tr = document.createElement('tr');
        tr.innerHTML = `
          <td>${booking.student_name ? `${booking.student_name}` : `Student #${booking.student_id}`}</td>
          <td>${formatDateTime(booking.slot_date, booking.start_time)}</td>
          <td>${formatDateTime(booking.slot_date, booking.end_time)}</td>
          <td><span class="badge blue">${booking.status}</span></td>`;
        tableBody.appendChild(tr);
      });
    } catch (error) {
      message(feedback, 'error', error.message || 'Failed to load upcoming sessions');
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    initAdvisorUpcomingPage();
  });
})();
