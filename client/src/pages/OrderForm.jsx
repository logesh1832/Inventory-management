import { useState, useEffect, useRef, useCallback } from 'react';
import { useNavigate, useParams, useLocation } from 'react-router-dom';
import api, { getFileUrl } from '../services/api';
import SearchableSelect from '../components/SearchableSelect';
import DateInput from '../components/DateInput';
import { fmtDate } from '../utils/date';

const emptyAllocation = () => ({
  id: Date.now() + Math.random(),
  batch_id: '',
  quantity: '',
});

const emptyItem = () => ({
  id: Date.now() + Math.random(),
  product_id: '',
  quantity: '',
  qty_unit: 'boxes', // 'boxes' | 'pieces'
  batches: [],
  allocations: [],
  useManualBatch: false,
});

// Focus helpers
const focusProduct = (itemId) => {
  setTimeout(() => {
    const el = document.querySelector(`[data-item-product="${itemId}"] button`);
    if (el) el.focus();
  }, 50);
};

const focusAllocBatch = (allocId) => {
  setTimeout(() => {
    const el = document.querySelector(`[data-alloc-batch="${allocId}"] button`);
    if (el) el.focus();
  }, 50);
};

const focusItemUnit = (itemId) => {
  setTimeout(() => {
    const btn = document.querySelector(`[data-item-unit="${itemId}"] button`);
    if (btn) btn.focus();
  }, 50);
};

const focusAllocQty = (allocId) => {
  setTimeout(() => {
    const el = document.querySelector(`[data-alloc-qty="${allocId}"]`);
    if (el) el.focus();
  }, 50);
};

