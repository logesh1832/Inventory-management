import { useState, useEffect } from 'react';
import { NavLink, Outlet } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';

const allNavItems = [
  { to: '/', label: 'Dashboard', icon: 'M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-4 0h4', capability: 'dashboard' },
  { to: '/products', label: 'Products', icon: 'M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4', capability: 'products' },
  { to: '/categories', label: 'Categories', icon: 'M7 7h.01M7 3h5c.512 0 1.024.195 1.414.586l7 7a2 2 0 010 2.828l-7 7a2 2 0 01-2.828 0l-7-7A2 2 0 013 12V7a4 4 0 014-4z', capability: 'categories' },
  { to: '/customers', label: 'Customers', icon: 'M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0z', capability: 'customers' },
  { to: '/batches', label: 'Material In', icon: 'M19 11H5m14 0a2 2 0 012 2v6a2 2 0 01-2 2H5a2 2 0 01-2-2v-6a2 2 0 012-2m14 0V9a2 2 0 00-2-2M5 11V9a2 2 0 012-2m0 0V5a2 2 0 012-2h6a2 2 0 012 2v2M7 7h10', capability: 'material_in' },
  { to: '/orders', label: 'Material Out', icon: 'M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-3 7h3m-3 4h3m-6-4h.01M9 16h.01', capability: 'material_out' },
  { to: '/stock-report', label: 'Reports', icon: 'M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z', capability: 'reports' },
  { to: '/stock-movements', label: 'Movements', icon: 'M8 7h12m0 0l-4-4m4 4l-4 4m0 6H4m0 0l4 4m-4-4l4-4', capability: 'reports' },
  { to: '/users', label: 'User Management', icon: 'M12 4.354a4 4 0 110 5.292M15 21H3v-1a6 6 0 0112 0v1zm0 0h6v-1a6 6 0 00-9-5.197M13 7a4 4 0 11-8 0 4 4 0 018 0z', capability: 'user_management' },
  { to: '/roles', label: 'Role Management', icon: 'M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z', capability: 'role_management' },
  { to: '/units', label: 'Unit Management', icon: 'M3 6h18M3 12h18M3 18h18', capability: 'unit_management' },
];

