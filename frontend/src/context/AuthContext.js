import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import api from '../services/api';

const AuthContext = createContext(null);

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [token, setToken] = useState(localStorage.getItem('token'));
  const [savingWidths, setSavingWidths] = useState(false);
  const [savingPageSize, setSavingPageSize] = useState(false);
  const [savingColumns, setSavingColumns] = useState(false);
  const [savingView, setSavingView] = useState(false);
  const [loading, setLoading] = useState(true);

  const logout = useCallback(() => {
    localStorage.removeItem('token');
    setToken(null);
    setUser(null);
    delete api.defaults.headers.common['Authorization'];
  }, []);

  // Fetch current user on mount or token change
  useEffect(() => {
    const fetchUser = async () => {
      if (!token) {
        setLoading(false);
        return;
      }

      try {
        api.defaults.headers.common['Authorization'] = `Bearer ${token}`;
        const response = await api.get('/auth/me');
        setUser(response.data.user);
      } catch (error) {
        console.error('Auth check failed:', error);
        logout();
      } finally {
        setLoading(false);
      }
    };

    fetchUser();
  }, [token, logout]);

  const login = async (email, password) => {
    const response = await api.post('/auth/login', { email, password });
    const { token: newToken, user: userData } = response.data;

    localStorage.setItem('token', newToken);
    api.defaults.headers.common['Authorization'] = `Bearer ${newToken}`;
    setToken(newToken);
    setUser(userData);

    return userData;
  };

  const savePreference = async (field, path, value, setSaving) => {
    const apply = next => setUser(current =>
      current?.id === user.id ? { ...current, [field]: next } : current);
    setSaving(true);
    apply(value);
    try {
      await api.put('/auth/me/' + path, { [field]: value });
      apply(value);
    } catch (error) {
      apply(user[field]);
      throw error;
    } finally {
      setSaving(false);
    }
  };

  const value = {
    saveLeadView: async view => {
      if (!savingView && user.leadView !== view)
        await savePreference('leadView', 'lead-view', view, setSavingView);
    },
    saveLeadColumns: async columns => {
      if (!savingColumns)
        await savePreference('leadColumns', 'lead-columns', columns, setSavingColumns);
    },
    saveLeadPageSize: async size => {
      if (!savingPageSize && user.leadPageSize !== size)
        await savePreference('leadPageSize', 'lead-page-size', size, setSavingPageSize);
    },
    saveLeadWidths: async widths => {
      if (!savingWidths)
        await savePreference('leadWidths', 'lead-widths', widths, setSavingWidths);
    },
    savingWidths,
    savingPageSize,
    savingColumns,
    savingView,
    user,
    token,
    loading,
    login,
    logout,
    isAuthenticated: !!user,
    isAdmin: user?.role === 'admin',
    isCallingAgent: user?.role === 'calling_agent',
    isDemoAgent: user?.role === 'demo_agent',
  };

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  );
};

export default AuthContext;
