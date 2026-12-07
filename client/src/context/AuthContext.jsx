import { createContext, useContext, useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import api from '../services/api';

const AuthContext = createContext(null);

const FILTER_STORAGE_KEYS = ['mi_filters', 'mo_filters', 'products_filters', 'report_filters'];
const clearSavedFilters = () => {
  FILTER_STORAGE_KEYS.forEach((k) => sessionStorage.removeItem(k));
};

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [token, setToken] = useState(localStorage.getItem('token'));
  const [workspaceMode, setWorkspaceMode] = useState(
    localStorage.getItem('workspace_mode') === 'new' && localStorage.getItem('workspace_token') ? 'new' : 'old'
  );
  const [workspaceEpoch, setWorkspaceEpoch] = useState(0);
  const [pendingNewPrompt, setPendingNewPrompt] = useState(false);
  const [loading, setLoading] = useState(true);
  const navigate = useNavigate();

  useEffect(() => {
    const onWorkspaceLocked = () => {
      localStorage.setItem('workspace_mode', 'old');
      localStorage.removeItem('workspace_token');
      setWorkspaceMode('old');
      setPendingNewPrompt(true);
    };
    window.addEventListener('workspace-locked', onWorkspaceLocked);
    return () => window.removeEventListener('workspace-locked', onWorkspaceLocked);
  }, []);

  useEffect(() => {
    const validateToken = async () => {
      const storedToken = localStorage.getItem('token');
      if (!storedToken) {
        setLoading(false);
        return;
      }
      try {
        const res = await api.get('/auth/me');
        setUser(res.data);
        setToken(storedToken);
        const wsToken = localStorage.getItem('workspace_token');
        const storedMode = localStorage.getItem('workspace_mode');
        if (storedMode === 'new' && wsToken) {
          setWorkspaceMode('new');
        } else {
          localStorage.setItem('workspace_mode', 'old');
          setWorkspaceMode('old');
        }
      } catch {
        localStorage.removeItem('token');
        localStorage.removeItem('workspace_token');
        localStorage.removeItem('workspace_mode');
        setToken(null);
        setUser(null);
        setWorkspaceMode('old');
      } finally {
        setLoading(false);
      }
    };
    validateToken();
  }, []);

  const login = async (email, password) => {
    const res = await api.post('/auth/login', { email, password });
    const { token: newToken, user: userData, workspace, workspaceToken, pendingWorkspace } = res.data;
    clearSavedFilters();
    localStorage.setItem('token', newToken);

    if (workspace === 'new' && workspaceToken) {
      localStorage.setItem('workspace_mode', 'new');
      localStorage.setItem('workspace_token', workspaceToken);
      setWorkspaceMode('new');
      setPendingNewPrompt(false);
    } else {
      localStorage.setItem('workspace_mode', 'old');
      localStorage.removeItem('workspace_token');
      setWorkspaceMode('old');
      setPendingNewPrompt(pendingWorkspace === 'new');
    }

    setToken(newToken);
    setUser(userData);
    setWorkspaceEpoch((e) => e + 1);
    navigate('/');
  };

  const unlockNewWorkspace = async (adminPassword) => {
    const res = await api.post('/auth/unlock-new', { password: adminPassword });
    const { workspaceToken } = res.data;
    clearSavedFilters();
    localStorage.setItem('workspace_mode', 'new');
    localStorage.setItem('workspace_token', workspaceToken);
    setWorkspaceMode('new');
    setPendingNewPrompt(false);
    setWorkspaceEpoch((e) => e + 1);
    navigate('/');
    return res.data;
  };

  const switchToOldWorkspace = async () => {
    try {
      await api.post('/auth/set-workspace', { mode: 'old' });
    } catch {}
    clearSavedFilters();
    localStorage.setItem('workspace_mode', 'old');
    localStorage.removeItem('workspace_token');
    setWorkspaceMode('old');
    setPendingNewPrompt(false);
    setWorkspaceEpoch((e) => e + 1);
    navigate('/');
  };

  const dismissPendingNewPrompt = async () => {
    try {
      await api.post('/auth/set-workspace', { mode: 'old' });
    } catch {}
    setPendingNewPrompt(false);
  };

  const logout = async () => {
    try {
      await api.post('/auth/logout');
    } catch {}
    localStorage.removeItem('token');
    localStorage.removeItem('workspace_token');
    localStorage.removeItem('workspace_mode');
    setToken(null);
    setUser(null);
    setWorkspaceMode('old');
    setPendingNewPrompt(false);
    navigate('/login');
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        token,
        loading,
        workspaceMode,
        workspaceEpoch,
        pendingNewPrompt,
        login,
        logout,
        unlockNewWorkspace,
        switchToOldWorkspace,
        dismissPendingNewPrompt,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
