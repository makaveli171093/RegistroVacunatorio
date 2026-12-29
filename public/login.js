const els = {
  form: document.getElementById('login-form'),
  username: document.getElementById('username'),
  password: document.getElementById('password'),
  togglePassword: document.getElementById('toggle-password'),
  submitBtn: document.getElementById('btn-submit'),
  error: document.getElementById('login-error'),
  notice: document.getElementById('login-notice'),
};

function getSafeNextUrl() {
  const params = new URLSearchParams(window.location.search);
  const next = params.get('next') || '/';
  if (typeof next === 'string' && next.startsWith('/') && !next.startsWith('//') && !next.startsWith('/login')) {
    return next;
  }
  return '/';
}

function showReasonBanner() {
  const params = new URLSearchParams(window.location.search);
  const reason = params.get('reason');
  if (reason === 'timeout') {
    els.notice.textContent = 'Sesión cerrada automáticamente por inactividad. Vuelve a iniciar sesión.';
    els.notice.classList.remove('is-hidden');
  } else if (reason === 'logout') {
    els.notice.textContent = 'Sesión cerrada correctamente.';
    els.notice.classList.remove('is-hidden');
  }
}

async function checkExistingSession() {
  try {
    const res = await fetch('/api/auth/me', { cache: 'no-store' });
    const data = await res.json();
    if (res.ok && data?.authenticated) {
      const target = getSafeNextUrl();
      if (target.startsWith('/admin') && data.user?.role === 'registrador') {
        window.location.replace('/');
      } else {
        window.location.replace(target);
      }
    }
  } catch {
    // stay on login page
  }
}

els.togglePassword.addEventListener('click', () => {
  const isHidden = els.password.type === 'password';
  els.password.type = isHidden ? 'text' : 'password';
  els.togglePassword.textContent = isHidden ? 'Ocultar' : 'Mostrar';
  els.togglePassword.setAttribute('aria-pressed', String(isHidden));
  els.togglePassword.setAttribute('aria-label', isHidden ? 'Ocultar contraseña' : 'Mostrar contraseña');
});

els.form.addEventListener('submit', async (e) => {
  e.preventDefault();
  els.error.classList.add('is-hidden');
  els.error.textContent = '';

  const username = els.username.value.trim();
  const password = els.password.value;
  if (!username || !password) {
    els.error.textContent = 'Ingresa tu usuario y contraseña.';
    els.error.classList.remove('is-hidden');
    if (!username) els.username.focus();
    else els.password.focus();
    return;
  }

  els.submitBtn.disabled = true;
  els.submitBtn.textContent = 'Verificando...';

  try {
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) {
      els.error.textContent = out.error || 'No se pudo iniciar sesión.';
      els.error.classList.remove('is-hidden');
      els.password.focus();
      return;
    }

    const next = getSafeNextUrl();
    if (next.startsWith('/admin') && out.user?.role === 'registrador') {
      window.location.replace('/');
    } else {
      window.location.replace(next);
    }
  } catch {
    els.error.textContent = 'Error de conexión con el servidor.';
    els.error.classList.remove('is-hidden');
  } finally {
    els.submitBtn.disabled = false;
    els.submitBtn.textContent = 'Iniciar sesión';
  }
});

showReasonBanner();
checkExistingSession();
