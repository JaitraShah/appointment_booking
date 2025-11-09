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
    let source;
    if (safeTime) {
      const hasTimezone = /\.?Z$/.test(safeTime) || /Z$/.test(date);
      source = `${date}T${safeTime}${hasTimezone ? '' : 'Z'}`;
    } else if (date.includes('T')) {
      source = date.endsWith('Z') ? date : `${date}Z`;
    } else {
      source = `${date}T00:00:00Z`;
    }
    const d = new Date(source);
    if (Number.isNaN(d.getTime())) return time ? `${date} ${time}` : date;
    return dateTimeFormatter.format(d);
  };

  const displayDateTime = (formatted, date, time) => formatted || formatDateTime(date, time);
  const isFuture = (iso, date, time) => {
    let source;
    if (iso) source = iso;
    else if (date && time) source = `${date}T${time}`;
    else if (date) source = `${date}T00:00:00`;
    if (!source) return false;
    const value = new Date(source.endsWith && source.endsWith('Z') ? source : `${source}Z`);
    if (Number.isNaN(value.getTime())) return false;
    return value.getTime() > Date.now();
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

  async function initSlotsPage() {
    const filterForm = document.getElementById('slot-filter');
    const tableBody = document.getElementById('slot-results');
    const feedback = document.getElementById('slot-feedback');
    const errorBlock = document.getElementById('slot-errors');
    if (!filterForm || !tableBody) return;

    const showInlineError = (msg) => {
      if (!errorBlock) return;
      errorBlock.textContent = msg;
      errorBlock.style.display = 'block';
    };

    const clearInlineError = () => {
      if (!errorBlock) return;
      errorBlock.style.display = 'none';
      errorBlock.textContent = '';
    };

    const load = async () => {
      clearInlineError();
      try {
        const formData = new FormData(filterForm);
        const params = new URLSearchParams();
        const advisor = (formData.get('advisor_id') || '').trim();
        const date = (formData.get('slot_date') || '').trim();
        if (advisor) params.append('advisorId', advisor);
        if (date) params.append('date', date);
        const data = await fetchJson(`/api/student/slots?${params.toString()}`);
        tableBody.innerHTML = '';
        if (!data.slots.length) {
          tableBody.innerHTML = '<tr><td colspan="4" class="muted">No available slots yet. Advisors can add new availability from their dashboard.</td></tr>';
          return;
        }
        data.slots.forEach((slot) => {
          const tr = document.createElement('tr');
          tr.innerHTML = `
            <td>${slot.advisor_name ? `${slot.advisor_name} (#${slot.advisor_id})` : `Advisor #${slot.advisor_id}`}</td>
            <td>${displayDateTime(slot.start_at_formatted, slot.slot_date, slot.start_time)}</td>
            <td>${displayDateTime(slot.end_at_formatted, slot.slot_date, slot.end_time)}</td>
            <td></td>`;
          const actionCell = tr.querySelector('td:last-child');
          const form = document.createElement('form');
          form.method = 'POST';
          form.action = '/student/bookings';
          form.innerHTML = `
            <input type="hidden" name="slot_id" value="${slot.id}">
            <button class="btn primary" type="submit"><i class="bi bi-calendar-plus"></i> Book</button>`;
          actionCell.appendChild(form);
          tableBody.appendChild(tr);
        });
      } catch (error) {
        message(feedback, 'error', error.message || 'Failed to load slots.');
        showInlineError(error.message || 'Unable to load slots. Try adjusting your filters.');
      }
    };

    filterForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      await load();
    });

    await load();
  }

  async function initUpcomingPage() {
    const tableBody = document.getElementById('upcoming-results');
    const feedback = document.getElementById('upcoming-feedback');
    if (!tableBody) return;
    const params = new URLSearchParams(window.location.search);
    const msg = params.get('msg');
    const type = params.get('type') || 'success';
    const error = params.get('error');
    if (msg) {
      message(feedback, type, msg);
      params.delete('msg');
      params.delete('type');
    } else if (error) {
      message(feedback, 'error', error);
      params.delete('error');
    }
    if ((msg || error) && window.history && typeof window.history.replaceState === 'function') {
      const next = params.toString();
      const target = next ? `${window.location.pathname}?${next}` : window.location.pathname;
      window.history.replaceState({}, document.title, target);
    }
    try {
      const data = await fetchJson('/api/student/upcoming');
      tableBody.innerHTML = '';
      if (!data.bookings.length) {
        tableBody.innerHTML = '<tr><td colspan="5" class="muted">No upcoming sessions yet. Book a slot to see it here.</td></tr>';
        return;
      }
      data.bookings.forEach((booking) => {
         const tr = document.createElement('tr');
         tr.innerHTML = `
           <td>${booking.advisor_name ? `${booking.advisor_name} (#${booking.advisor_id})` : `Advisor #${booking.advisor_id}`}</td>
           <td>${displayDateTime(booking.start_at_formatted, booking.slot_date, booking.start_time)}</td>
          <td>${displayDateTime(booking.end_at_formatted, booking.slot_date, booking.end_time)}</td>
          <td><span class="badge blue">${booking.status}</span></td>
          <td></td>`;
        const future = isFuture(booking.start_at_iso, booking.slot_date, booking.start_time);
        if (future && booking.status === 'booked') {
          const actionCell = tr.lastElementChild;
          const form = document.createElement('form');
          form.method = 'POST';
          form.action = `/student/bookings/${booking.booking_id}/cancel`;
          form.innerHTML = '<button class="btn danger" type="submit"><i class="bi bi-x-circle"></i> Cancel</button>';
          actionCell.appendChild(form);
        }
        tableBody.appendChild(tr);
      });
    } catch (error) {
      message(feedback, 'error', error.message || 'Failed to load bookings.');
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    initSlotsPage();
    initUpcomingPage();
  });
})();