export default function OrderForm() {
  const navigate = useNavigate();
  const location = useLocation();
  const { id } = useParams();
  const isEdit = Boolean(id);

  const [customers, setCustomers] = useState([]);
  const [products, setProducts] = useState([]);
  const [customerId, setCustomerId] = useState('');
  const [materialOutDate, setMaterialOutDate] = useState(new Date().toISOString().split('T')[0]);
  const [orderDate, setOrderDate] = useState('');
  const [referenceNumber, setReferenceNumber] = useState('');
  const [partyName, setPartyName] = useState('');
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [items, setItems] = useState([emptyItem()]);
  const [errors, setErrors] = useState({});
  const [submitting, setSubmitting] = useState(false);
  const [toast, setToast] = useState(null);
  const [loadingOrder, setLoadingOrder] = useState(isEdit);

  const [oldDeductions, setOldDeductions] = useState([]);

  const formRef = useRef(null);
  const holdModeRef = useRef(false);
  const submittingRef = useRef(false);
  const qtyRefs = useRef({});
  const moDateRef = useRef(null);
  const orderDateRef = useRef(null);
  const refNumRef = useRef(null);
  const partyNameRef = useRef(null);

  const showToast = (message, type = 'success') => {
    setToast({ message, type });
    setTimeout(() => setToast(null), 4000);
  };

  useEffect(() => {
    Promise.all([
      api.get('/customers'),
      api.get('/products'),
    ]).then(([custRes, prodRes]) => {
      setCustomers(custRes.data);
      setProducts(prodRes.data);
      if (isEdit) loadOrder(prodRes.data);
    }).catch(() => {});
  }, []);

  const loadOrder = async (productsList) => {
    try {
      const res = await api.get(`/orders/${id}`);
      const order = res.data;

      setCustomerId(order.customer_id);
      const formatYmd = (val) => {
        const d = new Date(val);
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      };
      if (order.material_out_date) {
        setMaterialOutDate(formatYmd(order.material_out_date));
      } else if (order.order_date) {
        setMaterialOutDate(formatYmd(order.order_date));
      }
      if (order.order_date) {
        setOrderDate(formatYmd(order.order_date));
      } else {
        setOrderDate('');
      }
      setInvoiceNumber(order.invoice_number);
      setReferenceNumber(order.reference_number || '');
      setPartyName(order.party_name || '');

      const allOldDeductions = [];
      for (const item of order.items) {
        if (item.deductions) {
          for (const d of item.deductions) {
            allOldDeductions.push({ ...d, product_id: item.product_id });
          }
        }
      }
      setOldDeductions(allOldDeductions);

      const formItems = [];
      for (const item of order.items) {
        const prod = productsList.find((p) => p.id === item.product_id);
        let displayQty = String(item.quantity);
        let qtyUnit = 'boxes';
        if (prod && prod.sub_unit && prod.qty_per_box) {
          if (item.quantity % prod.qty_per_box === 0) {
            displayQty = String(item.quantity / prod.qty_per_box);
            qtyUnit = 'boxes';
          } else {
            qtyUnit = 'pieces';
          }
        }
        const formItem = {
          id: Date.now() + Math.random(),
          product_id: item.product_id,
          quantity: displayQty,
          qty_unit: qtyUnit,
          batches: [],
          allocations: [],
          useManualBatch: false,
        };

        try {
          const { data: batchData } = await api.get(`/batches/product/${item.product_id}`);
          const available = batchData.filter((b) => b.quantity_remaining > 0 || allOldDeductions.some((d) => d.batch_id === b.id));
          const adjusted = available.map((b) => {
            const oldQty = allOldDeductions
              .filter((d) => d.batch_id === b.id)
              .reduce((sum, d) => sum + d.quantity, 0);
            return { ...b, quantity_remaining: b.quantity_remaining + oldQty };
          });

          formItem.batches = adjusted;

          const hasNamedBatches = adjusted.some((b) => b.batch_number);
          if (adjusted.length > 0 && hasNamedBatches && item.deductions && item.deductions.length > 0) {
            formItem.useManualBatch = true;
            formItem.allocations = item.deductions
              .filter((d) => d.batch_id)
              .map((d) => ({
                id: Date.now() + Math.random(),
                batch_id: d.batch_id,
                // d.quantity is stored in PCS; convert back to display unit
                quantity: (prod && prod.sub_unit && prod.qty_per_box && qtyUnit === 'boxes')
                  ? String(d.quantity / prod.qty_per_box)
                  : String(d.quantity),
              }));
            if (formItem.allocations.length === 0) {
              formItem.allocations = [emptyAllocation()];
            }
          } else if (adjusted.length > 0 && hasNamedBatches) {
            formItem.useManualBatch = true;
            formItem.allocations = [emptyAllocation()];
          }
        } catch {}

        formItems.push(formItem);
      }

      setItems(formItems.length > 0 ? formItems : [emptyItem()]);
    } catch (err) {
      showToast('Failed to load order', 'error');
    } finally {
      setLoadingOrder(false);
    }
  };

  const handleProductChange = async (itemId, productId) => {
    setItems((prev) =>
      prev.map((item) => {
        if (item.id !== itemId) return item;
        const prod = products.find((p) => p.id === productId);
        const qtyUnit = 'boxes';
        return { ...item, product_id: productId, qty_unit: qtyUnit, batches: [], allocations: [], useManualBatch: false };
      })
    );

    if (!productId) return;

    try {
      const { data } = await api.get(`/batches/product/${productId}`);
      let available = data.filter((b) => b.quantity_remaining > 0);

      if (isEdit) {
        available = data.filter((b) => b.quantity_remaining > 0 || oldDeductions.some((d) => d.batch_id === b.id));
        available = available.map((b) => {
          const oldQty = oldDeductions
            .filter((d) => d.batch_id === b.id)
            .reduce((sum, d) => sum + d.quantity, 0);
          return { ...b, quantity_remaining: b.quantity_remaining + oldQty };
        });
      }

      const hasAnyBatches = available.length > 0;
      // Only show manual batch selection if at least one batch has a batch_number
      const hasNamedBatches = available.some((b) => b.batch_number);
      setItems((prev) =>
        prev.map((item) => {
          if (item.id !== itemId) return item;
          const autoAlloc = hasAnyBatches && available.length === 1
            ? [{ ...emptyAllocation(), batch_id: available[0].id }]
            : hasAnyBatches ? [emptyAllocation()] : [];
          return {
            ...item,
            batches: available,
            useManualBatch: hasAnyBatches && hasNamedBatches,
            allocations: autoAlloc,
          };
        })
      );
    } catch {}
  };

  const updateItem = (itemId, field, value) => {
    setItems((prev) =>
      prev.map((item) => (item.id === itemId ? { ...item, [field]: value } : item))
    );
    if (errors[itemId]) {
      setErrors((prev) => ({ ...prev, [itemId]: undefined }));
    }
  };

  const addItem = useCallback(() => {
    const newItem = emptyItem();
    setItems((prev) => [...prev, newItem]);
    focusProduct(newItem.id);
  }, []);

  const removeItem = (itemId) => {
    if (items.length === 1) return;
    setItems((prev) => prev.filter((item) => item.id !== itemId));
  };

  const addAllocation = (itemId) => {
    const newAlloc = emptyAllocation();
    setItems((prev) =>
      prev.map((item) => {
        if (item.id !== itemId) return item;
        return { ...item, allocations: [...item.allocations, newAlloc] };
      })
    );
    focusAllocBatch(newAlloc.id);
  };

  const updateAllocation = (itemId, allocId, field, value) => {
    setItems((prev) =>
      prev.map((item) => {
        if (item.id !== itemId) return item;
        return {
          ...item,
          allocations: item.allocations.map((a) =>
            a.id === allocId ? { ...a, [field]: value } : a
          ),
        };
      })
    );
    if (errors[itemId]) {
      setErrors((prev) => ({ ...prev, [itemId]: undefined }));
    }
  };

  const removeAllocation = (itemId, allocId) => {
    setItems((prev) =>
      prev.map((item) => {
        if (item.id !== itemId) return item;
        return { ...item, allocations: item.allocations.filter((a) => a.id !== allocId) };
      })
    );
  };

  // Returns total allocated to a batch in PCS (storage unit), for adjusted_remaining computation
  const getAllocatedForBatch = (batchId, excludeAllocId) => {
    let total = 0;
    for (const item of items) {
      const prod = products.find((p) => p.id === item.product_id);
      const factor = (prod && prod.sub_unit && prod.qty_per_box && item.qty_unit === 'boxes')
        ? prod.qty_per_box : 1;
      for (const alloc of item.allocations) {
        if (alloc.id !== excludeAllocId && alloc.batch_id === batchId && alloc.quantity) {
          total += Number(alloc.quantity) * factor;
        }
      }
    }
    return total;
  };

  const getAdjustedBatches = (item, excludeAllocId) => {
    return item.batches.map((b) => ({
      ...b,
      adjusted_remaining: b.quantity_remaining - getAllocatedForBatch(b.id, excludeAllocId),
    }));
  };

  const getProductStock = (productId) => {
    const item = items.find((i) => i.product_id === productId);
    if (!item) return 0;
    return item.batches.reduce((sum, b) => sum + b.quantity_remaining, 0);
  };

  const getAllocatedTotal = (item) => {
    return item.allocations.reduce((sum, a) => sum + (Number(a.quantity) || 0), 0);
  };

  // --- Keyboard handlers ---

  // Keyboard: Shift+Enter = save, Ctrl+I = add item, Esc = cancel
  useEffect(() => {
    const handleKey = (e) => {
      if (e.shiftKey && e.key === 'Enter') {
        e.preventDefault();
        formRef.current?.requestSubmit();
      }
      if (e.ctrlKey && e.key === 'i') {
        e.preventDefault();
        addItem();
      }
      if (e.key === 'Escape') {
        navigate(isEdit ? `/orders/${id}` : '/orders', isEdit ? { state: location.state } : undefined);
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [navigate, isEdit, id, location.state]);

  // Material Out Date → Enter → Order Date (optional)
  const handleMoDateKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      orderDateRef.current?.focus();
    }
  };

  // Order Date → Enter → Reference Number
  const handleOrderDateKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      refNumRef.current?.focus();
    }
  };

  const advanceFromItemQty = (item) => {
    if (item.useManualBatch && item.allocations.length > 0) {
      if (item.allocations.length === 1 && item.allocations[0].batch_id) {
        focusAllocQty(item.allocations[0].id);
      } else {
        focusAllocBatch(item.allocations[0].id);
      }
    } else {
      goToNextItemOrAdd(item.id);
    }
  };

  // Qty → Enter: unit select (if dual-unit) -> batch allocs or next item
  const handleQtyKeyDown = (e, item) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (e.shiftKey) { e.stopPropagation(); formRef.current?.requestSubmit(); return; }
      const prod = products.find((p) => p.id === item.product_id);
      if (prod && prod.sub_unit && prod.qty_per_box) {
        focusItemUnit(item.id);
      } else {
        advanceFromItemQty(item);
      }
    }
  };

  // Alloc qty → Enter: if total allocated < item qty, add new batch row; else next product
  const handleAllocQtyKeyDown = (e, item, allocIdx) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (e.shiftKey) { e.stopPropagation(); formRef.current?.requestSubmit(); return; }

      // If there are more existing alloc rows after this one, go to next
      if (allocIdx < item.allocations.length - 1) {
        focusAllocBatch(item.allocations[allocIdx + 1].id);
        return;
      }

      // Check if total allocated meets item quantity
      const totalAllocated = item.allocations.reduce((sum, a) => sum + (Number(a.quantity) || 0), 0);
      const itemQty = Number(item.quantity) || 0;

      if (itemQty > 0 && totalAllocated < itemQty) {
        // Not enough allocated — add another batch allocation row
        addAllocation(item.id);
      } else {
        // Fully allocated — move to next product item
        goToNextItemOrAdd(item.id);
      }
    }
  };

  const goToNextItemOrAdd = useCallback((itemId) => {
    setItems((prev) => {
      const idx = prev.findIndex((i) => i.id === itemId);
      if (idx === prev.length - 1) {
        const newItem = emptyItem();
        setTimeout(() => focusProduct(newItem.id), 50);
        return [...prev, newItem];
      } else {
        focusProduct(prev[idx + 1].id);
        return prev;
      }
    });
  }, []);

  const validate = () => {
    const newErrors = {};
    if (!customerId) newErrors.customer = 'Customer is required';
    if (!materialOutDate) newErrors.materialOutDate = 'Material out date is required';

    items.forEach((item) => {
      const rowErrors = [];
      if (!item.product_id) rowErrors.push('Select a product');
      if (!item.quantity || Number(item.quantity) <= 0) rowErrors.push('Enter quantity');

      if (item.useManualBatch && item.allocations.length > 0) {
        const prod = products.find((p) => p.id === item.product_id);
        const rawQty = Number(item.quantity) || 0;
        // totalQtyPCS: item quantity in PCS (storage unit) for comparison with batch adjusted_remaining
        const totalQtyPCS = (prod && prod.sub_unit && prod.qty_per_box && item.qty_unit === 'boxes')
          ? rawQty * prod.qty_per_box
          : rawQty;

        item.allocations.forEach((alloc, i) => {
          if (!alloc.batch_id) rowErrors.push(`Batch allocation ${i + 1}: select a batch`);
          if (!alloc.quantity || Number(alloc.quantity) <= 0) rowErrors.push(`Batch allocation ${i + 1}: enter quantity`);
          if (alloc.batch_id && alloc.quantity) {
            const adjusted = getAdjustedBatches(item, alloc.id);
            const batch = adjusted.find((b) => b.id === alloc.batch_id);
            if (batch) {
              // Convert alloc qty to PCS for comparison with adjusted_remaining (PCS)
              const allocQtyPCS = (prod && prod.sub_unit && prod.qty_per_box && item.qty_unit === 'boxes')
                ? Number(alloc.quantity) * prod.qty_per_box
                : Number(alloc.quantity);
              if (allocQtyPCS > batch.adjusted_remaining) {
                const batchLabel = batch.batch_number || `Batch (rcvd ${batch.received_date ? batch.received_date.slice(0, 10) : ''})`;
                const availInUnit = (prod && prod.sub_unit && prod.qty_per_box && item.qty_unit === 'boxes')
                  ? `${Math.floor(batch.adjusted_remaining / prod.qty_per_box)} ${prod.unit}`
                  : `${batch.adjusted_remaining}${prod?.sub_unit ? ' ' + prod.sub_unit : ''}`;
                rowErrors.push(`${batchLabel}: only ${availInUnit} available`);
              }
            }
          }
        });

        // Compare alloc total (in PCS) vs item qty (in PCS)
        const allocTotalPCS = item.allocations.reduce((sum, a) => {
          const qty = Number(a.quantity) || 0;
          return sum + ((prod && prod.sub_unit && prod.qty_per_box && item.qty_unit === 'boxes')
            ? qty * prod.qty_per_box : qty);
        }, 0);
        if (allocTotalPCS !== totalQtyPCS && item.allocations.every((a) => a.batch_id && a.quantity)) {
          rowErrors.push(`Batch allocations (${allocTotalPCS}) must equal total quantity (${totalQtyPCS})`);
        }
      }

      if (rowErrors.length > 0) newErrors[item.id] = rowErrors.join(', ');
    });

    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submittingRef.current) return;
    if (!validate()) return;

    submittingRef.current = true;
    setSubmitting(true);
    try {
      const payload = [];
      for (const item of items) {
        // Calculate actual qty in pieces
        const prod = products.find((p) => p.id === item.product_id);
        const getActualQty = (qty) => {
          const n = Number(qty);
          if (prod && prod.sub_unit && prod.qty_per_box && (item.qty_unit === 'boxes')) {
            return n * prod.qty_per_box;
          }
          return n;
        };

        if (item.useManualBatch && item.allocations.length > 0) {
          for (const alloc of item.allocations) {
            const allocQty = (prod && prod.sub_unit && prod.qty_per_box && item.qty_unit === 'boxes')
              ? Number(alloc.quantity) * prod.qty_per_box
              : Number(alloc.quantity);
            payload.push({
              product_id: item.product_id,
              quantity: allocQty,
              batch_id: alloc.batch_id,
            });
          }
        } else {
          payload.push({
            product_id: item.product_id,
            quantity: getActualQty(item.quantity),
            batch_id: null,
          });
        }
      }

      const isHold = !isEdit && holdModeRef.current;
      const body = {
        customer_id: customerId,
        material_out_date: materialOutDate,
        order_date: orderDate || null,
        reference_number: referenceNumber || undefined,
        party_name: partyName || undefined,
        items: payload,
        ...(isHold ? { is_hold: true } : {}),
      };

      if (isEdit) {
        await api.put(`/orders/${id}`, body);
        showToast('Order updated successfully');
        setTimeout(() => navigate(`/orders/${id}`, { state: location.state }), 600);
      } else {
        await api.post('/orders', body);
        showToast(isHold ? 'Hold order created. Stock reserved for 72 hours.' : 'Order created successfully');
        setTimeout(() => navigate('/orders'), 600);
      }
    } catch (err) {
      showToast((err.response?.data?.error?.message || err.response?.data?.error) || `Failed to ${isEdit ? 'update' : 'create'} order`, 'error');
    } finally {
      setSubmitting(false);
      submittingRef.current = false;
      holdModeRef.current = false;
    }
  };

  if (loadingOrder) {
    return <p className="text-gray-500">Loading order...</p>;
  }

  return (
    <div>
      {toast && (
        <div className={`fixed top-4 right-4 z-50 px-4 py-3 rounded shadow-lg text-white ${toast.type === 'error' ? 'bg-red-500' : 'bg-green-500'}`}>
          {toast.message}
        </div>
      )}

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-6">
        <h2 className="text-2xl font-bold text-gray-800">
          {isEdit ? `Edit${invoiceNumber ? ` — ${invoiceNumber}` : ''}` : 'Create New Material Out'}
        </h2>
        <button onClick={() => navigate(isEdit ? `/orders/${id}` : '/orders', isEdit ? { state: location.state } : undefined)} tabIndex={-1} className="text-sm text-gray-500 hover:text-gray-700">
          &larr; {isEdit ? 'Back to Detail' : 'Back to Material Out'}
        </button>
      </div>

      {/* Keyboard shortcut hints */}
      <div className="flex flex-wrap gap-3 mb-4 text-xs text-gray-400">
        <span className="bg-gray-100 px-2 py-1 rounded"><kbd className="font-mono font-semibold text-gray-500">Enter</kbd> next field / add item</span>
        <span className="bg-gray-100 px-2 py-1 rounded"><kbd className="font-mono font-semibold text-gray-500">Enter &times;2</kbd> open dropdown</span>
        <span className="bg-gray-100 px-2 py-1 rounded"><kbd className="font-mono font-semibold text-gray-500">Ctrl+I</kbd> add item</span>
        <span className="bg-gray-100 px-2 py-1 rounded"><kbd className="font-mono font-semibold text-gray-500">Shift+Enter</kbd> save</span>
        <span className="bg-gray-100 px-2 py-1 rounded"><kbd className="font-mono font-semibold text-gray-500">Esc</kbd> cancel</span>
      </div>

      <form ref={formRef} onSubmit={handleSubmit}>
        {/* Top Section: Customer + Date */}
        <div className="bg-white rounded-lg shadow p-5 mb-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Customer <span className="text-red-500">*</span>
              </label>
              <SearchableSelect
                options={customers.map((c) => ({ value: c.id, label: c.customer_name }))}
                value={customerId}
                onChange={(val) => { setCustomerId(val); setErrors((p) => ({ ...p, customer: undefined })); }}
                placeholder="Select customer..."
                error={!!errors.customer}
                autoFocus={!isEdit}
                onEnterAfterSelect={() => moDateRef.current?.focus()}
              />
              {errors.customer && <p className="text-red-500 text-xs mt-1">{errors.customer}</p>}
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Material Out Date <span className="text-red-500">*</span>
              </label>
              <DateInput
                ref={moDateRef}
                value={materialOutDate}
                onChange={(e) => { setMaterialOutDate(e.target.value); setErrors((p) => ({ ...p, materialOutDate: undefined })); }}
                onKeyDown={handleMoDateKeyDown}
                className={`w-full border rounded px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-yellow-500 ${errors.materialOutDate ? 'border-red-500' : 'border-gray-300'}`}
              />
              {errors.materialOutDate && <p className="text-red-500 text-xs mt-1">{errors.materialOutDate}</p>}
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mt-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Order Date <span className="text-xs font-normal text-gray-400">(optional)</span>
              </label>
              <DateInput
                ref={orderDateRef}
                value={orderDate}
                onChange={(e) => setOrderDate(e.target.value)}
                onKeyDown={handleOrderDateKeyDown}
                className="w-full border border-gray-300 rounded px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-yellow-500"
              />
            </div>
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
                onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); if (items.length > 0) focusProduct(items[0].id); } }}
                placeholder="Enter customer/party name"
                className="w-full border border-gray-300 rounded px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-yellow-500" />
            </div>
          </div>
        </div>

        {/* Items */}
        <div className="bg-white rounded-lg shadow overflow-hidden mb-4">
          <div className="px-5 py-3 border-b border-gray-200">
            <h3 className="text-sm font-semibold text-gray-700">Order Items</h3>
          </div>

          <div className="divide-y divide-gray-100">
            {items.map((item, idx) => {
              return (
                <div key={item.id} className={`px-5 py-4 ${errors[item.id] ? 'bg-red-50' : ''}`}>
                  <div className="flex items-center justify-between mb-3">
                    <div className="flex items-center gap-2">
                      {item.product_id && (() => {
                        const prod = products.find(p => p.id === item.product_id);
                        return prod?.image_url ? (
                          <img src={getFileUrl(prod.image_url)} alt="" className="h-14 w-14 rounded object-cover" />
                        ) : null;
                      })()}
                      <span className="text-xs font-semibold text-gray-400">ITEM {idx + 1}</span>
                    </div>
                    {items.length > 1 && (
                      <button
                        type="button"
                        onClick={() => removeItem(item.id)}
                        tabIndex={-1}
                        className="text-red-400 hover:text-red-600 transition-colors text-xs flex items-center gap-1"
                      >
                        <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                          <path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                        </svg>
                        Remove
                      </button>
                    )}
                  </div>

                  {/* Product + Quantity */}
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 mb-3">
                    <div className="sm:col-span-8" data-item-product={item.id}>
                      <label className="block text-xs font-medium text-gray-500 mb-1">Product <span className="text-red-500">*</span></label>
                      <SearchableSelect
                        options={products.map((p) => ({ value: p.id, label: p.product_name }))}
                        value={item.product_id}
                        onChange={(val) => handleProductChange(item.id, val)}
                        placeholder="Select product..."
                        autoFocusNext={{ current: qtyRefs.current[item.id] }}
                      />
                      {item.product_id && (() => {
                        const prod = products.find((p) => p.id === item.product_id);
                        const stockPCS = getProductStock(item.product_id);
                        let displayStock;
                        if (prod && prod.sub_unit && prod.qty_per_box) {
                          displayStock = item.qty_unit === 'boxes'
                            ? `${Math.floor(stockPCS / prod.qty_per_box)} ${prod.unit}`
                            : `${stockPCS} ${prod.sub_unit}`;
                        } else {
                          displayStock = `${stockPCS}${prod?.unit ? ' ' + prod.unit : ''}`;
                        }
                        return (
                          <p className="text-xs text-gray-400 mt-1">
                            Total available: <span className="font-medium text-gray-600">{displayStock}</span>
                          </p>
                        );
                      })()}
                    </div>
                    <div className="sm:col-span-4">
                      <label className="block text-xs font-medium text-gray-500 mb-1">Quantity <span className="text-red-500">*</span></label>
                      <div className="flex gap-1">
                        <input
                          ref={(el) => (qtyRefs.current[item.id] = el)}
                          type="number"
                          min="1"
                          value={item.quantity}
                          onChange={(e) => updateItem(item.id, 'quantity', e.target.value)}
                          onKeyDown={(e) => handleQtyKeyDown(e, item)}
                          placeholder="0"
                          className="flex-1 border border-gray-300 rounded px-2.5 py-1.5 text-sm focus:outline-none focus:ring-1 focus:ring-yellow-500"
                        />
                        {(() => {
                          const prod = products.find((p) => p.id === item.product_id);
                          if (prod && prod.sub_unit && prod.qty_per_box) {
                            return (
                              <div data-item-unit={item.id} className="w-24 flex-shrink-0">
                                <SearchableSelect
                                  searchable={false}
                                  options={[
                                    { value: 'boxes', label: prod.unit },
                                    { value: 'pieces', label: prod.sub_unit },
                                  ]}
                                  value={item.qty_unit}
                                  onChange={(val) => updateItem(item.id, 'qty_unit', val)}
                                  buttonClassName="!px-2 !py-1.5 !text-sm"
                                  onEnterAfterSelect={() => advanceFromItemQty(item)}
                                />
                              </div>
                            );
                          }
                          return null;
                        })()}
                      </div>
                      {(() => {
                        const prod = products.find((p) => p.id === item.product_id);
                        if (prod && prod.sub_unit && prod.qty_per_box && item.quantity) {
                          const qty = Number(item.quantity);
                          const ppb = prod.qty_per_box;
                          if (item.qty_unit === 'boxes') {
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

                  {/* Batch Allocations (Manual Mode) */}
                  {item.useManualBatch && item.allocations.length > 0 && (
                    <div className="bg-gray-50 rounded-lg p-3 mb-2">
                      <div className="flex items-center justify-between mb-2">
                        <span className="text-xs font-semibold text-gray-500">Batch Allocations</span>
                        <div className="flex items-center gap-3">
                          {item.quantity && (() => {
                            const rawQty = Number(item.quantity) || 0;
                            const allocTotal = getAllocatedTotal(item);
                            return (
                              <span className={`text-xs font-medium ${
                                allocTotal === rawQty ? 'text-green-600' : allocTotal > rawQty ? 'text-red-600' : 'text-yellow-600'
                              }`}>
                                {allocTotal} / {rawQty} allocated
                              </span>
                            );
                          })()}
                          <button
                            type="button"
                            onClick={() => addAllocation(item.id)}
                            tabIndex={-1}
                            className="text-xs text-blue-600 hover:text-blue-700 font-medium"
                          >
                            + Add Batch
                          </button>
                        </div>
                      </div>

                      <div className="space-y-2">
                        {item.allocations.map((alloc, allocIdx) => {
                          const adjusted = getAdjustedBatches(item, alloc.id);
                          const available = adjusted.filter((b) => b.adjusted_remaining > 0 || b.id === alloc.batch_id);
                          const selectedBatch = adjusted.find((b) => b.id === alloc.batch_id);
                          const allocProd = products.find((p) => p.id === item.product_id);
                          const batchAvailDisplay = (b) => {
                            if (allocProd && allocProd.sub_unit && allocProd.qty_per_box) {
                              if (item.qty_unit === 'boxes') {
                                const boxes = Math.floor(b.adjusted_remaining / allocProd.qty_per_box);
                                const pcs = b.adjusted_remaining % allocProd.qty_per_box;
                                if (boxes === 0) return `${pcs} ${allocProd.sub_unit}`;
                                return pcs > 0
                                  ? `${boxes} ${allocProd.unit} + ${pcs} ${allocProd.sub_unit}`
                                  : `${boxes} ${allocProd.unit}`;
                              }
                              return `${b.adjusted_remaining} ${allocProd.sub_unit}`;
                            }
                            return `${b.adjusted_remaining}`;
                          };
                          const maxAllocQty = selectedBatch
                            ? (allocProd && allocProd.sub_unit && allocProd.qty_per_box && item.qty_unit === 'boxes'
                                ? Math.floor(selectedBatch.adjusted_remaining / allocProd.qty_per_box)
                                : selectedBatch.adjusted_remaining)
                            : undefined;

                          return (
                            <div key={alloc.id} className="flex flex-col sm:flex-row sm:items-start gap-2">
                              <div className="flex-1" data-alloc-batch={alloc.id}>
                                <SearchableSelect
                                  options={available.map((b) => ({
                                    value: b.id,
                                    label: b.batch_number
                                      ? `${b.batch_number} — Available: ${batchAvailDisplay(b)}`
                                      : `No batch (Rcvd: ${b.received_date ? b.received_date.slice(0, 10) : '—'}) — Available: ${batchAvailDisplay(b)}`,
                                    sublabel: [
                                      b.manufacture_date ? `Mfg: ${fmtDate(b.manufacture_date)}` : '',
                                      b.expiry_date ? `Exp: ${fmtDate(b.expiry_date)}` : '',
                                    ].filter(Boolean).join(' | ') || undefined,
                                    disabled: b.adjusted_remaining <= 0,
                                  }))}
                                  value={alloc.batch_id}
                                  onChange={(val) => updateAllocation(item.id, alloc.id, 'batch_id', val)}
                                  placeholder="Select batch..."
                                  autoFocusNext={{ current: document.querySelector(`[data-alloc-qty="${alloc.id}"]`) }}
                                  onEnterAfterSelect={() => focusAllocQty(alloc.id)}
                                />
                              </div>
                              <div className="w-24">
                                <input
                                  data-alloc-qty={alloc.id}
                                  type="number"
                                  min="1"
                                  max={maxAllocQty}
                                  value={alloc.quantity}
                                  onChange={(e) => updateAllocation(item.id, alloc.id, 'quantity', e.target.value)}
                                  onKeyDown={(e) => handleAllocQtyKeyDown(e, item, allocIdx)}
                                  placeholder="Qty"
                                  className="w-full border border-gray-300 rounded px-2.5 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-yellow-500"
                                />
                              </div>
                              {item.allocations.length > 1 && (
                                <button
                                  type="button"
                                  onClick={() => removeAllocation(item.id, alloc.id)}
                                  tabIndex={-1}
                                  className="text-red-400 hover:text-red-600 mt-2"
                                >
                                  <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                    <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                                  </svg>
                                </button>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Error */}
                  {errors[item.id] && (
                    <p className="text-red-600 text-xs mt-2">{errors[item.id]}</p>
                  )}
                </div>
              );
            })}
          </div>

          {/* Add Item button at bottom */}
          <div className="px-5 py-3 border-t border-gray-200">
            <button
              type="button"
              onClick={addItem}
              tabIndex={-1}
              className="text-sm font-medium text-blue-600 hover:text-blue-800 transition-colors"
            >
              + Add Item
            </button>
          </div>
        </div>

        {/* Actions */}
        <div className="bg-white rounded-lg shadow p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="text-sm text-gray-500">
            <span className="font-medium text-gray-700">{items.length}</span> item{items.length > 1 ? 's' : ''} &middot;{' '}
            <span className="font-medium text-gray-700">
              {items.reduce((sum, i) => sum + (Number(i.quantity) || 0), 0)}
            </span> total qty
          </div>
          <div className="flex gap-3">
            <button
              type="button"
              onClick={() => navigate(isEdit ? `/orders/${id}` : '/orders', isEdit ? { state: location.state } : undefined)}
              tabIndex={-1}
              className="px-4 py-2 text-gray-600 bg-gray-100 rounded hover:bg-gray-200 text-sm transition-colors"
            >
              Cancel
            </button>
            {!isEdit && (
              <button
                type="button"
                disabled={submitting}
                onClick={() => { holdModeRef.current = true; formRef.current?.requestSubmit(); }}
                className="bg-gray-600 text-white px-4 py-2 rounded hover:bg-gray-700 disabled:opacity-50 transition-colors text-sm font-medium"
              >
                {submitting && holdModeRef.current ? 'Holding...' : 'Hold'}
              </button>
            )}
            <button
              type="submit"
              disabled={submitting}
              className="px-5 py-2 bg-yellow-500 text-gray-900 rounded hover:bg-yellow-600 font-semibold text-sm disabled:opacity-50 transition-colors"
            >
              {submitting ? (isEdit ? 'Updating...' : 'Creating...') : (isEdit ? 'Update' : 'Create')} <span className="text-xs opacity-60 ml-1">(Shift+Enter)</span>
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
