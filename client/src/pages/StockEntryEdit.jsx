import { useState, useEffect, useRef } from 'react';
import { useNavigate, useParams, useLocation } from 'react-router-dom';
import api, { getFileUrl } from '../services/api';
import SearchableSelect from '../components/SearchableSelect';
import DateInput from '../components/DateInput';

const toDateStr = (v) => {
  if (!v) return '';
  const d = new Date(v);
  if (isNaN(d)) return '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const focusProduct = (rowId) => {
  setTimeout(() => {
    const el = document.querySelector(`[data-row-product="${rowId}"] button`);
    if (el) el.focus();
  }, 50);
};

const focusBatchToggle = (rowId) => {
  setTimeout(() => {
    const el = document.querySelector(`[data-batch-toggle="${rowId}"]`);
    if (el) el.focus();
  }, 50);
};

const focusBatchInput = (rowId) => {
  setTimeout(() => {
    const el = document.querySelector(`[data-batch-input="${rowId}"]`);
    if (el) {
      const btn = el.querySelector('button');
      if (btn && !btn.disabled) { btn.focus(); }
      else if (!btn) el.focus();
    }
  }, 50);
};

const focusRowUnit = (rowId) => {
  setTimeout(() => {
    const btn = document.querySelector(`[data-row-unit="${rowId}"] button`);
    if (btn) btn.focus();
  }, 50);
};

const focusMfd = (rowId) => {
  setTimeout(() => {
    const el = document.querySelector(`[data-mfd="${rowId}"]`);
    if (el) el.focus();
  }, 50);
};

const focusExpiry = (rowId) => {
  setTimeout(() => {
    const el = document.querySelector(`[data-expiry="${rowId}"]`);
    if (el) el.focus();
  }, 50);
};

let tempIdCounter = 0;
const makeTempId = () => `new-${Date.now()}-${++tempIdCounter}`;

