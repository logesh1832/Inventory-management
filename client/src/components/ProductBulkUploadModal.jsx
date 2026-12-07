import { useState, useEffect, useRef } from 'react';
import * as XLSX from 'xlsx';
import api from '../services/api';

const UNIT_ALIASES = {
  pcs: 'PCS',
  pc: 'PCS',
  piece: 'PCS',
  pieces: 'PCS',
  box: 'Box',
  boxes: 'Box',
  can: 'Can',
  cans: 'Can',
  roll: 'Roll',
  rolls: 'Roll',
  tube: 'Tube',
  tubes: 'Tube',
};

const normalizeKey = (k) => String(k || '').toLowerCase().replace(/[^a-z0-9]/g, '');

const pickField = (rowObj, candidates) => {
  for (const [rawKey, val] of Object.entries(rowObj)) {
    if (candidates.includes(normalizeKey(rawKey))) {
      return val;
    }
  }
  return '';
};

const parseBatchTracking = (raw) => {
  if (typeof raw === 'boolean') return { valid: true, value: raw };
  const s = String(raw ?? '').trim().toLowerCase();
  if (s === '' || s === 'no' || s === 'n' || s === 'false' || s === '0') return { valid: true, value: false };
  if (s === 'yes' || s === 'y' || s === 'true' || s === '1') return { valid: true, value: true };
  return { valid: false, value: false };
};

export function downloadProductsDemoTemplate(units = [], categories = []) {
  const unitNames = units.map((u) => (typeof u === 'string' ? u : u.name)).filter(Boolean);
  const catNames = categories.filter(Boolean);

  const pickCat = (preferred, fallbackIdx = 0) => {
    const match = catNames.find((c) => c.toLowerCase().includes(preferred.toLowerCase()));
    return match || catNames[fallbackIdx] || preferred;
  };
  const pickUnit = (preferred) => {
    const match = unitNames.find((u) => u.toLowerCase() === preferred.toLowerCase());
    return match || preferred;
  };

  const sampleRows = [
    {
      'Product Name': 'Sample Silicone Sealant 280ml',
      Category: pickCat('GP Silicone Sealant', 0),
      Unit: pickUnit('Box'),
      'Sub Unit': pickUnit('PCS'),
      'Qty Per Box': 24,
      'Low Stock Threshold': 50,
      'Batch Tracking': 'Yes',
      'Product Code': '',
    },
    {
      'Product Name': 'Sample BOPP Packing Tape 48mm',
      Category: pickCat('BOPP Packing Tape', 1),
      Unit: pickUnit('Box'),
      'Sub Unit': pickUnit('Roll'),
      'Qty Per Box': 72,
      'Low Stock Threshold': 100,
      'Batch Tracking': 'No',
      'Product Code': '',
    },
    {
      'Product Name': 'Sample Loose Item',
      Category: pickCat('Promotional', 2),
      Unit: pickUnit('PCS'),
      'Sub Unit': '',
      'Qty Per Box': '',
      'Low Stock Threshold': 25,
      'Batch Tracking': 'No',
      'Product Code': '',
    },
  ];

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet(sampleRows);
  ws['!cols'] = [
    { wch: 32 }, // Product Name
    { wch: 28 }, // Category
    { wch: 12 }, // Unit
    { wch: 12 }, // Sub Unit
    { wch: 14 }, // Qty Per Box
    { wch: 20 }, // Low Stock Threshold
    { wch: 16 }, // Batch Tracking
    { wch: 20 }, // Product Code
  ];
  XLSX.utils.book_append_sheet(wb, ws, 'Products');

  const guideRows = [
    ['Column', 'Required?', 'Format / Example', 'Notes'],
    ['Product Name', 'Yes', 'GP Clear 280ml', 'Must be unique across all products'],
    ['Category', 'Yes', 'GP Silicone Sealant', 'Existing category (or new category will be added automatically)'],
    ['Unit', 'Yes', 'Box, PCS, Roll, Can, Tube', 'Primary stock unit (new unit names are added automatically)'],
    ['Sub Unit', 'Optional', 'PCS, Roll, Can, Tube', 'Smaller unit inside 1 primary Unit (leave blank if single-unit)'],
    ['Qty Per Box', 'If Sub Unit set', '24', 'Whole number > 0: how many Sub Units are in 1 primary Unit (e.g. 1 Box = 24 PCS)'],
    ['Low Stock Threshold', 'Optional', '50', 'Whole number >= 0 (defaults to 50 if left blank)'],
    ['Batch Tracking', 'Yes / No', 'Yes or No', 'Type Yes to enable batch/mfg/expiry tracking, or No to disable (defaults to No)'],
    ['Product Code', 'Optional', 'GP-CLEAR-280ML', 'Auto-generated from Product Name if left blank'],
    [],
    ['Available Units in System', unitNames.join(', ') || 'Box, Can, PCS, Roll, Tube'],
    ['Active Categories', catNames.join(', ') || 'Any valid category'],
  ];
  const guideWs = XLSX.utils.aoa_to_sheet(guideRows);
  guideWs['!cols'] = [{ wch: 24 }, { wch: 16 }, { wch: 28 }, { wch: 70 }];
  XLSX.utils.book_append_sheet(wb, guideWs, 'Reference Guide');

  XLSX.writeFile(wb, 'products-bulk-template.xlsx');
}

