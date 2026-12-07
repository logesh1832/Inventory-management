import axios from 'axios';

const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL || '/api',
  headers: {
    'Content-Type': 'application/json',
  },
});

// Attach JWT token and workspace mode/unlock headers to every request
api.interceptors.request.use(
  (config) => {
    const token = localStorage.getItem('token');
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    const wsMode = localStorage.getItem('workspace_mode') === 'new' ? 'new' : 'old';
    const wsToken = localStorage.getItem('workspace_token');
    config.headers['X-Workspace-Mode'] = wsMode;
    if (wsMode === 'new' && wsToken) {
      config.headers['X-Workspace-Token'] = wsToken;
    }
    return config;
  },
  (error) => Promise.reject(error)
);

// On 401 response, redirect to login; on WORKSPACE_LOCKED notify app
api.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error.response && error.response.status === 401) {
      localStorage.removeItem('token');
      localStorage.removeItem('workspace_token');
      localStorage.removeItem('workspace_mode');
      if (window.location.pathname !== '/login') {
        window.location.href = '/login';
      }
    } else if (error.response?.status === 403 && error.response?.data?.error?.code === 'WORKSPACE_LOCKED') {
      window.dispatchEvent(new CustomEvent('workspace-locked'));
    }
    return Promise.reject(error);
  }
);

// Resolve upload paths to full backend URL
// VITE_API_URL is like "https://api-inventory.example.com/api" — strip "/api" to get base
export const getFileUrl = (path) => {
  if (!path) return '';
  if (path.startsWith('http')) return path;
  if (path.startsWith('blob:')) return path;
  const apiUrl = import.meta.env.VITE_API_URL || '/api';
  const baseUrl = apiUrl.replace(/\/api\/?$/, '');
  return `${baseUrl}${path}`;
};

export default api;
