import { useState, useEffect, useCallback } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import api from '../services/api';
import SearchableSelect from '../components/SearchableSelect';
import Pagination from '../components/Pagination';
import { fmtDate } from '../utils/date';
import DateInput from '../components/DateInput';
import DateSortButton from '../components/DateSortButton';
import usePersistedSearchParams from '../utils/usePersistedSearchParams';

const today = () => new Date().toISOString().split('T')[0];
const monthStart = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
};

// Aggregate carton total for an order → "N <unit> + M <sub-unit>".
// Uses the product's real unit names for single-product orders (box_label /
// loose_label from the API); generic Box/Pcs for mixed-product orders.
const fmtBoxLoose = (o) => {
  const boxes = Number(o.total_boxes) || 0;
  const loose = Number(o.total_loose) || 0;
  if (boxes === 0 && loose === 0) return '—';
  const parts = [];
  if (boxes > 0) parts.push(`${boxes} ${o.box_label || (boxes === 1 ? 'Box' : 'Boxes')}`);
  if (loose > 0 || boxes === 0) parts.push(`${loose} ${o.loose_label || 'Pcs'}`);
  return parts.join(' + ');
};

export default function Orders() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams, pendingRestore] = usePersistedSearchParams('mo_filters');
  const filters = {
    customer_id: searchParams.get('customer_id') || '',
    product_id: searchParams.get('product_id') || '',
    status: searchParams.get('status') || '',
    from_date: searchParams.get('from_date') || '',
    to_date: searchParams.get('to_date') || '',
    sort_order: searchParams.get('sort_order') === 'asc' ? 'asc' : 'desc',
  };
  const page = parseInt(searchParams.get('page') || '1', 10);
  const limit = parseInt(searchParams.get('limit') || '20', 10);
  const [orders, setOrders] = useState([]);
  const [total, setTotal] = useState(0);
  const [customers, setCustomers] = useState([]);
  const [products, setProducts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState(null);
  const [selectedIndex, setSelectedIndex] = useState(0);

  const updateParams = (updates) => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      Object.entries(updates).forEach(([k, v]) => {
        if (v) next.set(k, String(v));
        else next.delete(k);
      });
      return next;
    });
  };

  const showToast = (message, type = 'success') => {
    setToast({ message, type });
    setTimeout(() => setToast(null), 3000);
  };

  const fetchOrders = async (params, pg, lim) => {
    try {
      setLoading(true);
      const cleanParams = { page: pg, limit: lim };
      Object.entries(params).forEach(([k, v]) => {
        if (v) cleanParams[k] = v;
      });
      const res = await api.get('/orders', { params: cleanParams });
      setOrders(res.data.data);
      setTotal(res.data.total);
    } catch (err) {
      showToast((err.response?.data?.error?.message || err.response?.data?.error) || 'Failed to load orders', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    api.get('/customers').then((res) => setCustomers(res.data)).catch(() => {});
    api.get('/products').then((res) => setProducts(res.data)).catch(() => {});
  }, []);

  useEffect(() => {
    if (pendingRestore) return; // wait for persisted filters to restore, then fetch once
    fetchOrders(filters, page, limit);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filters.customer_id, filters.product_id, filters.status, filters.from_date, filters.to_date, filters.sort_order, page, limit, pendingRestore]);

  const toggleSortOrder = () => {
    updateParams({ sort_order: filters.sort_order === 'desc' ? 'asc' : null, page: null });
  };

  const handleFilterChange = (e) => {
    updateParams({ [e.target.name]: e.target.value, page: null });
  };

  const handlePageChange = (pg) => {
    updateParams({ page: pg });
  };

  const handleLimitChange = (newLimit) => {
    updateParams({ limit: newLimit, page: null });
  };

  const handleDeleteOrder = async (orderId, invoiceNumber) => {
    if (!window.confirm(`Are you sure you want to delete order ${invoiceNumber}? This will reverse all stock movements.`)) return;
    try {
      await api.delete(`/orders/${orderId}`);
      showToast('Order deleted successfully');
      fetchOrders(filters, page, limit);
    } catch (err) {
      showToast((err.response?.data?.error?.message || err.response?.data?.error) || 'Failed to delete order', 'error');
    }
  };

  // Reset selectedIndex when orders data changes
  useEffect(() => {
    setSelectedIndex(0);
  }, [orders]);

  // Keyboard navigation handler
  const handleKeyDown = useCallback((e) => {
    if (loading || orders.length === 0) return;
    // Don't intercept when user is typing in an input/select
    const tag = document.activeElement?.tagName;
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;

    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        setSelectedIndex((prev) => Math.min(prev + 1, orders.length - 1));
        break;
      case 'ArrowUp':
        e.preventDefault();
        setSelectedIndex((prev) => Math.max(prev - 1, 0));
        break;
      case 'Enter': {
        e.preventDefault();
        const order = orders[selectedIndex];
        if (order) navigate(`/orders/${order.id}`);
        break;
      }
      case 'e':
      case 'E': {
        e.preventDefault();
        const order = orders[selectedIndex];
        if (order) navigate(`/orders/${order.id}/edit`);
        break;
      }
      case 'd':
      case 'D': {
        e.preventDefault();
        const order = orders[selectedIndex];
        if (order) handleDeleteOrder(order.id, order.invoice_number);
        break;
      }
      default:
        break;
    }
  }, [loading, orders, selectedIndex, navigate, handleDeleteOrder]);

  useEffect(() => {
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleKeyDown]);

  const statusBadge = (o) => {
    if (o.status === 'hold') {
      const expiresAt = o.expires_at ? new Date(o.expires_at) : null;
      const hoursLeft = expiresAt ? Math.max(0, Math.round((expiresAt - Date.now()) / 3600000)) : null;
      return (
        <span className="px-2 py-1 rounded-full text-xs font-semibold bg-amber-100 text-amber-800">
          Hold{hoursLeft !== null ? ` · ${hoursLeft}h left` : ''}
        </span>
      );
    }
    if (o.status === 'completed') return <span className="px-2 py-1 rounded-full text-xs font-semibold bg-green-100 text-green-800">Complete</span>;
    if (o.status === 'cancelled') return <span className="px-2 py-1 rounded-full text-xs font-semibold bg-red-100 text-red-700">Cancelled</span>;
    return <span className="px-2 py-1 rounded-full text-xs font-semibold bg-gray-100 text-gray-800">{o.status}</span>;
  };

  return (
    <div>
      {toast && (
        <div
          className={`fixed top-4 right-4 z-50 px-4 py-3 rounded shadow-lg text-white ${
            toast.type === 'error' ? 'bg-red-500' : 'bg-green-500'
          }`}
        >
          {toast.message}
        </div>
      )}

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-6">
        <h2 className="text-2xl font-bold text-gray-800">Material Out</h2>
        <Link
          to="/orders/new"
          className="bg-yellow-500 text-gray-900 px-4 py-2 rounded hover:bg-yellow-600 transition-colors text-center"
        >
          Create New
        </Link>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-4 mb-4 items-end">
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">Customer</label>
          <SearchableSelect
            options={customers.map((c) => ({ value: c.id, label: c.customer_name }))}
            value={filters.customer_id}
            onChange={(val) => handleFilterChange({ target: { name: 'customer_id', value: val } })}
            placeholder="All Customers"
            clearable
          />
        </div>
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">Product</label>
          <SearchableSelect
            options={products.map((p) => ({ value: p.id, label: p.product_name }))}
            value={filters.product_id}
            onChange={(val) => handleFilterChange({ target: { name: 'product_id', value: val } })}
            placeholder="All Products"
            clearable
          />
        </div>
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">Status</label>
          <select
            name="status"
            value={filters.status}
            onChange={handleFilterChange}
            className="border border-gray-300 rounded px-3 py-2 w-full"
          >
            <option value="">All Statuses</option>
            <option value="hold">Hold</option>
            <option value="completed">Complete</option>
            <option value="cancelled">Cancelled</option>
          </select>
        </div>
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">From Date</label>
          <DateInput
            name="from_date"
            value={filters.from_date}
            onChange={handleFilterChange}
            className="border border-gray-300 rounded px-3 py-2 w-full"
          />
        </div>
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">To Date</label>
          <DateInput
            name="to_date"
            value={filters.to_date}
            onChange={handleFilterChange}
            className="border border-gray-300 rounded px-3 py-2 w-full"
          />
        </div>
        <div className="flex gap-2 items-end">
          <div className="flex-1">
            <label className="block text-sm font-medium text-gray-700 mb-1">Sort</label>
            <DateSortButton sortOrder={filters.sort_order} onToggle={toggleSortOrder} className="w-full justify-center" />
          </div>
          {(filters.customer_id || filters.product_id || filters.status || filters.from_date || filters.to_date) && (
            <button
              type="button"
              onClick={() => updateParams({ customer_id: null, product_id: null, status: null, from_date: null, to_date: null, page: null })}
              className="inline-flex items-center gap-1 px-2.5 py-2 text-sm font-medium text-gray-600 bg-gray-100 hover:bg-gray-200 rounded border border-gray-300 transition-colors flex-shrink-0"
              title="Remove all filters"
            >
              <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
              </svg>
              Clear
            </button>
          )}
        </div>
      </div>

      <div className="mb-4 flex flex-wrap gap-3 text-xs text-gray-500 bg-gray-50 rounded px-3 py-2">
        <span><kbd className="px-1.5 py-0.5 bg-gray-200 rounded font-mono text-gray-700">↑↓</kbd> Navigate</span>
        <span><kbd className="px-1.5 py-0.5 bg-gray-200 rounded font-mono text-gray-700">Enter</kbd> View</span>
        <span><kbd className="px-1.5 py-0.5 bg-gray-200 rounded font-mono text-gray-700">E</kbd> Edit</span>
        <span><kbd className="px-1.5 py-0.5 bg-gray-200 rounded font-mono text-gray-700">D</kbd> Delete</span>
      </div>

      {loading ? (
        <p className="text-gray-500">Loading...</p>
      ) : orders.length === 0 ? (
        <p className="text-gray-500">No orders found.</p>
      ) : (
        <>
        {/* Mobile cards */}
        <div className="md:hidden space-y-3">
          {orders.map((o, idx) => (
            <div
              key={o.id}
              onClick={() => { setSelectedIndex(idx); navigate(`/orders/${o.id}`); }}
              className={`rounded-lg shadow p-4 space-y-2 cursor-pointer active:bg-gray-50 ${
                idx === selectedIndex ? 'bg-yellow-50 ring-2 ring-yellow-400' : 'bg-white'
              }`}
            >
              <div className="flex items-center justify-between">
                <div>
                  <span className="font-medium text-gray-900">
                    {o.invoice_number || <span className="text-gray-400 italic text-xs">Hold</span>}
                  </span>
                  {o.reference_number && <span className="text-xs text-gray-400 ml-1">({o.reference_number})</span>}
                </div>
                {statusBadge(o)}
              </div>
              <div className="text-sm text-gray-500">
                <span className="text-gray-400">Customer:</span> {o.customer_name}
                {o.party_name && <span className="text-xs text-gray-400 ml-1">({o.party_name})</span>}
              </div>
              <div className="text-sm text-gray-500">
                <span className="text-gray-400">Qty:</span>{' '}
                <span className="bg-red-100 text-red-700 px-2 py-0.5 rounded text-xs font-semibold">{fmtBoxLoose(o)}</span>
              </div>
              <div className="flex items-center justify-between">
                <div className="text-sm text-gray-500">
                  <div>
                    <span className="text-gray-400">Out Date:</span> {fmtDate(o.material_out_date || o.order_date)}
                  </div>
                  {o.order_date && (
                    <div className="text-xs text-gray-400">Order: {fmtDate(o.order_date)}</div>
                  )}
                </div>
                <div className="flex gap-3">
                  <button
                    onClick={(e) => { e.stopPropagation(); navigate(`/orders/${o.id}/edit`); }}
                    className="text-blue-600 hover:text-blue-800 text-sm font-medium"
                  >
                    Edit
                  </button>
                  <button
                    onClick={(e) => { e.stopPropagation(); handleDeleteOrder(o.id, o.invoice_number); }}
                    className="text-red-600 hover:text-red-800 text-sm font-medium"
                  >
                    Delete
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>

        {/* Desktop table */}
        <div className="hidden md:block overflow-x-auto bg-white rounded shadow">
          <table className="min-w-full divide-y divide-gray-200">
            <thead className="bg-gray-50">
              <tr>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">Invoice #</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">Customer</th>
                <th
                  onClick={toggleSortOrder}
                  title="Click to toggle Material Out date sort order"
                  className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase cursor-pointer select-none hover:text-gray-800"
                >
                  Material Out Date {filters.sort_order === 'asc' ? '↑' : '↓'}
                </th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">Total Qty</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">Status</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-200">
              {orders.map((o, idx) => (
                <tr
                  key={o.id}
                  onClick={() => { setSelectedIndex(idx); navigate(`/orders/${o.id}`); }}
                  className={`cursor-pointer ${
                    idx === selectedIndex
                      ? 'bg-yellow-50 ring-2 ring-inset ring-yellow-400'
                      : 'hover:bg-gray-50'
                  }`}
                >
                  <td className="px-6 py-4 whitespace-nowrap">
                    <div className="font-medium">{o.invoice_number || <span className="text-gray-400 italic text-xs">Hold</span>}</div>
                    {o.reference_number && <div className="text-xs text-gray-400">{o.reference_number}</div>}
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap">
                    <div>{o.customer_name}</div>
                    {o.party_name && <div className="text-xs text-gray-400">{o.party_name}</div>}
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap">
                    <div>{fmtDate(o.material_out_date || o.order_date)}</div>
                    {o.order_date && <div className="text-xs text-gray-400">Order: {fmtDate(o.order_date)}</div>}
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap">
                    <span className="bg-red-100 text-red-700 px-2 py-0.5 rounded text-xs font-semibold" title={o.total_qty != null ? `${o.total_qty} pcs` : undefined}>
                      {fmtBoxLoose(o)}
                    </span>
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap">
                    {statusBadge(o)}
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap">
                    <div className="flex gap-3">
                      <button
                        onClick={(e) => { e.stopPropagation(); navigate(`/orders/${o.id}/edit`); }}
                        className="text-blue-600 hover:text-blue-800 text-sm font-medium"
                      >
                        Edit
                      </button>
                      <button
                        onClick={(e) => { e.stopPropagation(); handleDeleteOrder(o.id, o.invoice_number); }}
                        className="text-red-600 hover:text-red-800 text-sm font-medium"
                      >
                        Delete
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <Pagination page={page} total={total} limit={limit} onPageChange={handlePageChange} onLimitChange={handleLimitChange} />
        </>
      )}
    </div>
  );
}