export default function StockEntryEdit() {
  const { id } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const backTo = location.state?.from || '/batches';

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [suppliers, setSuppliers] = useState([]);
  const [products, setProducts] = useState([]);
  const [toast, setToast] = useState(null);
  const [errors, setErrors] = useState({});

  // Header fields
  const [supplierId, setSupplierId] = useState('');
  const [receivedDate, setReceivedDate] = useState('');
  const [referenceNumber, setReferenceNumber] = useState('');
  const [partyName, setPartyName] = useState('');
  const [voucherNumber, setVoucherNumber] = useState('');

  // Rows: existing entries have a UUID id, new ones have "new-..." prefix
  const [rows, setRows] = useState([]);
  // Track ids of rows that were deleted (existing only)
  const [deletedIds, setDeletedIds] = useState([]);

  const formRef = useRef(null);
  const qtyRefs = useRef({});
  const dateRef = useRef(null);
  const refNumRef = useRef(null);
  const partyNameRef = useRef(null);
  const saveBtnRef = useRef(null);

  const isNewRow = (row) => String(row.id).startsWith('new-');

  useEffect(() => {
    Promise.all([
      api.get('/customers'),
      api.get('/products'),
    ]).then(([suppRes, prodRes]) => {
      setSuppliers(suppRes.data);
      setProducts(prodRes.data);
    }).catch(() => {});

    loadSiblings();
  }, [id]);

  const loadSiblings = async () => {
    try {
      const res = await api.get(`/batches/stock-entries/${id}/siblings`);
      const entries = res.data;
      if (entries.length === 0) {
        setLoading(false);
        return;
      }

      setSupplierId(entries[0].supplier_id || '');
      setReceivedDate(toDateStr(entries[0].received_date));
      setReferenceNumber(entries[0].reference_number || '');
      setPartyName(entries[0].party_name || '');
      setVoucherNumber(entries[0].voucher_number || '');

      const rowsData = [];
      for (const e of entries) {
        let productBatches = [];
        if (e.batch_tracking && e.product_id) {
          try {
            const { data } = await api.get(`/batches/product/${e.product_id}`);
            productBatches = data.filter((b) => b.batch_number && b.id !== e.batch_id);
          } catch {}
        }

        // Stored in PCS after migration; convert back to display unit
        const ePqs = e.qty_per_box;
        const eSub = e.sub_unit;
        const isPcsEntry = eSub && ePqs && (e.quantity % ePqs !== 0);
        const displayQty = (eSub && ePqs && !isPcsEntry) ? String(e.quantity / ePqs) : String(e.quantity);
        const displayUnit = isPcsEntry ? 'pieces' : 'boxes';

        rowsData.push({
          id: e.id,
          product_id: e.product_id,
          product_name: e.product_name,
          product_code: e.product_code,
          batch_tracking: e.batch_tracking,
          batch_id: e.batch_id,
          quantity: displayQty,
          qty_unit: displayUnit,
          batchMode: 'current',
          existing_batch_id: '',
          batch_number: e.batch_number || '',
          manufacture_date: toDateStr(e.manufacture_date),
          expiry_date: toDateStr(e.expiry_date),
          productBatches,
        });
      }

      setRows(rowsData);
    } catch {
      setToast({ message: 'Failed to load stock entries', type: 'error' });
    } finally {
      setLoading(false);
    }
  };

  const showToast = (message, type = 'success') => {
    setToast({ message, type });
    setTimeout(() => setToast(null), 4000);
  };

  const addRow = () => {
    const newId = makeTempId();
    setRows((prev) => [
      ...prev,
      {
        id: newId,
        product_id: '',
        product_name: '',
        product_code: '',
        batch_tracking: false,
        batch_id: null,
        quantity: '',
        qty_unit: 'boxes',
        batchMode: 'new',
        existing_batch_id: '',
        batch_number: '',
        manufacture_date: '',
        expiry_date: '',
        productBatches: [],
      },
    ]);
    // Focus the new row's product selector
    setTimeout(() => focusProduct(newId), 100);
  };

  const removeRow = async (rowId) => {
    if (isNewRow({ id: rowId })) {
      // Just remove from state
      setRows((prev) => prev.filter((r) => r.id !== rowId));
      return;
    }

    // Existing row — confirm and delete via API
    if (!window.confirm('Delete this stock entry? This will reverse the batch quantity.')) return;
    try {
      await api.delete(`/batches/stock-entries/${rowId}`);
      setRows((prev) => prev.filter((r) => r.id !== rowId));
      setDeletedIds((prev) => [...prev, rowId]);
      showToast('Entry deleted');
    } catch (err) {
      showToast((err.response?.data?.error?.message || err.response?.data?.error) || 'Failed to delete entry', 'error');
    }
  };

  const updateRow = (rowId, field, value) => {
    setRows((prev) =>
      prev.map((r) => {
        if (r.id !== rowId) return r;
        const updated = { ...r, [field]: value };
        if (field === 'batchMode') {
          if (value !== 'existing') updated.existing_batch_id = '';
        }
        return updated;
      })
    );
    if (errors[rowId]) {
      setErrors((prev) => ({ ...prev, [rowId]: undefined }));
    }
  };

  const handleProductChange = async (rowId, productId) => {
    const product = products.find((p) => p.id === productId);
    setRows((prev) =>
      prev.map((r) => {
        if (r.id !== rowId) return r;
        return {
          ...r,
          product_id: productId,
          product_name: product?.product_name || '',
          product_code: product?.product_code || '',
          batch_tracking: product?.batch_tracking || false,
          batchMode: isNewRow(r) ? 'new' : 'current',
          existing_batch_id: '',
          batch_number: '',
          manufacture_date: '',
          expiry_date: '',
          productBatches: [],
        };
      })
    );

    if (!productId) return;

    if (product?.batch_tracking) {
      try {
        const { data } = await api.get(`/batches/product/${productId}`);
        setRows((prev) =>
          prev.map((r) => {
            if (r.id !== rowId) return r;
            return { ...r, productBatches: data.filter((b) => b.batch_number && b.id !== r.batch_id) };
          })
        );
      } catch {}
    }
  };

  const validate = () => {
    const newErrors = {};
    if (!supplierId) newErrors.supplier = 'Supplier is required';
    if (!receivedDate) newErrors.date = 'Date is required';

    if (rows.length === 0) {
      newErrors.general = 'At least one item is required';
    }

    rows.forEach((row) => {
      const rowErrors = [];
      if (!row.product_id) rowErrors.push('Select a product');
      if (!row.quantity || Number(row.quantity) <= 0) rowErrors.push('Enter quantity');
      if (row.batch_tracking && row.batchMode === 'existing' && !row.existing_batch_id) rowErrors.push('Select a batch');
      if (rowErrors.length > 0) newErrors[row.id] = rowErrors.join(', ');
    });

    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const handleSubmit = async (e) => {
    e?.preventDefault();
    if (!validate()) return;

    setSaving(true);
    try {
      const existingRows = rows.filter((r) => !isNewRow(r));
      const newRows = rows.filter((r) => isNewRow(r));

      // Update existing entries
      for (const row of existingRows) {
        const prod = products.find((p) => p.id === row.product_id);
        const rawQty = Number(row.quantity);
        const savedQty = (prod && prod.sub_unit && prod.qty_per_box && (row.qty_unit || 'boxes') === 'boxes')
          ? rawQty * prod.qty_per_box : rawQty;
        const payload = {
          product_id: row.product_id,
          quantity: savedQty,
          supplier_id: supplierId || null,
          received_date: receivedDate || null,
          reference_number: referenceNumber || null,
          party_name: partyName || null,
        };

        if (row.batchMode === 'existing') {
          payload.move_to_batch_id = row.existing_batch_id;
        } else {
          payload.batch_number = row.batch_number || null;
          payload.manufacture_date = row.manufacture_date || null;
          payload.expiry_date = row.expiry_date || null;
        }

        await api.put(`/batches/stock-entries/${row.id}`, payload);
      }

      // Create new entries via bulk endpoint
      if (newRows.length > 0) {
        const items = newRows.map((row) => {
          const prod = products.find((p) => p.id === row.product_id);
          const rawQty = Number(row.quantity);
          const savedQty = (prod && prod.sub_unit && prod.qty_per_box && (row.qty_unit || 'boxes') === 'boxes')
            ? rawQty * prod.qty_per_box : rawQty;
          const item = {
            product_id: row.product_id,
            quantity: savedQty,
          };
          if (row.batch_tracking && row.batchMode === 'existing' && row.existing_batch_id) {
            item.existing_batch_id = row.existing_batch_id;
          } else {
            if (row.batch_number) item.new_batch_number = row.batch_number;
            if (row.manufacture_date) item.manufacture_date = row.manufacture_date;
            if (row.expiry_date) item.expiry_date = row.expiry_date;
          }
          return item;
        });

        await api.post('/batches/bulk', {
          supplier_id: supplierId,
          received_date: receivedDate,
          reference_number: referenceNumber || undefined,
          party_name: partyName || undefined,
          voucher_number: voucherNumber || undefined,
          items,
        });
      }

      const total = existingRows.length + newRows.length;
      showToast(`${total} entry(s) saved successfully`);
      setTimeout(() => navigate(backTo), 600);
    } catch (err) {
      showToast((err.response?.data?.error?.message || err.response?.data?.error) || 'Failed to save', 'error');
    } finally {
      setSaving(false);
    }
  };

  // Keyboard: Shift+Enter = save, Ctrl+I = add item, Esc = cancel
  useEffect(() => {
    const handleKey = (e) => {
      if (e.shiftKey && e.key === 'Enter') {
        e.preventDefault();
        formRef.current?.requestSubmit();
      }
      if (e.ctrlKey && e.key === 'i') {
        e.preventDefault();
        addRow();
      }
      if (e.key === 'Escape' && !e.defaultPrevented) {
        navigate(backTo);
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [navigate, backTo]);

  const handleQtyKeyDown = (e, row) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (e.shiftKey) { formRef.current?.requestSubmit(); return; }
      const prod = products.find((p) => p.id === row.product_id);
      if (prod && prod.sub_unit && prod.qty_per_box) {
        focusRowUnit(row.id);
      } else if (row.batch_tracking) {
        focusBatchToggle(row.id);
      } else {
        focusNextRowQty(row.id);
      }
    }
  };

  const focusNextRowQty = (rowId) => {
    const idx = rows.findIndex((r) => r.id === rowId);
    if (idx < rows.length - 1) {
      const next = rows[idx + 1];
      setTimeout(() => qtyRefs.current[next.id]?.focus(), 50);
    } else {
      setTimeout(() => saveBtnRef.current?.focus(), 50);
    }
  };

  const handleBatchToggleKeyDown = (e, row) => {
    if (e.key === 'Tab' || e.key === ' ' || e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      const modes = isNewRow(row) ? [] : ['current'];
      if (row.productBatches.length > 0) modes.push('existing');
      modes.push('new');
      const idx = modes.indexOf(row.batchMode);
      const next = modes[(idx + 1) % modes.length];
      updateRow(row.id, 'batchMode', next);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (e.shiftKey) { formRef.current?.requestSubmit(); return; }
      if (row.batchMode === 'existing') {
        focusBatchInput(row.id);
      } else {
        const el = document.querySelector(`[data-batch-input="${row.id}"]`);
        if (el) el.focus();
      }
    }
  };

  const handleBatchNumberKeyDown = (e, row) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (e.shiftKey) { formRef.current?.requestSubmit(); return; }
      focusMfd(row.id);
    }
  };

  const handleMfdKeyDown = (e, row) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (e.shiftKey) { formRef.current?.requestSubmit(); return; }
      focusExpiry(row.id);
    }
  };

  const handleExpiryKeyDown = (e, row) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (e.shiftKey) { formRef.current?.requestSubmit(); return; }
      focusNextRowQty(row.id);
    }
  };

  const handleDateKeyDown = (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      refNumRef.current?.focus();
    }
  };

  if (loading) return <p className="text-gray-500">Loading...</p>;
  if (rows.length === 0 && deletedIds.length === 0) return <p className="text-red-500">No stock entries found.</p>;

  return (
    <div>
      {toast && (
        <div className={`fixed top-4 right-4 z-50 px-4 py-3 rounded shadow-lg text-white ${toast.type === 'error' ? 'bg-red-500' : 'bg-green-500'}`}>
          {toast.message}
        </div>
      )}

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-6">
        <h2 className="text-2xl font-bold text-gray-800">Edit Stock Entry</h2>
        <button onClick={() => navigate(backTo)} tabIndex={-1} className="text-sm text-gray-500 hover:text-gray-700">
          &larr; {location.state?.backLabel || 'Back to Material In'}
        </button>
      </div>

      {/* Keyboard shortcut hints */}
      <div className="flex flex-wrap gap-3 mb-4 text-xs text-gray-400">
        <span className="bg-gray-100 px-2 py-1 rounded"><kbd className="font-mono font-semibold text-gray-500">Enter</kbd> next field</span>
        <span className="bg-gray-100 px-2 py-1 rounded"><kbd className="font-mono font-semibold text-gray-500">Enter &times;2</kbd> open dropdown</span>
        <span className="bg-gray-100 px-2 py-1 rounded"><kbd className="font-mono font-semibold text-gray-500">Tab / Space</kbd> switch batch mode</span>
        <span className="bg-gray-100 px-2 py-1 rounded"><kbd className="font-mono font-semibold text-gray-500">Ctrl+I</kbd> add item</span>
        <span className="bg-gray-100 px-2 py-1 rounded"><kbd className="font-mono font-semibold text-gray-500">Shift+Enter</kbd> save all</span>
        <span className="bg-gray-100 px-2 py-1 rounded"><kbd className="font-mono font-semibold text-gray-500">Esc</kbd> cancel</span>
      </div>

      <form ref={formRef} onSubmit={handleSubmit}>
        {/* Top Section: Supplier + Date */}
        <div className="bg-white rounded-lg shadow p-5 mb-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Supplier</label>
              <SearchableSelect
                options={suppliers.map((s) => ({ value: s.id, label: s.customer_name }))}
                value={supplierId}
                onChange={(val) => { setSupplierId(val); setErrors((p) => ({ ...p, supplier: undefined })); }}
                placeholder="Select supplier..."
                error={!!errors.supplier}
                autoFocus
                onEnterAfterSelect={() => dateRef.current?.focus()}
              />
              {errors.supplier && <p className="text-red-500 text-xs mt-1">{errors.supplier}</p>}
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Received Date</label>
              <DateInput
                ref={dateRef}
                value={receivedDate}
                onChange={(e) => { setReceivedDate(e.target.value); setErrors((p) => ({ ...p, date: undefined })); }}
                onKeyDown={handleDateKeyDown}
                className={`w-full border rounded px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-yellow-500 ${errors.date ? 'border-red-500' : 'border-gray-300'}`}
              />
              {errors.date && <p className="text-red-500 text-xs mt-1">{errors.date}</p>}
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mt-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Reference Number</label>
              <input ref={refNumRef} type="text" value={referenceNumber} onChange={(e) => setReferenceNumber(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); partyNameRef.current?.focus(); } }}
                placeholder="Enter reference number"
                className="w-full border border-gray-300 rounded px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-yellow-500" />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Party Name</label>
              <input ref={partyNameRef} type="text" value={partyName} onChange={(e) => setPartyName(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); if (rows.length > 0) focusProduct(rows[0].id); } }}
                placeholder="Enter customer/party name"
                className="w-full border border-gray-300 rounded px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-yellow-500" />
            </div>
          </div>
        </div>

        {/* Items */}
        <div className="bg-white rounded-lg shadow overflow-hidden mb-4">
          <div className="px-5 py-3 border-b border-gray-200 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-gray-700">Items ({rows.length})</h3>
            <button
              type="button"
              onClick={addRow}
              className="text-sm font-medium text-yellow-700 bg-yellow-100 hover:bg-yellow-200 px-3 py-1 rounded transition-colors"
            >
              + Add Item
            </button>
          </div>

          {errors.general && (
            <div className="px-5 py-2 bg-red-50 border-b border-red-200">
              <p className="text-red-600 text-xs">{errors.general}</p>
            </div>
          )}

          <div className="divide-y divide-gray-100">
            {rows.map((row, idx) => (
              <div key={row.id} className={`px-5 py-4 ${errors[row.id] ? 'bg-red-50' : ''}`}>
                {/* Row header */}
                <div className="flex items-center justify-between mb-3">
                  <div className="flex items-center gap-2">
                    {row.product_id && (() => {
                      const prod = products.find(p => p.id === row.product_id);
                      return prod?.image_url ? (
                        <img src={getFileUrl(prod.image_url)} alt="" className="h-14 w-14 rounded object-cover" />
                      ) : null;
                    })()}
                    <span className="text-xs font-semibold text-gray-400">
                      ITEM {idx + 1}
                      {isNewRow(row) && (
                        <span className="ml-2 text-green-600 bg-green-50 px-1.5 py-0.5 rounded">NEW</span>
                      )}
                    </span>
                  </div>
                  {rows.length > 1 && (
                    <button
                      type="button"
                      onClick={() => removeRow(row.id)}
                      className="text-red-500 hover:text-red-700 text-xs font-medium"
                    >
                      Remove
                    </button>
                  )}
                </div>

                {/* Product + Quantity */}
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 mb-3">
                  <div className="sm:col-span-8" data-row-product={row.id}>
                    <label className="block text-xs font-medium text-gray-500 mb-1">Product <span className="text-red-500">*</span></label>
                    <SearchableSelect
                      options={products.map((p) => ({ value: p.id, label: p.product_name }))}
                      value={row.product_id}
                      onChange={(val) => handleProductChange(row.id, val)}
                      placeholder="Select product..."
                      autoFocusNext={{ current: qtyRefs.current[row.id] }}
                    />
                  </div>
                  <div className="sm:col-span-4">
                    <label className="block text-xs font-medium text-gray-500 mb-1">Quantity <span className="text-red-500">*</span></label>
                    <div className="flex gap-1">
                      <input
                        ref={(el) => (qtyRefs.current[row.id] = el)}
                        type="number"
                        min="1"
                        value={row.quantity}
                        onChange={(e) => updateRow(row.id, 'quantity', e.target.value)}
                        onKeyDown={(e) => handleQtyKeyDown(e, row)}
                        placeholder="0"
                        className="flex-1 border border-gray-300 rounded px-2.5 py-1.5 text-sm focus:outline-none focus:ring-1 focus:ring-yellow-500"
                      />
                      {(() => {
                        const prod = products.find((p) => p.id === row.product_id);
                        if (prod && prod.sub_unit && prod.qty_per_box) {
                          return (
                            <div data-row-unit={row.id} className="w-24 flex-shrink-0">
                              <SearchableSelect
                                searchable={false}
                                options={[
                                  { value: 'boxes', label: prod.unit },
                                  { value: 'pieces', label: prod.sub_unit },
                                ]}
                                value={row.qty_unit || 'boxes'}
                                onChange={(val) => updateRow(row.id, 'qty_unit', val)}
                                buttonClassName="!px-2 !py-1.5 !text-sm"
                                onEnterAfterSelect={() => {
                                  if (row.batch_tracking) focusBatchToggle(row.id);
                                  else focusNextRowQty(row.id);
                                }}
                              />
                            </div>
                          );
                        }
                        return null;
                      })()}
                    </div>
                    {(() => {
                      const prod = products.find((p) => p.id === row.product_id);
                      if (prod && prod.sub_unit && prod.qty_per_box && row.quantity) {
                        const qty = Number(row.quantity);
                        const ppb = prod.qty_per_box;
                        if ((row.qty_unit || 'boxes') === 'boxes') {
                          return (
                            <p className="text-xs text-blue-600 font-medium mt-1">
                              {qty} {prod.unit} x {ppb} = {qty * ppb} {prod.sub_unit}
                            </p>
                          );
                        } else {
                          const boxes = Math.floor(qty / ppb);
                          const remaining = qty % ppb;
                          return (
                            <p className="text-xs text-blue-600 font-medium mt-1">
                              {boxes > 0 ? `${boxes} ${prod.unit}` : ''}{boxes > 0 && remaining > 0 ? ' + ' : ''}{remaining > 0 ? `${remaining} ${prod.sub_unit}` : ''}{boxes === 0 && remaining === 0 ? `0 ${prod.sub_unit}` : ''}
                            </p>
                          );
                        }
                      }
                      return null;
                    })()}
                  </div>
                </div>

                {/* Batch section (only if batch tracked) */}
                {row.batch_tracking && (
                  <div className="mb-3">
                    <label className="block text-xs font-medium text-gray-500 mb-1">Batch</label>
                    <div className="space-y-3">
                      {/* Toggle */}
                      <div
                        data-batch-toggle={row.id}
                        tabIndex={0}
                        onKeyDown={(e) => handleBatchToggleKeyDown(e, row)}
                        className="flex bg-gray-100 rounded text-xs overflow-hidden w-fit focus:outline-none focus:ring-2 focus:ring-yellow-500"
                      >
                        {!isNewRow(row) && (
                          <span
                            onClick={() => updateRow(row.id, 'batchMode', 'current')}
                            className={`px-3 py-1.5 transition-colors cursor-pointer ${row.batchMode === 'current' ? 'bg-yellow-500 text-gray-900 font-semibold' : 'text-gray-500'}`}
                          >
                            Current Batch
                          </span>
                        )}
                        {row.productBatches.length > 0 && (
                          <span
                            onClick={() => updateRow(row.id, 'batchMode', 'existing')}
                            className={`px-3 py-1.5 transition-colors cursor-pointer ${row.batchMode === 'existing' ? 'bg-yellow-500 text-gray-900 font-semibold' : 'text-gray-500'}`}
                          >
                            {isNewRow(row) ? 'Existing Batch' : 'Move to Existing'}
                          </span>
                        )}
                        <span
                          onClick={() => updateRow(row.id, 'batchMode', 'new')}
                          className={`px-3 py-1.5 transition-colors cursor-pointer ${row.batchMode === 'new' ? 'bg-yellow-500 text-gray-900 font-semibold' : 'text-gray-500'}`}
                        >
                          New Batch
                        </span>
                      </div>

                      {/* Batch input based on mode */}
                      {row.batchMode === 'existing' ? (
                        <div data-batch-input={row.id}>
                          <SearchableSelect
                            options={row.productBatches.map((b) => ({
                              value: b.id,
                              label: `${b.batch_number} (Remaining: ${b.quantity_remaining})`,
                            }))}
                            value={row.existing_batch_id}
                            onChange={(val) => updateRow(row.id, 'existing_batch_id', val)}
                            placeholder="Select existing batch..."
                            onEnterAfterSelect={() => focusNextRowQty(row.id)}
                          />
                        </div>
                      ) : row.batchMode === 'current' && !isNewRow(row) ? (
                        <>
                          <div>
                            <label className="block text-xs font-medium text-gray-500 mb-1">Batch Number</label>
                            <input
                              data-batch-input={row.id}
                              type="text"
                              value={row.batch_number}
                              onChange={(e) => updateRow(row.id, 'batch_number', e.target.value)}
                              onKeyDown={(e) => handleBatchNumberKeyDown(e, row)}
                              className="w-full sm:w-64 border border-gray-300 rounded px-2.5 py-1.5 text-sm focus:outline-none focus:ring-1 focus:ring-yellow-500"
                            />
                          </div>
                          <div className="grid grid-cols-2 gap-3 p-3 bg-blue-50 rounded border border-blue-100">
                            <div>
                              <label className="block text-xs font-medium text-blue-700 mb-1">Manufacture Date</label>
                              <DateInput
                                data-mfd={row.id}
                                value={row.manufacture_date}
                                onChange={(e) => updateRow(row.id, 'manufacture_date', e.target.value)}
                                onKeyDown={(e) => handleMfdKeyDown(e, row)}
                                className="w-full border border-blue-200 rounded px-2.5 py-1.5 text-sm focus:outline-none focus:ring-1 focus:ring-blue-400 bg-white"
                              />
                            </div>
                            <div>
                              <label className="block text-xs font-medium text-blue-700 mb-1">Expiry Date</label>
                              <DateInput
                                data-expiry={row.id}
                                value={row.expiry_date}
                                onChange={(e) => updateRow(row.id, 'expiry_date', e.target.value)}
                                onKeyDown={(e) => handleExpiryKeyDown(e, row)}
                                className="w-full border border-blue-200 rounded px-2.5 py-1.5 text-sm focus:outline-none focus:ring-1 focus:ring-blue-400 bg-white"
                              />
                            </div>
                          </div>
                        </>
                      ) : (
                        /* New batch mode */
                        <>
                          <div>
                            <label className="block text-xs font-medium text-gray-500 mb-1">Batch Number</label>
                            <input
                              data-batch-input={row.id}
                              type="text"
                              value={row.batch_number}
                              onChange={(e) => updateRow(row.id, 'batch_number', e.target.value)}
                              onKeyDown={(e) => handleBatchNumberKeyDown(e, row)}
                              className="w-full sm:w-64 border border-gray-300 rounded px-2.5 py-1.5 text-sm focus:outline-none focus:ring-1 focus:ring-yellow-500"
                            />
                          </div>
                          <div className="grid grid-cols-2 gap-3 p-3 bg-blue-50 rounded border border-blue-100">
                            <div>
                              <label className="block text-xs font-medium text-blue-700 mb-1">Manufacture Date</label>
                              <DateInput
                                data-mfd={row.id}
                                value={row.manufacture_date}
                                onChange={(e) => updateRow(row.id, 'manufacture_date', e.target.value)}
                                onKeyDown={(e) => handleMfdKeyDown(e, row)}
                                className="w-full border border-blue-200 rounded px-2.5 py-1.5 text-sm focus:outline-none focus:ring-1 focus:ring-blue-400 bg-white"
                              />
                            </div>
                            <div>
                              <label className="block text-xs font-medium text-blue-700 mb-1">Expiry Date</label>
                              <DateInput
                                data-expiry={row.id}
                                value={row.expiry_date}
                                onChange={(e) => updateRow(row.id, 'expiry_date', e.target.value)}
                                onKeyDown={(e) => handleExpiryKeyDown(e, row)}
                                className="w-full border border-blue-200 rounded px-2.5 py-1.5 text-sm focus:outline-none focus:ring-1 focus:ring-blue-400 bg-white"
                              />
                            </div>
                          </div>
                        </>
                      )}
                    </div>
                  </div>
                )}

                {/* Error */}
                {errors[row.id] && (
                  <p className="text-red-600 text-xs mt-2">{errors[row.id]}</p>
                )}
              </div>
            ))}
          </div>

          {/* Add item button at bottom too for convenience */}
          <div className="px-5 py-3 border-t border-gray-200 bg-gray-50">
            <button
              type="button"
              onClick={addRow}
              className="text-sm font-medium text-gray-600 hover:text-gray-800 transition-colors"
            >
              + Add another item
            </button>
          </div>
        </div>

        {/* Summary + Actions */}
        <div className="bg-white rounded-lg shadow p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="text-sm text-gray-500">
            <span className="font-medium text-gray-700">{rows.length}</span> item{rows.length !== 1 ? 's' : ''} &middot;{' '}
            <span className="font-medium text-gray-700">
              {rows.reduce((sum, r) => sum + (Number(r.quantity) || 0), 0)}
            </span> total qty
            {rows.some((r) => isNewRow(r)) && (
              <span className="ml-2 text-green-600 text-xs">
                ({rows.filter((r) => isNewRow(r)).length} new)
              </span>
            )}
          </div>
          <div className="flex gap-3">
            <button
              type="button"
              onClick={() => navigate(backTo)}
              tabIndex={-1}
              className="px-4 py-2 text-gray-600 bg-gray-100 rounded hover:bg-gray-200 text-sm transition-colors"
            >
              Cancel
            </button>
            <button
              ref={saveBtnRef}
              type="submit"
              disabled={saving || rows.length === 0}
              className="px-5 py-2 bg-yellow-500 text-gray-900 rounded hover:bg-yellow-600 font-semibold text-sm disabled:opacity-50 transition-colors focus:outline-none focus:ring-2 focus:ring-yellow-600"
            >
              {saving ? 'Saving...' : 'Save All'} <span className="text-xs opacity-60 ml-1">(Shift+Enter)</span>
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
