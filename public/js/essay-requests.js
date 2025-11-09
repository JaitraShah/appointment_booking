(() => {
  const statusStyles = {
    pending: { badge: 'amber', label: 'Pending' },
    accepted: { badge: 'blue', label: 'Accepted' },
    declined: { badge: 'red', label: 'Declined' },
    completed: { badge: 'green', label: 'Completed' },
  };

  const message = (el, type, text) => {
    if (!el) return;
    el.className = `banner ${type}`;
    el.textContent = text;
    el.style.display = 'block';
  };

  const escapeHtml = (value) => String(value || '').replace(/[&<>"']/g, (match) => {
    switch (match) {
      case '&': return '&amp;';
      case '<': return '&lt;';
      case '>': return '&gt;';
      case '"': return '&quot;';
      case '\'': return '&#39;';
      default: return match;
    }
  });

  const dateTimeFormatter = new Intl.DateTimeFormat('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: 'UTC',
  });

  const formatDateTime = (value) => {
    if (!value) return '';
    let source = value;
    if (typeof value === 'string' && !value.endsWith('Z') && value.includes('T')) {
      source = `${value}Z`;
    }
    const date = new Date(source);
    if (Number.isNaN(date.getTime())) return value;
    return dateTimeFormatter.format(date);
  };

  const displayDateTime = (formatted, fallback) => formatted || formatDateTime(fallback);

  const consumeQueryBanner = (bannerEl) => {
    if (!bannerEl) return;
    const params = new URLSearchParams(window.location.search);
    const msg = params.get('msg');
    const type = params.get('type') || 'success';
    const error = params.get('error');
    if (msg) {
      message(bannerEl, type, msg);
      params.delete('msg');
      params.delete('type');
    } else if (error) {
      message(bannerEl, 'error', error);
      params.delete('error');
    }
    const next = params.toString();
    if (window.history && typeof window.history.replaceState === 'function') {
      const target = next ? `${window.location.pathname}?${next}` : window.location.pathname;
      window.history.replaceState({}, document.title, target);
    }
  };

  async function fetchJson(url, options = {}) {
    const init = {
      credentials: 'same-origin',
      headers: { Accept: 'application/json', ...(options.headers || {}) },
      ...options,
    };
    if (init.body && !init.headers['Content-Type']) {
      init.headers['Content-Type'] = 'application/json';
    }
    const res = await fetch(url, init);
    const data = await res.json().catch(() => ({ ok: false, msg: 'Invalid response' }));
    if (!res.ok || data.ok === false) {
      throw new Error(data.msg || `Request failed (${res.status})`);
    }
    return data;
  }

  const actionSuccessCopy = {
    accept: 'Request accepted.',
    decline: 'Request declined.',
    complete: 'Request marked as completed.',
  };

  const renderBadge = (status) => {
    const meta = statusStyles[status] || { badge: 'gray', label: status };
    const span = document.createElement('span');
    span.className = `badge ${meta.badge}`;
    span.textContent = meta.label;
    return span;
  };

  async function initStudentForm() {
    const form = document.getElementById('essay-request-form');
    if (!form) return;
    const alumniSelect = document.getElementById('alumni_id');
    const feedback = document.getElementById('essay-request-feedback');
    consumeQueryBanner(feedback);

    const clearFieldErrors = () => {
      form.querySelectorAll('.form-error').forEach((node) => {
        node.textContent = '';
        node.classList.remove('show');
      });
      form.querySelectorAll('.input').forEach((input) => {
        input.classList.remove('error');
        input.removeAttribute('aria-invalid');
      });
    };

    const showFieldError = (name, messageText) => {
      const errorEl = form.querySelector(`.form-error[data-error-for="${name}"]`);
      const fieldEl = form.querySelector(`[name="${name}"]`);
      if (errorEl) {
        errorEl.textContent = messageText;
        errorEl.classList.add('show');
      }
      if (fieldEl) {
        fieldEl.classList.add('error');
        fieldEl.setAttribute('aria-invalid', 'true');
      }
    };

    form.addEventListener('input', (event) => {
      if (!event.target.matches('.input')) return;
      const { name } = event.target;
      const errorEl = form.querySelector(`.form-error[data-error-for="${name}"]`);
      if (errorEl) {
        errorEl.textContent = '';
        errorEl.classList.remove('show');
      }
      event.target.classList.remove('error');
      event.target.removeAttribute('aria-invalid');
    });

    try {
      const { data } = await fetchJson('/api/alumni');
      alumniSelect.innerHTML = '<option value="">Select an alumni</option>';
      if (!data || !data.length) {
        alumniSelect.innerHTML = '<option value="">No alumni available right now</option>';
        alumniSelect.disabled = true;
      } else {
        data.forEach((alumni) => {
          const option = document.createElement('option');
          option.value = alumni.id;
          option.textContent = `${alumni.name} (${alumni.graduation_year || 'Alumni'})`;
          alumniSelect.appendChild(option);
        });
      }
    } catch (error) {
      alumniSelect.innerHTML = '<option value="">Failed to load alumni</option>';
      alumniSelect.disabled = true;
      message(feedback, 'error', error.message || 'Unable to load alumni list.');
    }

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      clearFieldErrors();
      const formData = new FormData(form);
      const payload = {
        alumni_id: (formData.get('alumni_id') || '').trim(),
        title: (formData.get('title') || '').trim(),
        description: (formData.get('description') || '').trim(),
        student_note: (formData.get('student_note') || '').trim(),
      };
      let hasError = false;
      if (!payload.alumni_id) {
        showFieldError('alumni_id', 'Please select an alumni reviewer.');
        hasError = true;
      }
      if (!payload.title) {
        showFieldError('title', 'Title is required.');
        hasError = true;
      }
      if (hasError) {
        message(feedback, 'error', 'Please fix the highlighted fields.');
        return;
      }
      message(feedback, 'info', 'Submitting request...');
      try {
        await fetchJson('/student/essay-requests', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        window.location.href = '/student/essay-requests?msg=' + encodeURIComponent('Essay request submitted') + '&type=success';
      } catch (error) {
        if (/alumni/i.test(error.message)) {
          showFieldError('alumni_id', error.message);
        } else if (/title/i.test(error.message)) {
          showFieldError('title', error.message);
        } else {
          showFieldError('description', error.message);
        }
        message(feedback, 'error', error.message || 'Failed to submit request.');
      }
    });
  }

  async function initStudentList() {
    const tableBody = document.getElementById('student-essay-requests-body');
    if (!tableBody) return;
    const emptyState = document.getElementById('student-essay-requests-empty');
    const feedback = document.getElementById('student-requests-feedback');
    consumeQueryBanner(feedback);

    try {
      const { data } = await fetchJson('/student/essay-requests');
      tableBody.innerHTML = '';
      if (!data || !data.length) {
        if (emptyState) emptyState.style.display = 'block';
        return;
      }
      if (emptyState) emptyState.style.display = 'none';
      data.forEach((item) => {
        const tr = document.createElement('tr');

        const titleTd = document.createElement('td');
        titleTd.innerHTML = `<strong>${escapeHtml(item.title)}</strong>`;

        const alumniTd = document.createElement('td');
        const alumniName = item.alumni_name ? escapeHtml(item.alumni_name) : `Alumni #${item.alumni_id}`;
        alumniTd.innerHTML = `<div class="stacked"><span>${alumniName}</span>${item.alumni_email ? `<span class="muted" style="font-size:12px;">${escapeHtml(item.alumni_email)}</span>` : ''}</div>`;

        const createdTd = document.createElement('td');
        createdTd.textContent = displayDateTime(item.created_at_formatted, item.created_at_iso || item.created_at);

        const statusTd = document.createElement('td');
        statusTd.appendChild(renderBadge(item.status));

        tr.appendChild(titleTd);
        tr.appendChild(alumniTd);
        tr.appendChild(createdTd);
        tr.appendChild(statusTd);

        tableBody.appendChild(tr);
      });
    } catch (error) {
      tableBody.innerHTML = '<tr><td colspan="4" class="muted">Unable to load requests right now.</td></tr>';
      message(feedback, 'error', error.message || 'Failed to load requests.');
    }
  }

  function buildActionsCell(request, onAction) {
    const td = document.createElement('td');
    td.className = 'table-actions';

    const makeButton = (label, cls, action) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `btn ${cls}`;
      btn.textContent = label;
      btn.addEventListener('click', () => onAction(action, request, btn));
      return btn;
    };

    if (request.status === 'pending') {
      td.appendChild(makeButton('Accept', 'success', 'accept'));
      td.appendChild(makeButton('Decline', 'danger', 'decline'));
    } else if (request.status === 'accepted') {
      td.appendChild(makeButton('Complete', 'primary', 'complete'));
    } else {
      const note = document.createElement('span');
      note.className = 'muted muted-small';
      note.textContent = 'No actions available';
      td.appendChild(note);
    }

    return td;
  }

  async function initAlumniList() {
    const tableBody = document.getElementById('alumni-requests-body');
    if (!tableBody) return;
    const emptyState = document.getElementById('alumni-requests-empty');
    const feedback = document.getElementById('alumni-requests-feedback');
    consumeQueryBanner(feedback);

    const load = async () => {
      try {
        const { data } = await fetchJson('/alumni/requests');
        tableBody.innerHTML = '';
        if (!data || !data.length) {
          if (emptyState) emptyState.style.display = 'block';
          return;
        }
        if (emptyState) emptyState.style.display = 'none';

        data.forEach((item) => {
          const tr = document.createElement('tr');

          const studentTd = document.createElement('td');
          studentTd.innerHTML = `<div class="stacked"><strong>${escapeHtml(item.student_name || `Student #${item.student_id}`)}</strong>${item.student_email ? `<span class="muted" style="font-size:12px;">${escapeHtml(item.student_email)}</span>` : ''}</div>`;

          const titleTd = document.createElement('td');
          titleTd.innerHTML = `<strong>${escapeHtml(item.title)}</strong>`;

          const detailTd = document.createElement('td');
          const description = item.description ? `<div>${escapeHtml(item.description)}</div>` : '';
          const note = item.student_note ? `<div class="detail-note">Student note: ${escapeHtml(item.student_note)}</div>` : '';
          const alumniNote = item.alumni_note ? `<div class="detail-note">Your note: ${escapeHtml(item.alumni_note)}</div>` : '';
          const timelineMeta = item.created_at_formatted
            ? `<span class="muted-small">Submitted ${item.created_at_formatted}${item.updated_at_formatted ? ` • Updated ${item.updated_at_formatted}` : ''}</span>`
            : (item.created_at ? `<span class="muted-small">Submitted ${formatDateTime(item.created_at)}${item.updated_at ? ` • Updated ${formatDateTime(item.updated_at)}` : ''}</span>` : '');
          detailTd.innerHTML = `<div class="stacked">${description || '<span class="muted">No description provided.</span>'}${note}${alumniNote}${timelineMeta}</div>`;

          const statusTd = document.createElement('td');
          statusTd.appendChild(renderBadge(item.status));

          const actionsTd = buildActionsCell(item, async (action, request, btn) => {
            const previous = btn.textContent;
            btn.disabled = true;
            btn.textContent = `${previous}…`;
            try {
              let alumniNoteInput = '';
              if (action === 'accept' || action === 'complete') {
                alumniNoteInput = window.prompt('Add a note for the student (optional):', '');
                if (alumniNoteInput === null) {
                  btn.disabled = false;
                  btn.textContent = previous;
                  return;
                }
              } else if (action === 'decline') {
                const shouldDecline = window.confirm('Decline this request?');
                if (!shouldDecline) {
                  btn.disabled = false;
                  btn.textContent = previous;
                  return;
                }
              }
              await fetchJson(`/alumni/requests/${request.id}/${action}`, {
                method: 'POST',
                body: JSON.stringify({ alumni_note: alumniNoteInput || undefined }),
              });
              message(feedback, 'success', actionSuccessCopy[action] || 'Request updated.');
              await load();
            } catch (error) {
              message(feedback, 'error', error.message || 'Failed to update request.');
            } finally {
              btn.disabled = false;
              btn.textContent = previous;
            }
          });

          tr.appendChild(studentTd);
          tr.appendChild(titleTd);
          tr.appendChild(detailTd);
          tr.appendChild(statusTd);
          tr.appendChild(actionsTd);

          tableBody.appendChild(tr);
        });
      } catch (error) {
        tableBody.innerHTML = '<tr><td colspan="5" class="muted">Unable to load requests right now.</td></tr>';
        message(feedback, 'error', error.message || 'Failed to load requests.');
      }
    };

    await load();
  }

  document.addEventListener('DOMContentLoaded', () => {
    initStudentForm();
    initStudentList();
    initAlumniList();
  });
})();

