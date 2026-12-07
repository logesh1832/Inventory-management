const pool = require('../config/db');

// POST /api/products
const createProduct = async (req, res, next) => {
  try {
    const { product_name, product_code, unit, sub_unit, category, batch_tracking, qty_per_box, low_stock_threshold } = req.body;
    const image_url = req.file ? `/uploads/products/${req.file.filename}` : null;

    if (!product_name || !unit || !category?.trim()) {
      return res.status(400).json({ error: 'product_name, unit and category are required' });
    }

    const code = product_code?.trim() || product_name.trim().toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/-+$/, '');

    const result = await pool.query(
      `INSERT INTO products (product_name, product_code, unit, sub_unit, category, batch_tracking, qty_per_box, image_url, low_stock_threshold)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       RETURNING *`,
      [product_name.trim(), code, unit.trim(), sub_unit?.trim() || null, category?.trim() || null, batch_tracking || false, sub_unit && qty_per_box ? Number(qty_per_box) : null, image_url, low_stock_threshold != null ? Number(low_stock_threshold) : 50]
    );

    res.status(201).json(result.rows[0]);
  } catch (err) {
    if (err.code === '23505') {
      return res.status(409).json({ error: 'Product code already exists' });
    }
    next(err);
  }
};

// GET /api/products
const getAllProducts = async (req, res, next) => {
  try {
    const { status, category, search, page, limit } = req.query;
    const base = `FROM products p
                 LEFT JOIN (
                   SELECT product_id, SUM(quantity_remaining) as available_stock
                   FROM inventory_batches WHERE quantity_remaining > 0
                   GROUP BY product_id
                 ) s ON p.id = s.product_id`;
    const params = [];
    const conditions = [];

    if (status) { params.push(status); conditions.push(`p.status = $${params.length}`); }
    if (category) { params.push(category); conditions.push(`p.category = $${params.length}`); }
    if (search) { params.push(`%${search}%`); conditions.push(`p.product_name ILIKE $${params.length}`); }

    const where = conditions.length ? ' WHERE ' + conditions.join(' AND ') : '';

    // No page param = return all (for dropdowns/other pages)
    if (!page) {
      const result = await pool.query(
        `SELECT p.*, COALESCE(s.available_stock, 0)::int as available_stock ${base}${where} ORDER BY p.created_at DESC`,
        params
      );
      return res.json(result.rows);
    }

    const pg = Math.max(1, parseInt(page) || 1);
    const lim = Math.min(100, Math.max(1, parseInt(limit) || 20));
    const offset = (pg - 1) * lim;

    const [dataRes, countRes] = await Promise.all([
      pool.query(`SELECT p.*, COALESCE(s.available_stock, 0)::int as available_stock ${base}${where} ORDER BY p.created_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`, [...params, lim, offset]),
      pool.query(`SELECT COUNT(*)::int as total FROM products p${where}`, params),
    ]);

    res.json({ data: dataRes.rows, total: countRes.rows[0].total });
  } catch (err) {
    next(err);
  }
};

// GET /api/products/categories
// Single source of truth: the managed categories table. Every category products
// currently use has been backfilled into this table, so reading it alone no longer
// hides any in-use value, and the dropdown now always matches the Categories page.
// Deactivated categories are excluded so they can't be picked for new products.
const getCategories = async (req, res, next) => {
  try {
    const result = await pool.query(
      `SELECT category_name AS category FROM categories WHERE is_active = true
       ORDER BY category_name`
    );
    res.json(result.rows.map(r => r.category));
  } catch (err) {
    next(err);
  }
};

// GET /api/products/:id
const getProductById = async (req, res, next) => {
  try {
    const { id } = req.params;
    const result = await pool.query(
      `SELECT p.*, COALESCE(s.available_stock, 0)::int as available_stock
       FROM products p
       LEFT JOIN (
         SELECT product_id, SUM(quantity_remaining) as available_stock
         FROM inventory_batches WHERE quantity_remaining > 0
         GROUP BY product_id
       ) s ON p.id = s.product_id
       WHERE p.id = $1`,
      [id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Product not found' });
    }

    res.json(result.rows[0]);
  } catch (err) {
    next(err);
  }
};

// PUT /api/products/:id
const updateProduct = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { product_name, unit, sub_unit, status, category, batch_tracking, qty_per_box, low_stock_threshold } = req.body;
    const image_url = req.file ? `/uploads/products/${req.file.filename}` : null;

    const result = await pool.query(
      `UPDATE products
       SET product_name = COALESCE($1, product_name),
           unit = COALESCE($2, unit),
           sub_unit = $3,
           status = COALESCE($4, status),
           category = COALESCE($5, category),
           batch_tracking = $6,
           qty_per_box = $7,
           image_url = COALESCE($8, image_url),
           low_stock_threshold = COALESCE($9, low_stock_threshold)
       WHERE id = $10
       RETURNING *`,
      [product_name, unit, sub_unit?.trim() || null, status, category, batch_tracking !== undefined ? batch_tracking : false, sub_unit && qty_per_box ? Number(qty_per_box) : null, image_url, low_stock_threshold != null ? Number(low_stock_threshold) : null, id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Product not found' });
    }

    res.json(result.rows[0]);
  } catch (err) {
    next(err);
  }
};

