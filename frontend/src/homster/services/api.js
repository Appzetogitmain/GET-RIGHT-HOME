import axios from 'axios';
import { apiCache } from '../utils/apiCache';

// API Base URL
const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || 'http://localhost:5000/api';

// Create axios instance
const api = axios.create({
  baseURL: API_BASE_URL,
  withCredentials: true,
  headers: {
    'Content-Type': 'application/json'
  }
});

// Helper to get token keys based on role/path
const getTokenKeys = (url) => {
  // 1. Prioritize current page context for role-based tokens
  if (window.location.pathname.startsWith('/admin')) {
    // Check if we have  Get Right Home's admin token first, otherwise fallback to Homster's key
    const hasHoomzoToken = !!localStorage.getItem('adminToken');
    return {
      access: hasHoomzoToken ? 'adminToken' : 'adminAccessToken',
      refresh: 'adminRefreshToken',
      role: 'admin'
    };
  }
  if (window.location.pathname.startsWith('/worker')) {
    return { access: 'workerAccessToken', refresh: 'workerRefreshToken', role: 'worker' };
  }

  // 2. Explicitly detect auth routes regardless of current page (for cross-role login/actions)
  if (url?.includes('/admin/auth')) return { access: 'adminAccessToken', refresh: 'adminRefreshToken', role: 'admin' };
  if (url?.includes('/workers/auth')) return { access: 'workerAccessToken', refresh: 'workerRefreshToken', role: 'worker' };

  // 3. Fallback to user token (most common case for user app)
  return { access: 'token', refresh: 'refreshToken', role: 'user' };
};

// Catalog is zone-wise: attach the customer's saved location so the server can
// return only the categories/services offered in their zone.
const ZONE_CATALOG_URL = /^\/public\/(categories|sub-categories|services)(\?|$)/;

// Request interceptor - Add auth token
api.interceptors.request.use(
  (config) => {
    if ((config.method || 'get') === 'get' && ZONE_CATALOG_URL.test(config.url || '')) {
      try {
        const lat = localStorage.getItem('currentLat');
        const lng = localStorage.getItem('currentLng');
        if (lat && lng) config.params = { ...(config.params || {}), lat, lng };
      } catch { /* storage unavailable */ }
    }
    const { access } = getTokenKeys(config.url);
    // The homster auth flows persist the current account in localStorage.
    // A stale token left in sessionStorage used to override it, so the UI could
    // show one worker from workerData while mutations (such as leave) were sent
    // as a different, previously logged-in worker. Keep localStorage canonical.
    const token = localStorage.getItem(access) || sessionStorage.getItem(access);

    // For debugging
    // console.log(`Request to ${config.url}, using token key: ${access}, token exists: ${!!token}`);

    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
  },
  (error) => {
    return Promise.reject(error);
  }
);

// Track if we're currently refreshing
let isRefreshing = false;
let failedQueue = [];

const processQueue = (error, token = null) => {
  failedQueue.forEach(prom => {
    if (error) {
      prom.reject(error);
    } else {
      prom.resolve(token);
    }
  });
  failedQueue = [];
};

