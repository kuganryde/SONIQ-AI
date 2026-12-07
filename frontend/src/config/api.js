// Centralized API configuration supporting Vercel, Docker, Local, and Per-User Google Drive OAuth

const GDRIVE_SESSION_KEY = 'SONIQ_GDRIVE_SESSION';

// Capture OAuth session token returned in URL hash fragment (#soniq_gdrive_session=...)
if (typeof window !== 'undefined' && window.location.hash) {
  const hash = window.location.hash.replace(/^#/, '');
  const params = new URLSearchParams(hash);
  const incomingToken = params.get('soniq_gdrive_session');
  if (incomingToken) {
    localStorage.setItem(GDRIVE_SESSION_KEY, incomingToken);
    params.delete('soniq_gdrive_session');
    const remaining = params.toString();
    const cleanUrl = window.location.pathname + window.location.search + (remaining ? `#${remaining}` : '');
    window.history.replaceState(null, '', cleanUrl);
  }
}

export const getGDriveSession = () => {
  if (typeof window === 'undefined') return '';
  return localStorage.getItem(GDRIVE_SESSION_KEY) || '';
};

export const setGDriveSession = (token) => {
  if (typeof window === 'undefined') return;
  if (token) {
    localStorage.setItem(GDRIVE_SESSION_KEY, token);
  } else {
    localStorage.removeItem(GDRIVE_SESSION_KEY);
  }
};

export const clearGDriveSession = () => {
  if (typeof window !== 'undefined') {
    localStorage.removeItem(GDRIVE_SESSION_KEY);
  }
};

export const getApiBase = () => {
  if (typeof window !== 'undefined') {
    // 1. User manual override stored in localStorage
    const saved = localStorage.getItem('SONIQ_API_BASE');
    if (saved) return saved.replace(/\/+$/, '');

    // 2. Vite environment variable (set in Vercel project settings)
    if (import.meta.env.VITE_API_BASE) {
      return import.meta.env.VITE_API_BASE.replace(/\/+$/, '');
    }

    // 3. Auto-detect Vercel or external domain
    const host = window.location.hostname;
    if (host !== 'localhost' && host !== '127.0.0.1' && !host.startsWith('192.168.')) {
      // Default to sovereign enclave HTTPS proxy
      return 'https://n8n.rydetechglobal.com/soniq-api';
    }
  }
  return '';
};

export const setApiBaseOverride = (url) => {
  if (typeof window !== 'undefined') {
    if (!url) {
      localStorage.removeItem('SONIQ_API_BASE');
    } else {
      localStorage.setItem('SONIQ_API_BASE', url.trim().replace(/\/+$/, ''));
    }
  }
};

export const apiUrl = (endpoint) => {
  const base = getApiBase();
  const cleanEndpoint = endpoint.startsWith('/') ? endpoint : `/${endpoint}`;
  if (!base) return cleanEndpoint;
  return `${base}${cleanEndpoint}`;
};

export const getGoogleLoginUrl = () => {
  const returnTo = typeof window !== 'undefined' ? window.location.href.split('#')[0] : '/';
  return apiUrl(`/api/v1/auth/google/login?return_to=${encodeURIComponent(returnTo)}`);
};

export const resolveAudioUrl = (url) => {
  if (!url) return '';
  let resolved = url;
  if (!url.startsWith('http://') && !url.startsWith('https://') && !url.startsWith('blob:')) {
    resolved = apiUrl(url);
  }
  // Append gdrive_session query param for <audio>, <video>, <img> tags streaming from user's Google Drive
  const sess = getGDriveSession();
  if (
    sess &&
    !resolved.startsWith('blob:') &&
    (resolved.includes('/api/v1/audio/download/') || resolved.includes('/api/v1/media/')) &&
    !resolved.includes('gdrive_session=')
  ) {
    const sep = resolved.includes('?') ? '&' : '?';
    resolved = `${resolved}${sep}gdrive_session=${encodeURIComponent(sess)}`;
  }
  return resolved;
};

// Automatically attach X-GDrive-Session header on all API fetch requests across SONIQ & VYBE
if (typeof window !== 'undefined' && !window.__SONIQ_GDRIVE_FETCH_PATCHED__) {
  window.__SONIQ_GDRIVE_FETCH_PATCHED__ = true;
  const origFetch = window.fetch.bind(window);
  window.fetch = (input, init = {}) => {
    const urlStr = typeof input === 'string' ? input : input?.url || '';
    const base = getApiBase();
    const isApiCall = urlStr.includes('/api/v1/') || (base && urlStr.startsWith(base));
    const sess = getGDriveSession();
    if (isApiCall && sess) {
      const headers = new Headers(init.headers || (typeof input !== 'string' ? input?.headers : undefined));
      if (!headers.has('X-GDrive-Session')) {
        headers.set('X-GDrive-Session', sess);
      }
      return origFetch(input, { ...init, headers });
    }
    return origFetch(input, init);
  };
}

// Safe fetch wrapper that handles HTML error pages gracefully
export const safeFetchJson = async (url, options = {}) => {
  const res = await fetch(url, options);
  const text = await res.text();
  
  try {
    const data = JSON.parse(text);
    if (!res.ok) {
      throw new Error(data.detail || `Server error (${res.status})`);
    }
    return data;
  } catch (err) {
    if (!res.ok) {
      throw new Error(`API error (${res.status}): The backend returned HTML instead of JSON. Ensure the backend is reachable at ${getApiBase() || 'localhost'}.`);
    }
    throw err;
  }
};