// DELETE /api/products/:id
const deleteProduct = async (req, res, next) => {
  try {
    const { id } = req.params;

    const product = await pool.query('SELECT id FROM products WHERE id = $1', [id]);
    if (product.rows.length === 0) {
      return res.status(404).json({ error: 'Product not found' });
    }

    const batches = await pool.query(
      'SELECT id FROM inventory_batches WHERE product_id = $1 LIMIT 1',
      [id]
    );
    if (batches.rows.length > 0) {
      return res.status(400).json({ error: 'Cannot delete product with associated batches' });
    }

    const orderItems = await pool.query(
      'SELECT id FROM order_items WHERE product_id = $1 LIMIT 1',
      [id]
    );
    if (orderItems.rows.length > 0) {
      return res.status(400).json({ error: 'Cannot delete product with associated orders' });
    }

    const movements = await pool.query(
      'SELECT id FROM stock_movements WHERE product_id = $1 LIMIT 1',
      [id]
    );
    if (movements.rows.length > 0) {
      return res.status(400).json({ error: 'Cannot delete product with associated stock movements' });
    }

    const result = await pool.query(
      'DELETE FROM products WHERE id = $1 RETURNING *',
      [id]
    );

    res.json({ message: 'Product deleted', product: result.rows[0] });
  } catch (err) {
    if (err.code === '23503') {
      return res.status(400).json({ error: 'Cannot delete product because it is referenced by existing records' });
    }
    next(err);
  }
};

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

const parseBatchTrackingValue = (val) => {
  if (typeof val === 'boolean') return { ok: true, value: val };
  if (val === null || val === undefined) return { ok: true, value: false };
  const s = String(val).trim().toLowerCase();
  if (s === '' || s === 'no' || s === 'n' || s === 'false' || s === '0') return { ok: true, value: false };
  if (s === 'yes' || s === 'y' || s === 'true' || s === '1') return { ok: true, value: true };
  return { ok: false, value: false };
};