export default function ProductBulkUploadModal({ isOpen, onClose, onSuccess }) {
  const [units, setUnits] = useState([]);
  const [categories, setCategories] = useState([]);
  const [fileName, setFileName] = useState('');
  const [rows, setRows] = useState([]);
  const [parseError, setParseError] = useState('');
  const [serverErrors, setServerErrors] = useState([]);
  const [uploading, setUploading] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const fileInputRef = useRef(null);

  useEffect(() => {
    if (!isOpen) return;
    api.get('/units').then(({ data }) => setUnits(data)).catch(() => {});
    api.get('/products/categories').then(({ data }) => setCategories(data)).catch(() => {});
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const unitMap = new Map(units.map((u) => [u.name.toLowerCase(), u.name]));
  const catMap = new Map(categories.map((c) => [c.toLowerCase(), c]));

  const resolveUnit = (raw) => {
    const trimmed = String(raw ?? '').trim();
    if (!trimmed) return { name: '', isNew: false };
    const lower = trimmed.toLowerCase();
    if (unitMap.has(lower)) return { name: unitMap.get(lower), isNew: false };
    const alias = UNIT_ALIASES[lower];
    if (alias) {
      const existingAlias = unitMap.get(alias.toLowerCase());
      return { name: existingAlias || alias, isNew: !existingAlias };
    }
    return { name: trimmed, isNew: true };
  };

  const resolveCategory = (raw) => {
    const trimmed = String(raw ?? '').trim();
    if (!trimmed) return { name: '', isNew: false };
    const existing = catMap.get(trimmed.toLowerCase());
    return existing ? { name: existing, isNew: false } : { name: trimmed, isNew: true };
  };

  const validateAndAnnotate = (parsedList) => {
    const seenNames = new Set();
    const seenCodes = new Set();
    return parsedList.map((r) => {
      const errs = [];
      if (!r.product_name) errs.push('Product Name is required');
      if (!r.category) errs.push('Category is required');
      if (!r.unit) errs.push('Unit is required');

      if (r.product_name) {
        const lowerName = r.product_name.toLowerCase();
        if (seenNames.has(lowerName)) errs.push('Duplicate Product Name in sheet');
        else seenNames.add(lowerName);
      }

      if (r.product_code) {
        const lowerCode = r.product_code.toLowerCase();
        if (seenCodes.has(lowerCode)) errs.push('Duplicate Product Code in sheet');
        else seenCodes.add(lowerCode);
      }

      if (r.unit && r.sub_unit && r.unit.toLowerCase() === r.sub_unit.toLowerCase()) {
        errs.push('Sub Unit cannot be same as Unit');
      }

      const hasQty = r.qty_per_box !== '' && r.qty_per_box !== null && r.qty_per_box !== undefined;
      if (r.sub_unit) {
        const q = Number(r.qty_per_box);
        if (!hasQty || !Number.isInteger(q) || q <= 0) {
          errs.push(`Qty per ${r.unit || 'unit'} must be a whole number > 0`);
        }
      } else if (hasQty && Number(r.qty_per_box) > 0) {
        errs.push('Sub Unit required when Qty Per Box is set');
      }

      if (r.low_stock_threshold !== '' && r.low_stock_threshold !== null && r.low_stock_threshold !== undefined) {
        const t = Number(r.low_stock_threshold);
        if (!Number.isInteger(t) || t < 0) {
          errs.push('Threshold must be whole number >= 0');
        }
      }

      if (!r.batch_valid) {
        errs.push('Batch Tracking must be Yes or No');
      }

      return { ...r, errors: errs };
    });
  };

  const handleFile = async (file) => {
    if (!file) return;
    setParseError('');
    setServerErrors([]);
    setFileName(file.name);

    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: 'array' });
      const firstSheet = wb.SheetNames[0];
      if (!firstSheet) {
        setParseError('Excel file contains no sheets.');
        setRows([]);
        return;
      }

      const rawRows = XLSX.utils.sheet_to_json(wb.Sheets[firstSheet], { defval: '' });
      const nonEmptyRows = rawRows.filter((r) => Object.values(r).some((v) => String(v ?? '').trim() !== ''));

      if (nonEmptyRows.length === 0) {
        setParseError('No product rows found in the uploaded sheet.');
        setRows([]);
        return;
      }

      const mapped = nonEmptyRows.map((raw, idx) => {
        const productName = String(pickField(raw, ['productname', 'name', 'product'])).trim();
        const catInfo = resolveCategory(pickField(raw, ['category', 'categoryname']));
        const unitInfo = resolveUnit(pickField(raw, ['unit', 'primaryunit', 'baseunit']));
        const subUnitInfo = resolveUnit(pickField(raw, ['subunit', 'secondaryunit', 'smallerunit']));
        const rawQty = pickField(raw, ['qtyperbox', 'qtyperunit', 'qtyperboxunit', 'piecesperbox', 'pcsperbox', 'conversion', 'conversionqty']);
        const rawThresh = pickField(raw, ['lowstockthreshold', 'threshold', 'minstock', 'alertthreshold']);
        const rawBatch = pickField(raw, ['batchtracking', 'batch', 'batchtrack', 'enablebatchtracking']);
        const productCode = String(pickField(raw, ['productcode', 'code', 'sku'])).trim();

        const bt = parseBatchTracking(rawBatch);

        return {
          _id: `${idx}-${Date.now()}`,
          rowNumber: idx + 2,
          product_name: productName,
          category: catInfo.name,
          categoryIsNew: catInfo.isNew,
          unit: unitInfo.name,
          unitIsNew: unitInfo.isNew,
          sub_unit: subUnitInfo.name,
          subUnitIsNew: subUnitInfo.isNew,
          qty_per_box: String(rawQty).trim(),
          low_stock_threshold: String(rawThresh).trim(),
          batch_tracking: bt.value,
          batch_valid: bt.valid,
          product_code: productCode,
        };
      });

      setRows(validateAndAnnotate(mapped));
    } catch {
      setParseError('Could not read Excel file. Please upload a valid .xlsx, .xls, or .csv file.');
      setRows([]);
    }
  };

  const toggleRowBatch = (id) => {
    setRows((prev) =>
      validateAndAnnotate(
        prev.map((r) => (r._id === id ? { ...r, batch_tracking: !r.batch_tracking, batch_valid: true } : r))
      )
    );
  };

  const removeRow = (id) => {
    setRows((prev) => validateAndAnnotate(prev.filter((r) => r._id !== id)));
  };

  const resetFile = () => {
    setFileName('');
    setRows([]);
    setParseError('');
    setServerErrors([]);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const invalidCount = rows.filter((r) => r.errors.length > 0).length;

  const handleUpload = async () => {
    if (rows.length === 0 || invalidCount > 0) return;
    setUploading(true);
    setServerErrors([]);
    setParseError('');
    try {
      const payload = rows.map((r) => ({
        rowNumber: r.rowNumber,
        product_name: r.product_name,
        product_code: r.product_code,
        category: r.category,
        unit: r.unit,
        sub_unit: r.sub_unit,
        qty_per_box: r.sub_unit ? Number(r.qty_per_box) : null,
        low_stock_threshold: r.low_stock_threshold !== '' ? Number(r.low_stock_threshold) : 50,
        batch_tracking: r.batch_tracking,
      }));
      const { data } = await api.post('/products/bulk', { products: payload });
      onSuccess?.(data);
      resetFile();
      onClose();
    } catch (err) {
      const data = err.response?.data;
      if (Array.isArray(data?.rowErrors) && data.rowErrors.length > 0) {
        setServerErrors(data.rowErrors);
        setParseError(data.error || 'Validation failed.');
      } else {
        setParseError(data?.error?.message || data?.error || 'Bulk upload failed');
      }
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="fixed inset-0 bg-black/50" onClick={onClose} />
      <div className="bg-white rounded-lg shadow-xl w-full max-w-5xl max-h-[90vh] flex flex-col relative z-10 overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 border-b border-gray-200 flex items-center justify-between">
          <div>
            <h3 className="text-lg font-bold text-gray-800">Bulk Upload Products (Excel)</h3>
            <p className="text-xs text-gray-500 mt-0.5">
              Download the demo Excel template, fill in your products, and upload it to create them together.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-gray-400 hover:text-gray-600 p-1 rounded"
            aria-label="Close"
          >
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        {/* Body */}
        <div className="p-6 overflow-y-auto space-y-4 flex-1">
          {/* Demo download + instructions bar */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 bg-yellow-50 border border-yellow-200 rounded-lg">
            <div className="text-xs text-gray-700 space-y-1">
              <p className="font-semibold text-gray-900 text-sm">Excel Template Format</p>
              <p>
                Columns: <span className="font-medium">Product Name*</span>, <span className="font-medium">Category*</span>,{' '}
                <span className="font-medium">Unit*</span>, <span className="font-medium">Sub Unit</span>,{' '}
                <span className="font-medium">Qty Per Box</span>, <span className="font-medium">Low Stock Threshold</span>,{' '}
                <span className="font-medium">Batch Tracking (Yes / No)</span>, <span className="font-medium">Product Code</span>
              </p>
              <p className="text-gray-500">
                Unit conversions (e.g. Unit: <span className="font-medium">Box</span>, Sub Unit: <span className="font-medium">PCS</span>, Qty Per Box: <span className="font-medium">24</span>) and new units/categories are handled automatically.
              </p>
            </div>
            <button
              type="button"
              onClick={() => downloadProductsDemoTemplate(units, categories)}
              className="flex items-center gap-2 px-4 py-2 bg-white border border-yellow-400 text-gray-800 hover:bg-yellow-100 rounded font-medium text-sm flex-shrink-0 shadow-sm transition-colors"
            >
              <svg className="w-4 h-4 text-green-600" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
              </svg>
              Download Demo File
            </button>
          </div>

          {/* Dropzone */}
          {rows.length === 0 ? (
            <div
              onDragOver={(e) => { e.preventDefault(); setDragActive(true); }}
              onDragLeave={() => setDragActive(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragActive(false);
                handleFile(e.dataTransfer.files?.[0]);
              }}
              onClick={() => fileInputRef.current?.click()}
              className={`border-2 border-dashed rounded-lg p-8 text-center cursor-pointer transition-colors ${
                dragActive ? 'border-yellow-500 bg-yellow-50' : 'border-gray-300 hover:border-yellow-500 hover:bg-gray-50'
              }`}
            >
              <svg className="w-10 h-10 text-gray-400 mx-auto mb-2" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M9 13h6m-3-3v6m5 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
              </svg>
              <p className="text-sm font-medium text-gray-700">Click to choose an Excel file or drag & drop here</p>
              <p className="text-xs text-gray-400 mt-1">Supports .xlsx, .xls, and .csv files</p>
              <input
                ref={fileInputRef}
                type="file"
                accept=".xlsx,.xls,.csv"
                onChange={(e) => handleFile(e.target.files?.[0])}
                className="hidden"
              />
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 bg-gray-50 px-4 py-2.5 rounded border border-gray-200">
                <div className="flex items-center gap-3 text-sm">
                  <span className="font-medium text-gray-800">{fileName}</span>
                  <span className="px-2 py-0.5 rounded-full text-xs font-semibold bg-blue-100 text-blue-700">
                    {rows.length} product{rows.length !== 1 ? 's' : ''}
                  </span>
                  {invalidCount > 0 ? (
                    <span className="px-2 py-0.5 rounded-full text-xs font-semibold bg-red-100 text-red-700">
                      {invalidCount} error{invalidCount !== 1 ? 's' : ''}
                    </span>
                  ) : (
                    <span className="px-2 py-0.5 rounded-full text-xs font-semibold bg-green-100 text-green-700">
                      Ready to upload
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={resetFile}
                  className="text-xs text-gray-500 hover:text-red-600 font-medium underline"
                >
                  Choose another file
                </button>
              </div>

              {/* Preview Table */}
              <div className="border border-gray-200 rounded-lg overflow-x-auto max-h-80">
                <table className="min-w-full divide-y divide-gray-200 text-xs">
                  <thead className="bg-gray-50 sticky top-0">
                    <tr>
                      <th className="px-3 py-2 text-left font-medium text-gray-500 uppercase">Row</th>
                      <th className="px-3 py-2 text-left font-medium text-gray-500 uppercase">Product Name</th>
                      <th className="px-3 py-2 text-left font-medium text-gray-500 uppercase">Category</th>
                      <th className="px-3 py-2 text-left font-medium text-gray-500 uppercase">Unit & Conversion</th>
                      <th className="px-3 py-2 text-left font-medium text-gray-500 uppercase">Threshold</th>
                      <th className="px-3 py-2 text-left font-medium text-gray-500 uppercase">Batch Tracking</th>
                      <th className="px-3 py-2 text-left font-medium text-gray-500 uppercase">Status</th>
                      <th className="px-3 py-2"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100 bg-white">
                    {rows.map((r) => (
                      <tr key={r._id} className={r.errors.length > 0 ? 'bg-red-50' : 'hover:bg-gray-50'}>
                        <td className="px-3 py-2 text-gray-400 font-mono">{r.rowNumber}</td>
                        <td className="px-3 py-2 font-medium text-gray-900">
                          <div>{r.product_name || <span className="text-red-500 italic">Missing</span>}</div>
                          {r.product_code && <div className="text-[11px] text-gray-400">{r.product_code}</div>}
                        </td>
                        <td className="px-3 py-2 text-gray-700">
                          {r.category || <span className="text-red-500 italic">Missing</span>}
                          {r.categoryIsNew && r.category && (
                            <span className="ml-1.5 px-1.5 py-0.5 text-[10px] rounded bg-amber-100 text-amber-800">New</span>
                          )}
                        </td>
                        <td className="px-3 py-2 text-gray-700">
                          {r.sub_unit ? (
                            <span>
                              1 {r.unit} = <strong>{r.qty_per_box || '?'}</strong> {r.sub_unit}
                            </span>
                          ) : (
                            <span>{r.unit || <span className="text-red-500 italic">Missing</span>}</span>
                          )}
                          {(r.unitIsNew || r.subUnitIsNew) && (
                            <span className="ml-1.5 px-1.5 py-0.5 text-[10px] rounded bg-amber-100 text-amber-800">New unit</span>
                          )}
                        </td>
                        <td className="px-3 py-2 text-gray-600">{r.low_stock_threshold || '50'}</td>
                        <td className="px-3 py-2">
                          <button
                            type="button"
                            onClick={() => toggleRowBatch(r._id)}
                            title="Click to toggle Yes / No"
                            className={`px-2 py-0.5 rounded-full text-xs font-semibold transition-colors ${
                              !r.batch_valid
                                ? 'bg-red-100 text-red-700'
                                : r.batch_tracking
                                ? 'bg-green-100 text-green-700 hover:bg-green-200'
                                : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                            }`}
                          >
                            {r.batch_tracking ? 'Yes' : 'No'}
                          </button>
                        </td>
                        <td className="px-3 py-2">
                          {r.errors.length > 0 ? (
                            <span className="text-red-600 font-medium">{r.errors.join('; ')}</span>
                          ) : (
                            <span className="text-green-600 font-medium">OK</span>
                          )}
                        </td>
                        <td className="px-3 py-2 text-right">
                          <button
                            type="button"
                            onClick={() => removeRow(r._id)}
                            className="text-gray-400 hover:text-red-600"
                            title="Remove row"
                          >
                            &times;
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Error banner */}
          {parseError && (
            <div className="p-3 bg-red-50 border border-red-200 rounded text-sm text-red-700 space-y-1">
              <p className="font-medium">{parseError}</p>
              {serverErrors.length > 0 && (
                <ul className="list-disc list-inside text-xs space-y-0.5">
                  {serverErrors.slice(0, 10).map((e, idx) => (
                    <li key={idx}>
                      Row {e.row} ({e.product_name}): {e.error}
                    </li>
                  ))}
                  {serverErrors.length > 10 && (
                    <li>...and {serverErrors.length - 10} more error(s).</li>
                  )}
                </ul>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-gray-200 flex items-center justify-between bg-gray-50">
          <span className="text-xs text-gray-400">Esc to close</span>
          <div className="flex gap-3">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-gray-600 bg-white border border-gray-300 rounded hover:bg-gray-100 text-sm"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleUpload}
              disabled={uploading || rows.length === 0 || invalidCount > 0}
              className="px-5 py-2 bg-yellow-500 text-gray-900 font-semibold rounded hover:bg-yellow-600 disabled:opacity-50 text-sm transition-colors"
            >
              {uploading ? 'Uploading...' : `Upload ${rows.length > 0 ? rows.length : ''} Product${rows.length === 1 ? '' : 's'}`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
