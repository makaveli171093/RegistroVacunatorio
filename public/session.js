export const LS_RECORDS_KEY = 'cps_vacunas_records_v1';
export const LS_CONFIG_KEY = 'cps_vacunas_config_v1';

export const ROLE_LABELS = {
  registrador: 'Registrador',
  responsable: 'Responsable',
  administrador: 'Administrador',
};

let fetchGuardInstalled = false;
let redirecting = false;

export function clearSensitiveLocalCache() {
  try {
    localStorage.removeItem(LS_RECORDS_KEY);
    localStorage.removeItem(LS_CONFIG_KEY);
  } catch {
    // ignore storage errors
  }
}

export function redirectToLogin(reason = '', includeNext = true) {
  if (redirecting) return;
  redirecting = true;
  clearSensitiveLocalCache();
  const params = new URLSearchParams();
  if (reason) params.set('reason', reason);
  if (includeNext && window.location.pathname !== '/' && window.location.pathname !== '/login') {
    params.set('next', window.location.pathname + window.location.search);
  }
  const qs = params.toString();
  window.location.replace(`/login${qs ? `?${qs}` : ''}`);
}

export function installAuthFetchGuard() {
  if (fetchGuardInstalled || typeof window.fetch !== 'function') return;
  fetchGuardInstalled = true;
  const origFetch = window.fetch.bind(window);

  window.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input?.url || '';
    const res = await origFetch(input, init);
    if (res.status === 401 && url.includes('/api/') && !url.includes('/api/auth/login')) {
      let reason = '';
      try {
        const clone = res.clone();
        const data = await clone.json();
        if (data?.reason === 'timeout') reason = 'timeout';
      } catch {
        // ignore JSON parse errors
      }
      redirectToLogin(reason);
    }
    return res;
  };
}

export async function logoutAndRedirect(reason = 'logout') {
  clearSensitiveLocalCache();
  try {
    await fetch('/api/auth/logout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason }),
    });
  } catch {
    // ignore network failure on logout
  }
  redirectToLogin(reason, false);
}

export function startIdleMonitor({ timeoutMinutes = 15, onWarn } = {}) {
  let limitMs = Math.max(1, Number(timeoutMinutes) || 15) * 60 * 1000;
  let lastActivityMs = Date.now();
  let warnedForWindow = false;
  let lastRecordBump = 0;

  const markActivity = () => {
    const now = Date.now();
    if (now - lastRecordBump < 1000) return;
    lastRecordBump = now;
    lastActivityMs = now;
    warnedForWindow = false;
  };

  const events = ['pointerdown', 'keydown', 'input', 'change', 'scroll', 'mousemove'];
  for (const ev of events) {
    window.addEventListener(ev, markActivity, { passive: true });
  }

  const checkVisibility = async () => {
    if (document.visibilityState !== 'visible') return;
    try {
      const res = await fetch('/api/auth/me', { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.authenticated) {
        redirectToLogin(data?.reason === 'timeout' ? 'timeout' : 'timeout');
      } else if (data?.user?.idleTimeoutMinutes) {
        limitMs = Math.max(1, Number(data.user.idleTimeoutMinutes) || 15) * 60 * 1000;
      }
    } catch {
      // ignore transient offline check
    }
  };
  document.addEventListener('visibilitychange', checkVisibility);

  const timer = window.setInterval(async () => {
    const elapsed = Date.now() - lastActivityMs;
    const remaining = limitMs - elapsed;
    if (remaining <= 0) {
      window.clearInterval(timer);
      await logoutAndRedirect('timeout');
      return;
    }
    if (remaining <= 60_000 && !warnedForWindow) {
      warnedForWindow = true;
      if (typeof onWarn === 'function') {
        onWarn(Math.max(1, Math.ceil(remaining / 1000)));
      }
    }
  }, 5000);

  return {
    setTimeoutMinutes(minutes) {
      limitMs = Math.max(1, Number(minutes) || 15) * 60 * 1000;
      lastActivityMs = Date.now();
      warnedForWindow = false;
    },
    stop() {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', checkVisibility);
      for (const ev of events) {
        window.removeEventListener(ev, markActivity);
      }
    },
  };
}