export default function Layout() {
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [unlockModalOpen, setUnlockModalOpen] = useState(false);
  const [adminPassword, setAdminPassword] = useState('');
  const [unlockError, setUnlockError] = useState('');
  const [unlocking, setUnlocking] = useState(false);
  const [showAdminPassword, setShowAdminPassword] = useState(false);
  const {
    user,
    logout,
    workspaceMode,
    workspaceEpoch,
    pendingNewPrompt,
    unlockNewWorkspace,
    switchToOldWorkspace,
    dismissPendingNewPrompt,
  } = useAuth();

  useEffect(() => {
    if (pendingNewPrompt) {
      setUnlockError('');
      setAdminPassword('');
      setUnlockModalOpen(true);
    }
  }, [pendingNewPrompt]);

  const closeUnlockModal = () => {
    setUnlockModalOpen(false);
    setAdminPassword('');
    setUnlockError('');
    setShowAdminPassword(false);
    if (pendingNewPrompt) {
      dismissPendingNewPrompt();
    }
  };

  useEffect(() => {
    if (!unlockModalOpen) return;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') closeUnlockModal();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [unlockModalOpen, pendingNewPrompt]);

  const handleRequestNew = () => {
    if (workspaceMode === 'new') return;
    setUnlockError('');
    setAdminPassword('');
    setShowAdminPassword(false);
    setUnlockModalOpen(true);
  };

  const handleUnlockSubmit = async (e) => {
    e.preventDefault();
    if (!adminPassword) {
      setUnlockError('Please enter admin password.');
      return;
    }
    setUnlocking(true);
    setUnlockError('');
    try {
      await unlockNewWorkspace(adminPassword);
      setUnlockModalOpen(false);
      setAdminPassword('');
      setShowAdminPassword(false);
    } catch (err) {
      setUnlockError(
        err.response?.data?.error?.message ||
        err.response?.data?.error ||
        'Invalid admin password.'
      );
    } finally {
      setUnlocking(false);
    }
  };

  const capabilities = user?.capabilities || [];
  const navItems = allNavItems.filter(
    (item) => user && capabilities.includes(item.capability)
  );

  return (
    <div className="flex h-screen bg-gray-100">
      {/* Mobile backdrop */}
      {mobileOpen && (
        <div
          className="fixed inset-0 bg-black/50 z-40 md:hidden"
          onClick={() => setMobileOpen(false)}
        />
      )}

      {/* Sidebar */}
      <aside
        className={`
          ${collapsed ? 'md:w-16' : 'md:w-64'}
          fixed inset-y-0 left-0 z-50 w-64
          transform transition-transform duration-300 md:transition-all md:duration-300
          ${mobileOpen ? 'translate-x-0' : '-translate-x-full'}
          md:translate-x-0 md:relative md:flex
          text-white flex flex-col
        `}
        style={{ backgroundColor: '#2057A5' }}
      >
        {/* Header */}
        <div className="p-3 border-b border-white/20 flex items-center gap-2">
          <img src="/gree-logo.png" alt="GREE" className="h-9 w-9 object-contain flex-shrink-0" />
          {!collapsed && (
            <>
              <img src="/gree-favicon.png" alt="GREE Man" className="h-9 w-9 object-contain flex-shrink-0" />
              <div className="overflow-hidden">
                <div className="text-sm font-bold text-yellow-400 leading-tight">GREE Marketing</div>
                <div className="text-[10px] text-blue-200 leading-tight">Inventory System</div>
              </div>
            </>
          )}
        </div>

        {/* User info */}
        {user && !collapsed && (
          <div className="px-4 py-2 border-b border-white/20">
            <div className="text-sm font-medium text-white truncate">{user.name}</div>
            <div className="text-[10px] text-blue-200 capitalize">{user.role}</div>
          </div>
        )}

        {/* Toggle Button (desktop only) */}
        <button
          onClick={() => setCollapsed(!collapsed)}
          className="hidden md:block mx-auto my-2 p-1.5 rounded hover:bg-white/15 text-blue-200 hover:text-white transition-colors"
          title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        >
          <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            {collapsed ? (
              <path strokeLinecap="round" strokeLinejoin="round" d="M13 5l7 7-7 7M5 5l7 7-7 7" />
            ) : (
              <path strokeLinecap="round" strokeLinejoin="round" d="M11 19l-7-7 7-7m8 14l-7-7 7-7" />
            )}
          </svg>
        </button>

        {/* Nav */}
        <nav className={`flex-1 ${collapsed ? 'px-2' : 'px-4'} space-y-1 overflow-y-auto scrollbar-hide`} style={{ scrollbarWidth: 'none', msOverflowStyle: 'none' }}>
          {navItems.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.to === '/'}
              onClick={() => setMobileOpen(false)}
              title={collapsed ? item.label : undefined}
              className={({ isActive }) =>
                `flex items-center gap-3 px-3 py-2 rounded transition-colors ${
                  collapsed ? 'justify-center' : ''
                } ${
                  isActive
                    ? 'bg-yellow-500 text-gray-900 font-semibold'
                    : 'text-blue-100 hover:bg-white/15 hover:text-white'
                }`
              }
            >
              <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                <path strokeLinecap="round" strokeLinejoin="round" d={item.icon} />
              </svg>
              {!collapsed && <span>{item.label}</span>}
            </NavLink>
          ))}
        </nav>

        {/* Logout Button */}
        <div className={`${collapsed ? 'px-2' : 'px-4'} py-2 border-t border-white/20`}>
          <button
            onClick={logout}
            title={collapsed ? 'Logout' : undefined}
            className={`flex items-center gap-3 px-3 py-2 rounded w-full text-blue-100 hover:bg-white/15 hover:text-white transition-colors ${
              collapsed ? 'justify-center' : ''
            }`}
          >
            <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1" />
            </svg>
            {!collapsed && <span>Logout</span>}
          </button>
        </div>

        {/* Footer */}
        {!collapsed && (
          <div className="p-4 border-t border-white/20 text-[10px] text-blue-200 leading-tight">
            GREE Marketing India LLP<br />
            Chennai – 600 001
          </div>
        )}
      </aside>

      {/* Main content */}
      <div className="flex-1 flex flex-col overflow-hidden">
        <header className="bg-white shadow px-3 py-2 md:px-6 md:py-3.5 flex items-center justify-between gap-3">
          {/* Hamburger button (mobile only) */}
          <div className="flex items-center gap-2 min-w-0">
            <button
              onClick={() => setMobileOpen(true)}
              className="md:hidden p-1.5 rounded text-gray-600 hover:bg-gray-100 hover:text-gray-900 transition-colors"
              aria-label="Open menu"
            >
              <svg xmlns="http://www.w3.org/2000/svg" className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M4 6h16M4 12h16M4 18h16" />
              </svg>
            </button>
            <h1 className="text-base md:text-xl font-semibold text-gray-800 truncate">
              Inventory & Stock Management
            </h1>
          </div>

          <div className="flex items-center gap-4 flex-shrink-0">
            {/* Old / New Workspace Switch */}
            <div className="inline-flex items-center bg-gray-100 p-1 rounded-lg border border-gray-200" role="group" aria-label="Workspace mode switch">
              <button
                type="button"
                onClick={switchToOldWorkspace}
                className={`px-3 py-1 rounded-md text-xs font-semibold transition-all ${
                  workspaceMode === 'old'
                    ? 'bg-white text-blue-800 shadow-sm ring-1 ring-blue-200'
                    : 'text-gray-500 hover:text-gray-800'
                }`}
                title="2026 Historical Records (Old)"
              >
                Old <span className="hidden sm:inline font-normal opacity-75">(2026)</span>
              </button>
              <button
                type="button"
                onClick={handleRequestNew}
                className={`px-3 py-1 rounded-md text-xs font-semibold transition-all inline-flex items-center gap-1.5 ${
                  workspaceMode === 'new'
                    ? 'bg-yellow-500 text-gray-900 shadow-sm'
                    : 'text-gray-600 hover:text-gray-900'
                }`}
                title={workspaceMode === 'new' ? 'Fresh Workspace Active' : 'Requires Admin password to access'}
              >
                {workspaceMode !== 'new' && (
                  <svg className="w-3 h-3 text-gray-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
                  </svg>
                )}
                New
              </button>
            </div>
            <span className="text-xs text-gray-400 hidden lg:inline">Quality you can trust</span>
          </div>
        </header>
        <main className="flex-1 overflow-auto p-3 md:p-6">
          <Outlet key={`${workspaceMode}-${workspaceEpoch}`} />
        </main>
      </div>

      {/* Admin Password Modal for Switching to New */}
      {unlockModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-black/50" onClick={closeUnlockModal} />
          <form
            onSubmit={handleUnlockSubmit}
            className="bg-white rounded-lg shadow-xl w-full max-w-sm p-6 relative z-10 space-y-4"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-lg font-bold text-gray-800">Enter New Workspace</h3>
                <p className="text-xs text-gray-500 mt-1">
                  Enter an Admin password to access the fresh inventory workspace.
                </p>
              </div>
              <button
                type="button"
                onClick={closeUnlockModal}
                className="text-gray-400 hover:text-gray-600"
                aria-label="Close"
              >
                &times;
              </button>
            </div>

            {unlockError && (
              <div className="p-2.5 bg-red-50 border border-red-200 text-red-700 rounded text-xs">
                {unlockError}
              </div>
            )}

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Admin Password</label>
              <div className="relative">
                <input
                  type={showAdminPassword ? 'text' : 'password'}
                  value={adminPassword}
                  onChange={(e) => { setAdminPassword(e.target.value); setUnlockError(''); }}
                  autoFocus
                  required
                  placeholder="Enter admin password"
                  className="w-full px-3 py-2 pr-10 border border-gray-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-yellow-500"
                />
                <button
                  type="button"
                  tabIndex={-1}
                  onClick={() => setShowAdminPassword((v) => !v)}
                  className="absolute inset-y-0 right-0 flex items-center px-3 text-gray-400 hover:text-gray-600"
                >
                  {showAdminPassword ? (
                    <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l3.59 3.59m0 0A9.953 9.953 0 0112 5c4.478 0 8.268 2.943 9.543 7a10.025 10.025 0 01-4.132 5.411m0 0L21 21" />
                    </svg>
                  ) : (
                    <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
                    </svg>
                  )}
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between pt-1">
              <span className="text-[11px] text-gray-400">Enter: unlock &bull; Esc: cancel</span>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={closeUnlockModal}
                  className="px-3 py-1.5 text-sm text-gray-600 bg-gray-100 rounded hover:bg-gray-200"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={unlocking}
                  className="px-4 py-1.5 text-sm font-semibold bg-yellow-500 text-gray-900 rounded hover:bg-yellow-600 disabled:opacity-50"
                >
                  {unlocking ? 'Verifying...' : 'Unlock New'}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
