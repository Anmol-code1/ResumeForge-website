const $ = id => document.getElementById(id);
let csrfToken = '';
let pendingApproveOrder = null;

function el(tag, text, cls) {
  const n = document.createElement(tag);
  if (text !== undefined && text !== null) n.textContent = text;
  if (cls) n.className = cls;
  return n;
}

function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.remove('show'), 2600);
}

async function adminFetch(url, opts = {}) {
  const headers = { ...(opts.headers || {}) };
  if (opts.body && typeof opts.body === 'string' && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }
  if (csrfToken && opts.method && opts.method !== 'GET') {
    headers['X-CSRF-Token'] = csrfToken;
  }
  const res = await fetch(url, { ...opts, headers });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) {
    location.replace('/admin/login');
    throw new Error('Authentication required.');
  }
  if (!res.ok) {
    const err = new Error(data.error || `Error ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return data;
}

function renderStats(stats, pkgSales) {
  const cards = [
    ['Registered Users', stats.totalUsers],
    ['Saved Resumes', stats.totalResumes],
    ['Total Orders', stats.totalOrders],
    ['Pending Verifications', stats.pendingVerifications],
    ['Approved Payments', stats.approvedPayments],
    ['Rejected Payments', stats.rejectedPayments],
    ['Refunded Payments', stats.refundedPayments],
    ['Today Revenue', `₹${stats.todayRevenueInr}`],
    ['Monthly Revenue', `₹${stats.monthRevenueInr}`],
    ['Total Verified Revenue', `₹${stats.totalRevenueInr}`],
    ['Pending Services', stats.pendingServices],
    ['Completed Services', stats.completedServices]
  ];
  const grid = $('adminStatsGrid');
  grid.replaceChildren();
  cards.forEach(([label, val]) => {
    const c = el('div', null, 'card');
    c.style.marginBottom = '0';
    const l = el('div', label);
    l.style.fontSize = '12px';
    l.style.color = '#64748b';
    l.style.fontWeight = '700';
    const v = el('div', String(val));
    v.style.fontSize = '24px';
    v.style.fontWeight = '800';
    v.style.marginTop = '4px';
    c.append(l, v);
    grid.append(c);
  });

  const pkgBody = $('packageSalesBody');
  pkgBody.replaceChildren();
  if (!pkgSales.length) {
    const tr = el('tr');
    const td = el('td', 'No package sales yet.');
    td.colSpan = 3;
    tr.append(td);
    pkgBody.append(tr);
  } else {
    pkgSales.forEach(p => {
      const tr = el('tr');
      tr.append(el('td', p.package_name), el('td', String(p.approved_count)), el('td', `₹${p.revenue_inr}`));
      pkgBody.append(tr);
    });
  }
}

async function loadOrders() {
  const params = new URLSearchParams();
  if ($('ordSearch').value.trim()) params.set('q', $('ordSearch').value.trim());
  if ($('ordStatusFilter').value) params.set('status', $('ordStatusFilter').value);
  if ($('ordFromDate').value) params.set('from', String(new Date($('ordFromDate').value).getTime()));
  if ($('ordToDate').value) params.set('to', String(new Date($('ordToDate').value).getTime() + 86399999));

  const data = await adminFetch(`/api/admin/orders?${params.toString()}`);
  const tbody = $('adminOrdersBody');
  tbody.replaceChildren();

  if (!data.orders.length) {
    const tr = el('tr');
    const td = el('td', 'No matching orders.');
    td.colSpan = 6;
    tr.append(td);
    tbody.append(tr);
    return;
  }

  for (const o of data.orders) {
    const tr = el('tr');
    tr.append(el('td', o.order_code));
    const custTd = el('td');
    custTd.append(el('strong', o.customer_name || '—'), el('div', o.customer_email || '—'));
    custTd.lastChild.style.fontSize = '11px';
    custTd.lastChild.style.color = '#64748b';
    tr.append(custTd);

    const pkgTd = el('td');
    pkgTd.append(el('div', o.package_name), el('strong', `₹${o.amount_inr}`));
    tr.append(pkgTd);

    const utrTd = el('td');
    if (o.utr_number) {
      const wrap = el('div');
      wrap.style.display = 'flex';
      wrap.style.alignItems = 'center';
      wrap.style.gap = '6px';
      wrap.append(el('code', o.utr_number));
      const copyBtn = el('button', 'Copy', 'btn sm');
      copyBtn.onclick = async () => {
        await navigator.clipboard?.writeText(o.utr_number).catch(() => {});
        toast(`Copied UTR ${o.utr_number}`);
      };
      wrap.append(copyBtn);
      utrTd.append(wrap);
      if (o.duplicatePendingUtr) {
        utrTd.append(el('span', 'Duplicate pending UTR warning', 'badge status-rejected'));
      }
      if (o.submitted_at) {
        const dt = el('div', new Date(o.submitted_at).toLocaleString());
        dt.style.fontSize = '11px';
        dt.style.color = '#64748b';
        utrTd.append(dt);
      }
      if (o.rejection_reason) {
        const rr = el('div', `Reason: ${o.rejection_reason}`);
        rr.style.fontSize = '11px';
        rr.style.color = '#b91c1c';
        utrTd.append(rr);
      }
    } else {
      utrTd.textContent = 'Not submitted';
    }
    tr.append(utrTd);

    const stTd = el('td');
    stTd.append(el('span', o.status, 'badge status-pending'));
    tr.append(stTd);

    const actTd = el('td');
    actTd.style.display = 'flex';
    actTd.style.gap = '6px';
    actTd.style.flexWrap = 'wrap';
    if (o.status === 'Pending Verification') {
      const appBtn = el('button', 'Approve', 'btn sm primary');
      appBtn.onclick = () => {
        pendingApproveOrder = o;
        $('approveOrderSummary').textContent = `Order ${o.order_code} • ${o.customer_name} (${o.customer_email}) • Package: ${o.package_name} • Expected: ₹${o.amount_inr} • UTR: ${o.utr_number}`;
        document.querySelectorAll('.bank-chk').forEach(c => (c.checked = false));
        $('approveErr').hidden = true;
        $('approveModal').showModal();
      };
      const rejBtn = el('button', 'Reject', 'btn sm danger-btn');
      rejBtn.onclick = async () => {
        const reason = prompt('Enter rejection reason (visible to customer):');
        if (!reason) return;
        try {
          await adminFetch(`/api/admin/orders/${o.id}/reject`, { method: 'POST', body: JSON.stringify({ reason }) });
          toast('Payment rejected');
          await refreshAll();
        } catch (err) { toast(err.message); }
      };
      actTd.append(appBtn, rejBtn);
    } else if (o.status === 'Approved') {
      const refBtn = el('button', 'Mark Refunded', 'btn sm danger-btn');
      refBtn.onclick = async () => {
        const reason = prompt('Enter refund reason (revokes future premium template access):');
        if (!reason) return;
        try {
          await adminFetch(`/api/admin/orders/${o.id}/refund`, { method: 'POST', body: JSON.stringify({ reason }) });
          toast('Order refunded and access revoked');
          await refreshAll();
        } catch (err) {
          if (err.status === 428) {
            $('reauthModal').showModal();
          } else {
            toast(err.message);
          }
        }
      };
      actTd.append(refBtn);
    }
    tr.append(actTd);
    tbody.append(tr);
  }
}

async function loadServices() {
  const data = await adminFetch('/api/admin/services');
  const box = $('adminServicesList');
  box.replaceChildren();
  if (!data.services.length) {
    box.textContent = 'No personalised service requests yet.';
    return;
  }

  for (const sr of data.services) {
    const card = el('div', null, 'entry-box');
    const head = el('div', null, 'card-head');
    head.append(el('strong', `${sr.order_code} — ${sr.package_name} (${sr.customer_name} / ${sr.customer_email})`), el('span', sr.status, 'badge status-pending'));
    card.append(head);

    if (sr.requirements?.targetRole || sr.requirements?.notes) {
      card.append(el('p', `Customer Brief: ${sr.requirements.targetRole || ''} — ${sr.requirements.notes || ''}`));
    }
    if (sr.revision_notes) {
      card.append(el('p', `Revision Request (${sr.revision_count}/${sr.max_revisions}): ${sr.revision_notes}`));
    }

    const row = el('div', null, 'grid-2');
    const statusSel = el('select');
    ['Received', 'In Progress', 'Completed', 'Revision Requested'].forEach(st => {
      const opt = el('option', st);
      opt.value = st;
      statusSel.append(opt);
    });
    statusSel.value = sr.status;

    const notesInp = el('input');
    notesInp.placeholder = 'Notes visible to customer...';
    notesInp.value = sr.admin_notes || '';

    const updBtn = el('button', 'Update Status / Notes', 'btn sm');
    updBtn.onclick = async () => {
      try {
        await adminFetch(`/api/admin/services/${sr.id}/update`, {
          method: 'POST',
          body: JSON.stringify({ status: statusSel.value, adminNotes: notesInp.value })
        });
        toast('Service updated');
        await refreshAll();
      } catch (err) { toast(err.message); }
    };

    const left = el('div');
    left.append(statusSel, notesInp, updBtn);

    const right = el('div');
    const fileInp = el('input');
    fileInp.type = 'file';
    fileInp.accept = '.pdf,.docx,.txt,.png,.jpg,.jpeg';
    const delivNote = el('input');
    delivNote.placeholder = 'Delivery note for file';
    const upBtn = el('button', 'Upload Private Delivery File', 'btn sm primary');
    upBtn.onclick = () => {
      const file = fileInp.files?.[0];
      if (!file) return toast('Choose a file first.');
      if (file.size > 2 * 1024 * 1024) return toast('Max file size is 2 MB.');
      const reader = new FileReader();
      reader.onload = async () => {
        try {
          await adminFetch(`/api/admin/services/${sr.id}/deliver`, {
            method: 'POST',
            body: JSON.stringify({
              fileName: file.name,
              mimeType: file.type,
              fileData: String(reader.result || ''),
              deliveryNote: delivNote.value
            })
          });
          toast('Delivery file uploaded & service marked Completed');
          await refreshAll();
        } catch (err) { toast(err.message); }
      };
      reader.readAsDataURL(file);
    };
    right.append(fileInp, delivNote, upBtn);

    if (sr.deliveries?.length) {
      const list = el('div');
      list.style.marginTop = '8px';
      sr.deliveries.forEach(d => {
        list.append(el('div', `Delivered: ${d.file_name} (${Math.round(d.file_size / 1024)} KB)`));
      });
      right.append(list);
    }

    row.append(left, right);
    card.append(row);
    box.append(card);
  }
}

async function loadAuditLogs() {
  const data = await adminFetch('/api/admin/audit-logs');
  const tbody = $('adminAuditBody');
  tbody.replaceChildren();
  for (const l of (data.logs || [])) {
    const tr = el('tr');
    tr.append(
      el('td', new Date(l.created_at).toLocaleString()),
      el('td', l.admin_email),
      el('td', l.action),
      el('td', `${l.target_type}:${l.target_id}`),
      el('td', JSON.stringify(l.details || {})),
      el('td', l.ip_address)
    );
    tbody.append(tr);
  }
}

async function refreshAll() {
  const dash = await adminFetch('/api/admin/dashboard');
  renderStats(dash.stats, dash.packageSales || []);
  await Promise.all([loadOrders(), loadServices(), loadAuditLogs()]);
}

$('confirmApproveBtn').onclick = async () => {
  if (!pendingApproveOrder) return;
  const errBox = $('approveErr');
  errBox.hidden = true;
  try {
    await adminFetch(`/api/admin/orders/${pendingApproveOrder.id}/approve`, {
      method: 'POST',
      body: JSON.stringify({
        checks: {
          amountMatched: $('chkAmount').checked,
          utrMatched: $('chkUtr').checked,
          recipientMatched: $('chkRecipient').checked,
          statusSuccessful: $('chkSuccess').checked,
          notPreviouslyUsed: $('chkUnused').checked
        }
      })
    });
    $('approveModal').close();
    toast(`Order ${pendingApproveOrder.order_code} approved!`);
    await refreshAll();
  } catch (err) {
    if (err.status === 428) {
      $('approveModal').close();
      $('reauthModal').showModal();
    } else {
      errBox.textContent = err.message;
      errBox.hidden = false;
    }
  }
};
$('cancelApproveBtn').onclick = () => $('approveModal').close();

$('adminReauthBtn').onclick = () => {
  $('reauthPassword').value = '';
  $('reauthErr').hidden = true;
  $('reauthModal').showModal();
};
$('cancelReauthBtn').onclick = () => $('reauthModal').close();
$('confirmReauthBtn').onclick = async () => {
  try {
    await adminFetch('/api/admin/reauth', { method: 'POST', body: JSON.stringify({ password: $('reauthPassword').value }) });
    $('reauthModal').close();
    toast('Administrator password re-verified');
  } catch (err) {
    $('reauthErr').textContent = err.message;
    $('reauthErr').hidden = false;
  }
};

$('adminRefreshBtn').onclick = () => refreshAll().then(() => toast('Refreshed'));
$('adminLogoutBtn').onclick = async () => {
  await adminFetch('/api/admin/logout', { method: 'POST', body: '{}' }).catch(() => {});
  location.replace('/admin/login');
};

['ordSearch', 'ordStatusFilter', 'ordFromDate', 'ordToDate'].forEach(id => {
  $(id).addEventListener('input', () => loadOrders().catch(() => {}));
});

async function init() {
  try {
    const me = await adminFetch('/api/admin/me');
    csrfToken = me.csrfToken;
    $('adminEmailLabel').textContent = me.adminEmail;
    $('adminMain').hidden = false;
    if (!me.paidServicesEnabled) {
      $('adminHealthNotice').textContent = 'Notice: ENABLE_PAID_SERVICES is currently false (paid checkout paused for customers until launch approval).';
      $('adminHealthNotice').hidden = false;
    }
    await refreshAll();
  } catch {}
}

init();
