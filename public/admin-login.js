const $ = id => document.getElementById(id);

$('toggleAdminPw').onclick = () => {
  const inp = $('adminPassword');
  const show = inp.type === 'password';
  inp.type = show ? 'text' : 'password';
  $('toggleAdminPw').textContent = show ? 'Hide' : 'Show';
};

fetch('/api/admin/me').then(r => {
  if (r.ok) location.replace('/admin');
}).catch(() => {});

$('adminLoginForm').onsubmit = async e => {
  e.preventDefault();
  const msg = $('adminLoginMsg');
  msg.hidden = true;
  $('adminLoginBtn').disabled = true;
  try {
    const res = await fetch('/api/admin/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: $('adminEmail').value,
        password: $('adminPassword').value
      })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Login failed');
    location.replace('/admin');
  } catch (err) {
    msg.textContent = err.message;
    msg.hidden = false;
  } finally {
    $('adminLoginBtn').disabled = false;
  }
};
