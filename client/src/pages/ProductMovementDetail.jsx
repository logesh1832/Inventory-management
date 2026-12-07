import { useState, useEffect } from 'react';
import { useParams, useNavigate, useLocation, Link } from 'react-router-dom';
import api from '../services/api';
import Pagination from '../components/Pagination';
import { fmtDate } from '../utils/date';
import DateInput from '../components/DateInput';
import DateSortButton from '../components/DateSortButton';

export default function ProductMovementDetail() {
  const { id: productId } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const backTo = location.state?.from || '/stock-report';
  const returnState = { state: { from: `${location.pathname}${location.search}`, backLabel: 'Back to Report' } };

  const [product, setProduct] = useState(null);
  const [movements, setMovements] = useState([]);
  const [total, setTotal] = useState(0);
  const [totalIn, setTotalIn] = useState(0);
  const [totalOut, setTotalOut] = useState(0);
  const [page, setPage] = useState(1);
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [filterType, setFilterType] = useState('');
  const [sortOrder, setSortOrder] = useState('desc');
  const [loading, setLoading] = useState(true);
  const [movLoading, setMovLoading] = useState(false);

  useEffect(() => {
    api.get(`/inventory/live-stock/${productId}`)
      .then((res) => setProduct(res.data))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [productId]);

  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') navigate(backTo);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [navigate, backTo]);

  const fetchMovements = async (fd, td, type, sort, pg) => {
    setMovLoading(true);
    try {
      const params = { page: pg, limit: 20, sort_order: sort };
      if (fd) params.from_date = fd;
      if (td) params.to_date = td;
      if (type) params.movement_type = type;
      const res = await api.get(`/inventory/product-movements/${productId}`, { params });
      setMovements(res.data.data);
      setTotal(res.data.total);
      setTotalIn(res.data.total_in);
      setTotalOut(res.data.total_out);
    } catch {
      // ignore
    } finally {
      setMovLoading(false);
    }
  };

  useEffect(() => {
    fetchMovements('', '', '', 'desc', 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [productId]);

  const handleFilter = (fd, td, type, sort = sortOrder) => {
    setPage(1);
    fetchMovements(fd, td, type, sort, 1);
  };

  const toggleSortOrder = () => {
    const next = sortOrder === 'desc' ? 'asc' : 'desc';
    setSortOrder(next);
    handleFilter(fromDate, toDate, filterType, next);
  };

  const handlePageChange = (pg) => {
    setPage(pg);
    fetchMovements(fromDate, toDate, filterType, sortOrder, pg);
  };

  if (loading) return <p className="text-gray-500 p-6">Loading...</p>;
  if (!product) return <p className="text-gray-500 p-6">Product not found.</p>;

  const { unit, sub_unit: subUnit, qty_per_box: qtyPerBox } = product.product;

  // IN quantities are now stored in PCS (sub-unit); convert to Box display
  const fmtIn = (qty) => {
    if (!subUnit || !qtyPerBox) return `${qty} ${unit || ''}`.trim();
    const boxes = Math.floor(qty / qtyPerBox);
    const remaining = qty % qtyPerBox;
    const boxPart = boxes > 0 || remaining === 0 ? `${boxes} ${unit}` : '';
    const pcsPart = remaining > 0 ? `${remaining} ${subUnit}` : '';
    const display = [boxPart, pcsPart].filter(Boolean).join(' + ');
    return display;
  };
  const fmtOut = (qty) => {
    if (!subUnit || !qtyPerBox) return `${qty} ${unit || ''}`.trim();
    if (qty < qtyPerBox) return `${qty} ${subUnit}`;
    const boxes = Math.floor(qty / qtyPerBox);
    const remaining = qty % qtyPerBox;
    if (remaining === 0) return `${boxes} ${unit}`;
    return `${boxes} ${unit} + ${remaining} ${subUnit}`;
  };

  const isGenericParty = (name) => {
    const n = (name || '').trim().toLowerCase();
    return !n || n === 'customer' || n === 'supplier';
  };

  const formatPartyName = (m) => {
    const party = (m.party_name || '').trim();
    const base = ((m.movement_type === 'IN' ? m.supplier_name : m.customer_name) || m.supplier_name || m.customer_name || '').trim();

    if (party) {
      if (!isGenericParty(base) && base.toLowerCase() !== party.toLowerCase()) {
        return { primary: party, secondary: base };
      }
      return { primary: party, secondary: null };
    }
    return { primary: base || '\u2014', secondary: null };
  };

  return (
    <div>
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-6">
        <h2 className="text-2xl font-bold text-gray-800">Product Movement Detail</h2>
        <Link
          to={backTo}
          className="bg-yellow-500 text-gray-900 px-4 py-2 rounded hover:bg-yellow-600 transition-colors text-sm font-semibold text-center"
        >
          Back to Reports
        </Link>
      </div>

      {/* Product Info Card */}
      <div className="bg-white rounded-lg shadow p-5 sm:p-8 mb-6">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 mb-6 pb-6 border-b border-gray-200">
          <div>
            <h3 className="text-lg font-bold text-gray-800">{product.product.product_name}</h3>
            <p className="text-sm text-gray-500 mt-1">
              Unit: <span className="font-medium text-gray-700">{product.product.unit}</span>
            </p>
          </div>
          <div className="text-left sm:text-right">
            <p className="text-sm text-gray-500">Current Stock</p>
            {subUnit && qtyPerBox ? (
              <>
                <p className="text-2xl font-bold text-gray-800">
                  {Math.floor(product.total_stock / qtyPerBox)}
                  <span className="text-base font-normal ml-1 text-gray-500">{unit}</span>
                  {product.total_stock % qtyPerBox > 0 && (
                    <span className="text-base font-normal ml-1 text-gray-500">
                      + {product.total_stock % qtyPerBox} {subUnit}
                    </span>
                  )}
                </p>
                <p className="text-sm text-gray-400">{product.total_stock} {subUnit}</p>
              </>
            ) : (
              <p className="text-2xl font-bold text-gray-800">
                {product.total_stock}
                {unit && <span className="text-base font-normal ml-1 text-gray-500">{unit}</span>}
              </p>
            )}
          </div>
        </div>

        {/* Summary cards */}
        <div className="flex flex-wrap gap-4">
          <div className="bg-green-50 rounded-lg px-4 py-3 min-w-[120px]">
            <p className="text-xs text-green-600 font-medium">Total In</p>
            <p className="text-xl font-bold text-green-800">{fmtIn(totalIn)}</p>
          </div>
          <div className="bg-red-50 rounded-lg px-4 py-3 min-w-[120px]">
            <p className="text-xs text-red-600 font-medium">Total Out</p>
            <p className="text-xl font-bold text-red-800">{fmtOut(totalOut)}</p>
          </div>
          <div className="bg-blue-50 rounded-lg px-4 py-3 min-w-[120px]">
            <p className="text-xs text-blue-600 font-medium">Total Movements</p>
            <p className="text-xl font-bold text-blue-800">{total}</p>
          </div>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap gap-3 mb-4 items-end">
        <div className="w-full sm:w-auto">
          <label className="block text-xs font-medium text-gray-500 mb-1">From Date</label>
          <DateInput
            value={fromDate}
            onChange={(e) => { setFromDate(e.target.value); handleFilter(e.target.value, toDate, filterType); }}
            className="border border-gray-300 rounded px-3 py-2 w-full sm:w-40 text-sm"
          />
        </div>
        <div className="w-full sm:w-auto">
          <label className="block text-xs font-medium text-gray-500 mb-1">To Date</label>
          <DateInput
            value={toDate}
            onChange={(e) => { setToDate(e.target.value); handleFilter(fromDate, e.target.value, filterType); }}
            className="border border-gray-300 rounded px-3 py-2 w-full sm:w-40 text-sm"
          />
        </div>
        <div className="w-full sm:w-auto">
          <label className="block text-xs font-medium text-gray-500 mb-1">Type</label>
          <select
            value={filterType}
            onChange={(e) => { setFilterType(e.target.value); handleFilter(fromDate, toDate, e.target.value); }}
            className="border border-gray-300 rounded px-3 py-2 w-full sm:w-32 text-sm"
          >
            <option value="">All</option>
            <option value="IN">IN</option>
            <option value="OUT">OUT</option>
          </select>
        </div>
        <div className="w-full sm:w-auto">
          <label className="block text-xs font-medium text-gray-500 mb-1">Sort</label>
          <DateSortButton sortOrder={sortOrder} onToggle={toggleSortOrder} className="w-full sm:w-auto justify-center" />
        </div>

      </div>

      {/* Movements Table */}
      {movLoading ? (
        <p className="text-gray-500">Loading movements...</p>
      ) : movements.length === 0 ? (
        <p className="text-gray-500">No movements found for this product.</p>
      ) : (
        <>
          {/* Mobile cards */}
          <div className="md:hidden space-y-3">
            {movements.map((m) => {
              const partyInfo = formatPartyName(m);
              return (
              <div key={m.id} className="bg-white rounded-lg shadow p-4 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-sm text-gray-700">{fmtDate(m.created_at)}</span>
                  <span
                    className={`inline-block px-2 py-0.5 rounded text-xs font-semibold ${
                      m.movement_type === 'IN' ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'
                    }`}
                  >
                    {m.movement_type === 'IN' ? fmtIn(m.quantity) : fmtOut(m.quantity)}
                  </span>
                </div>
                <div className="text-sm text-gray-500">
                  <span className="text-gray-400">Batch:</span> {m.batch_number || '\u2014'}
                </div>
                <div className="text-sm text-gray-500">
                  <span className="text-gray-400">
                    {m.movement_type === 'IN' ? 'Supplier' : 'Customer'}:
                  </span>{' '}
                  {partyInfo.primary}
                  {partyInfo.secondary && <span className="text-xs text-gray-400 ml-1">({partyInfo.secondary})</span>}
                </div>
                <div className="text-sm">
                  {m.reference_type === 'ORDER' && m.reference_id ? (
                    <button
                      onClick={() => navigate(`/orders/${m.reference_id}`, returnState)}
                      className="text-blue-600 hover:text-blue-800 hover:underline text-xs font-medium"
                    >
                      {m.invoice_number || `Order #${m.reference_id}`}
                    </button>
                  ) : m.voucher_number ? (
                    <button
                      onClick={() => navigate(`/batches/view?voucher=${m.voucher_number}`, returnState)}
                      className="text-blue-600 hover:text-blue-800 hover:underline text-xs font-medium"
                    >
                      {m.voucher_number}
                    </button>
                  ) : null}
                  {(m.reference_number || m.order_reference) && (
                    <div className="text-xs text-gray-400 mt-0.5">
                      Ref: {m.reference_number || m.order_reference}
                    </div>
                  )}
                </div>
              </div>
              );
            })}
          </div>

          {/* Desktop table */}
          <div className="hidden md:block bg-white rounded-lg shadow overflow-hidden">
            <table className="min-w-full divide-y divide-gray-200">
              <thead className="bg-gray-50">
                <tr>
                  <th
                    onClick={toggleSortOrder}
                    title="Click to toggle date sort order"
                    className="px-5 py-3 text-left text-xs font-medium text-gray-500 uppercase cursor-pointer select-none hover:text-gray-800"
                  >
                    Date {sortOrder === 'asc' ? '↑' : '↓'}
                  </th>
                  <th className="px-5 py-3 text-left text-xs font-medium text-gray-500 uppercase">Type</th>
                  <th className="px-5 py-3 text-left text-xs font-medium text-gray-500 uppercase">Quantity</th>
                  <th className="px-5 py-3 text-left text-xs font-medium text-gray-500 uppercase">Batch #</th>
                  <th className="px-5 py-3 text-left text-xs font-medium text-gray-500 uppercase">Supplier / Customer</th>
                  <th className="px-5 py-3 text-left text-xs font-medium text-gray-500 uppercase">Reference</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200">
                {movements.map((m) => {
                  const partyInfo = formatPartyName(m);
                  return (
                  <tr key={m.id} className="hover:bg-gray-50">
                    <td className="px-5 py-3 text-sm text-gray-700 whitespace-nowrap">
                      {fmtDate(m.created_at)}
                    </td>
                    <td className="px-5 py-3 text-sm">
                      <span
                        className={`inline-block px-2 py-0.5 rounded text-xs font-semibold ${
                          m.movement_type === 'IN' ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'
                        }`}
                      >
                        {m.movement_type}
                      </span>
                    </td>
                    <td className="px-5 py-3 text-sm font-medium">
                      <span className={m.movement_type === 'IN' ? 'text-green-700' : 'text-red-700'}>
                        {m.movement_type === 'IN' ? fmtIn(m.quantity) : fmtOut(m.quantity)}
                      </span>
                    </td>
                    <td className="px-5 py-3 text-sm text-gray-600">{m.batch_number || '\u2014'}</td>
                    <td className="px-5 py-3 text-sm text-gray-600">
                      <div>{partyInfo.primary}</div>
                      {partyInfo.secondary && <div className="text-xs text-gray-400">{partyInfo.secondary}</div>}
                    </td>
                    <td className="px-5 py-3 text-sm">
                      {m.reference_type === 'ORDER' && m.reference_id ? (
                        <button
                          onClick={() => navigate(`/orders/${m.reference_id}`, returnState)}
                          className="text-blue-600 hover:text-blue-800 hover:underline font-medium"
                        >
                          {m.invoice_number || `Order #${m.reference_id}`}
                        </button>
                      ) : m.voucher_number ? (
                        <button
                          onClick={() => navigate(`/batches/view?voucher=${m.voucher_number}`, returnState)}
                          className="text-blue-600 hover:text-blue-800 hover:underline font-medium"
                        >
                          {m.voucher_number}
                        </button>
                      ) : (
                        <span className="text-gray-400">{'\u2014'}</span>
                      )}
                      {(m.reference_number || m.order_reference) && (
                        <div className="text-xs text-gray-400 mt-0.5">
                          Ref: {m.reference_number || m.order_reference}
                        </div>
                      )}
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <Pagination page={page} total={total} limit={20} onPageChange={handlePageChange} />
        </>
      )}
    </div>
  );
}