// POST /api/products/bulk
const bulkCreateProducts = async (req, res, next) => {
  const { products } = req.body;
  if (!Array.isArray(products) || products.length === 0) {
    return res.status(400).json({ error: 'products array is required and cannot be empty' });
  }
  if (products.length > 500) {
    return res.status(400).json({ error: 'Maximum 500 products can be uploaded at once' });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const unitsRes = await client.query('SELECT name FROM units');
    const catsRes = await client.query('SELECT category_name, is_active FROM categories');
    const existingProdsRes = await client.query('SELECT product_code, LOWER(TRIM(product_name)) AS name_lower FROM products');

    const unitMap = new Map(
      unitsRes.rows.filter((u) => u.name).map((u) => [u.name.toLowerCase(), u.name])
    );
    const catMap = new Map(
      catsRes.rows.filter((c) => c.category_name).map((c) => [c.category_name.toLowerCase(), c])
    );
    const existingCodes = new Set(
      existingProdsRes.rows.filter((p) => p.product_code).map((p) => p.product_code.toLowerCase())
    );
    const existingNames = new Set(
      existingProdsRes.rows.filter((p) => p.name_lower).map((p) => p.name_lower)
    );

    const resolveUnitName = (raw) => {
      const trimmed = String(raw || '').trim();
      if (!trimmed) return '';
      const lower = trimmed.toLowerCase();
      if (unitMap.has(lower)) return unitMap.get(lower);
      const alias = UNIT_ALIASES[lower];
      if (alias) return unitMap.get(alias.toLowerCase()) || alias;
      return trimmed;
    };

    const rowErrors = [];
    const seenNames = new Set();
    const seenCodes = new Set();
    const normalizedRows = [];

    for (let i = 0; i < products.length; i++) {
      const item = products[i] || {};
      const rowNum = Number(item.rowNumber) || i + 2;
      const errs = [];

      const productName = String(item.product_name || '').trim();
      const rawCode = String(item.product_code || '').trim();
      const rawCategory = String(item.category || '').trim();
      const unit = resolveUnitName(item.unit);
      const subUnit = resolveUnitName(item.sub_unit);

      if (!productName) errs.push('Product Name is required');
      if (!rawCategory) errs.push('Category is required');
      if (!unit) errs.push('Unit is required');

      if (productName) {
        const nameLower = productName.toLowerCase();
        if (existingNames.has(nameLower)) {
          errs.push(`Product "${productName}" already exists`);
        } else if (seenNames.has(nameLower)) {
          errs.push(`Duplicate Product Name "${productName}" in sheet`);
        } else {
          seenNames.add(nameLower);
        }
      }

      if (unit && subUnit && unit.toLowerCase() === subUnit.toLowerCase()) {
        errs.push('Sub Unit cannot be the same as Unit');
      }

      const rawQty = item.qty_per_box;
      const hasQty = rawQty !== undefined && rawQty !== null && String(rawQty).trim() !== '';
      let qtyPerBox = null;
      if (subUnit) {
        if (!hasQty) {
          errs.push(`Qty per ${unit || 'unit'} (${subUnit}) is required when Sub Unit is set`);
        } else {
          const parsedQty = Number(rawQty);
          if (!Number.isInteger(parsedQty) || parsedQty <= 0) {
            errs.push('Qty per Box / Unit must be a whole number greater than 0');
          } else {
            qtyPerBox = parsedQty;
          }
        }
      } else if (hasQty) {
        const parsedQty = Number(rawQty);
        if (Number.isFinite(parsedQty) && parsedQty > 0) {
          errs.push('Sub Unit is required when Qty per Box / Unit is provided');
        }
      }

      const rawThresh = item.low_stock_threshold;
      const hasThresh = rawThresh !== undefined && rawThresh !== null && String(rawThresh).trim() !== '';
      let lowStockThreshold = 50;
      if (hasThresh) {
        const parsedThresh = Number(rawThresh);
        if (!Number.isInteger(parsedThresh) || parsedThresh < 0) {
          errs.push('Low Stock Threshold must be a whole number >= 0');
        } else {
          lowStockThreshold = parsedThresh;
        }
      }

      const bt = parseBatchTrackingValue(item.batch_tracking);
      if (!bt.ok) {
        errs.push('Batch Tracking must be Yes or No');
      }

      let finalCode = rawCode;
      if (finalCode) {
        const codeLower = finalCode.toLowerCase();
        if (existingCodes.has(codeLower)) {
          errs.push(`Product Code "${finalCode}" already exists`);
        } else if (seenCodes.has(codeLower)) {
          errs.push(`Duplicate Product Code "${finalCode}" in sheet`);
        } else {
          seenCodes.add(codeLower);
        }
      } else if (productName) {
        const baseCode = productName.toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'PROD';
        let candidate = baseCode;
        let suffix = 2;
        while (existingCodes.has(candidate.toLowerCase()) || seenCodes.has(candidate.toLowerCase())) {
          candidate = `${baseCode}-${suffix++}`;
        }
        finalCode = candidate;
        seenCodes.add(finalCode.toLowerCase());
      }

      if (errs.length > 0) {
        rowErrors.push({ row: rowNum, product_name: productName || '(empty)', error: errs.join('; ') });
      } else {
        normalizedRows.push({
          product_name: productName,
          product_code: finalCode,
          unit,
          sub_unit: subUnit || null,
          qty_per_box: qtyPerBox,
          raw_category: rawCategory,
          low_stock_threshold: lowStockThreshold,
          batch_tracking: bt.value,
        });
      }
    }

    if (rowErrors.length > 0) {
      await client.query('ROLLBACK');
      return res.status(400).json({
        error: `${rowErrors.length} row(s) have validation errors`,
        rowErrors,
      });
    }

    const createdUnits = [];
    const createdCategories = [];

    const ensureUnit = async (uName) => {
      if (!uName) return null;
      const lower = uName.toLowerCase();
      if (unitMap.has(lower)) return unitMap.get(lower);
      await client.query('INSERT INTO units (name) VALUES ($1) ON CONFLICT (name) DO NOTHING', [uName]);
      unitMap.set(lower, uName);
      createdUnits.push(uName);
      return uName;
    };

    const ensureCategory = async (catName) => {
      const lower = catName.toLowerCase();
      if (catMap.has(lower)) {
        const existing = catMap.get(lower);
        if (!existing.is_active) {
          await client.query('UPDATE categories SET is_active = true WHERE category_name = $1', [existing.category_name]);
          existing.is_active = true;
        }
        return existing.category_name;
      }
      await client.query(
        `INSERT INTO categories (category_name, is_active) VALUES ($1, true)
         ON CONFLICT (category_name) DO UPDATE SET is_active = true`,
        [catName]
      );
      catMap.set(lower, { category_name: catName, is_active: true });
      createdCategories.push(catName);
      return catName;
    };

    const inserted = [];
    for (const r of normalizedRows) {
      const finalUnit = await ensureUnit(r.unit);
      const finalSubUnit = r.sub_unit ? await ensureUnit(r.sub_unit) : null;
      const finalCategory = await ensureCategory(r.raw_category);

      const ins = await client.query(
        `INSERT INTO products (product_name, product_code, unit, sub_unit, category, batch_tracking, qty_per_box, low_stock_threshold)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING *`,
        [r.product_name, r.product_code, finalUnit, finalSubUnit, finalCategory, r.batch_tracking, r.qty_per_box, r.low_stock_threshold]
      );
      inserted.push(ins.rows[0]);
    }

    await client.query('COMMIT');
    res.status(201).json({
      message: `${inserted.length} product(s) uploaded successfully`,
      count: inserted.length,
      products: inserted,
      createdUnits,
      createdCategories,
    });
  } catch (err) {
    await client.query('ROLLBACK');
    if (err.code === '23505') {
      return res.status(409).json({ error: 'Duplicate product code encountered during bulk upload' });
    }
    next(err);
  } finally {
    client.release();
  }
};

module.exports = {
  createProduct,
  bulkCreateProducts,
  getAllProducts,
  getCategories,
  getProductById,
  updateProduct,
  deleteProduct,
};
