import axios from 'axios';

const api = axios.create({
  baseURL: process.env.REACT_APP_API_URL || 'http://localhost:5001/api',
  headers: {
    'Content-Type': 'application/json',
  },
});

// During local development an older API can keep serving writes until restart.
// Prefer the main API as soon as it supports platform reports.
if (process.env.NODE_ENV === 'development' && !process.env.REACT_APP_API_URL) {
  let reportServer;
  api.interceptors.request.use(async config => {
    if (config.method !== 'get' || !/^\/leads(\/(stats|agenda|calendar|caller-activity|export))?$/.test(config.url) ||
        (config.url !== '/leads/stats' && !config.params?.platform && config.params?.queue !== 'sheetOnly')) return config;
    if (!reportServer) {
      reportServer = axios.get(api.defaults.baseURL + '/health').then(async ({data}) => {
        if (data.platformAnalytics) return api.defaults.baseURL;
        const local = 'http://127.0.0.1:5002/api';
        const check = await axios.get(local + '/health');
        if (!check.data.platformAnalytics) throw new Error('Platform reports unavailable');
        return local;
      }).catch(error => { reportServer = undefined; throw error; });
    }
    config.baseURL = await reportServer;
    return config;
  });
}

// Request interceptor — attach token
api.interceptors.request.use(
  (config) => {
    const token = localStorage.getItem('token');
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
  },
  (error) => Promise.reject(error)
);

// Response interceptor — handle 401
api.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error.response?.status === 401) {
      localStorage.removeItem('token');
      // Only redirect if not already on login page
      if (window.location.pathname !== '/login') {
        window.location.href = '/login';
      }
    }
    return Promise.reject(error);
  }
);

export default api;