// Response interceptor - Handle token refresh
api.interceptors.response.use(
  (response) => {
    return response;
  },
  async (error) => {
    const originalRequest = error.config;

    // If error is 401 and we haven't tried to refresh yet
    if (error.response?.status === 401 && !originalRequest._retry) {
      if (isRefreshing) {
        // If already refreshing, queue this request
        return new Promise((resolve, reject) => {
          failedQueue.push({ resolve, reject });
        })
          .then(token => {
            originalRequest.headers.Authorization = `Bearer ${token}`;
            return api(originalRequest);
          })
          .catch(err => {
            return Promise.reject(err);
          });
      }

      originalRequest._retry = true;
      isRefreshing = true;

      const { access, refresh, role } = getTokenKeys(originalRequest.url);
      const refreshToken = localStorage.getItem(refresh) || sessionStorage.getItem(refresh);

      if (!refreshToken) {
        // No refresh token, logout
        handleLogout(role);
        return Promise.reject(error);
      }

      try {
        // Determine correct refresh endpoint based on current path
        let refreshEndpoint = '/users/auth/refresh-token'; // Default to user
        if (role === 'worker') refreshEndpoint = '/workers/auth/refresh-token';
        else if (role === 'admin') refreshEndpoint = '/admin/auth/refresh-token';

        // Try to refresh the token
        const response = await axios.post(`${API_BASE_URL}${refreshEndpoint}`, {
          refreshToken
        });

        const { accessToken, refreshToken: newRefreshToken } = response.data;

        // Save new access token - Try session first, then local (update where it was found)
        const tokenStore = localStorage.getItem(access) ? localStorage : sessionStorage;
        tokenStore.setItem(access, accessToken);
        // Servers that rotate the refresh token send a new one; keep it so the
        // session keeps renewing instead of ending when the old one expires.
        if (newRefreshToken && newRefreshToken !== refreshToken) {
          const refreshStore = localStorage.getItem(refresh) ? localStorage : sessionStorage;
          refreshStore.setItem(refresh, newRefreshToken);
        }

        // Update authorization header
        api.defaults.headers.common['Authorization'] = `Bearer ${accessToken}`;
        originalRequest.headers.Authorization = `Bearer ${accessToken}`;

        // Process queued requests
        processQueue(null, accessToken);
        isRefreshing = false;

        // Retry original request
        return api(originalRequest);
      } catch (refreshError) {
        console.error('RefreshToken failed:', refreshError);
        processQueue(refreshError, null);
        isRefreshing = false;

        // Only force logout if the refresh request failed with a client error (4xx)
        // If it's a 5xx or network error, the server is just down.
        const isServerError = !refreshError.response || refreshError.response.status >= 500;
        if (!isServerError) {
          handleLogout(role);
        }

        return Promise.reject(refreshError);
      }
    }

    // Handle 403 Forbidden - Role mismatch or Invalid Token
    if (error.response?.status === 403) {
      console.error('Access Denied (403):', error.response.data.message);
      // Removed automatic logout to prevent login loops during debugging
    }

    return Promise.reject(error);
  }
);

// Handle logout
export const handleLogout = (role = null) => {
  if (!role) {
    // Determine role from path if not provided
    const path = window.location.pathname;
    if (path.startsWith('/admin')) role = 'admin';
    else if (path.startsWith('/worker')) role = 'worker';
    else role = 'user';
  }

  // Clear role-specific tokens selectively
  const clearTokens = (prefix) => {
    // Clear both sessionStorage and localStorage to prevent state mismatch
    sessionStorage.removeItem(`${prefix}AccessToken`);
    sessionStorage.removeItem(`${prefix}RefreshToken`);
    sessionStorage.removeItem(`${prefix}Data`);

    localStorage.removeItem(`${prefix}AccessToken`);
    localStorage.removeItem(`${prefix}RefreshToken`);
    localStorage.removeItem(`${prefix}Data`);
  };

  const publicWorkerPaths = ['/worker/login', '/worker/signup', '/worker/terms', '/worker/privacy', '/worker/privacy-policy', '/worker/support'];
  const publicUserPaths = ['/login', '/signup', '/terms', '/privacy', '/support', '/legal', '/contact'];

  if (role === 'worker') {
    clearTokens('worker');
    if (!publicWorkerPaths.some(p => window.location.pathname.startsWith(p))) {
      window.location.href = '/worker/login';
    }
  } else if (role === 'admin') {
    clearTokens('admin');
    if (window.location.pathname !== '/admin/login') {
      window.location.href = '/admin/login';
    }
  } else {
    // User
    localStorage.removeItem('accessToken');
    localStorage.removeItem('refreshToken');
    localStorage.removeItem('userData');
    sessionStorage.removeItem('accessToken');
    sessionStorage.removeItem('refreshToken');
    sessionStorage.removeItem('userData');
    if (!publicUserPaths.some(p => window.location.pathname.startsWith(p))) {
      window.location.href = '/login';
    }
  }
};

export { apiCache };
export default api;

