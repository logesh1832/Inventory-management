const pool = require('../config/db');

const getStockMovements = async (req, res, next) => {
  try {
    const { product_id, movement_type, from_date, to_date, search, page = 1, limit = 30 } = req.query;

    const baseFrom = `
      FROM stock_movements sm
      JOIN products p ON p.id = sm.product_id
      LEFT JOIN inventory_batches ib ON ib.id = sm.batch_id
      LEFT JOIN customers c_supplier ON c_supplier.id = sm.supplier_id
      LEFT JOIN orders o ON sm.reference_type = 'ORDER' AND o.id = sm.reference_id
      LEFT JOIN customers c_order ON c_order.id = o.customer_id
    `;
    // Filter out legacy IN movements without supplier
    const conditions = ["NOT (sm.movement_type = 'IN' AND sm.supplier_id IS NULL)"];
    const params = [];

    if (product_id) {
      params.push(product_id);
      conditions.push(`sm.product_id = $${params.length}`);
    }

    if (movement_type) {
      params.push(movement_type);
      conditions.push(`sm.movement_type = $${params.length}`);
    }

    if (search && search.trim()) {
      params.push(`%${search.trim()}%`);
      const idx = params.length;
      conditions.push(`(p.product_name ILIKE $${idx} OR p.product_code ILIKE $${idx} OR ib.batch_number ILIKE $${idx})`);
    }

    if (from_date) {
      params.push(from_date);
      conditions.push(`sm.created_at >= $${params.length}::date`);
    }

    if (to_date) {
      params.push(to_date);
      conditions.push(`sm.created_at < ($${params.length}::date + interval '1 day')`);
    }

    const whereClause = conditions.length > 0 ? ` WHERE ` + conditions.join(' AND ') : '';

    // Get total count + aggregated totals
    const countResult = await pool.query(
      `SELECT COUNT(*) AS count,
              COALESCE(SUM(CASE WHEN sm.movement_type = 'IN' THEN sm.quantity ELSE 0 END), 0)::int AS total_in,
              COALESCE(SUM(CASE WHEN sm.movement_type = 'OUT' THEN sm.quantity ELSE 0 END), 0)::int AS total_out
       ${baseFrom}${whereClause}`,
      params
    );
    const { count, total_in, total_out } = countResult.rows[0];
    const total = parseInt(count, 10);

    // Get paginated data
    const offset = (Number(page) - 1) * Number(limit);
    params.push(Number(limit));
    params.push(offset);
    const selectFields = `sm.*, p.product_name, p.product_code, p.unit, p.sub_unit, p.qty_per_box, ib.batch_number,
      c_supplier.customer_name AS supplier_name,
      CASE WHEN sm.reference_type = 'ORDER' THEN o.invoice_number ELSE NULL END AS invoice_number,
      c_order.customer_name AS customer_name,
      COALESCE(NULLIF(TRIM(sm.party_name), ''), NULLIF(TRIM(o.party_name), '')) AS party_name`;
    const dataQuery = `SELECT ${selectFields} ${baseFrom}${whereClause} ORDER BY sm.created_at DESC LIMIT $${params.length - 1} OFFSET $${params.length}`;

    const result = await pool.query(dataQuery, params);
    res.json({ data: result.rows, total, total_in, total_out, page: Number(page), limit: Number(limit) });
  } catch (err) {
    next(err);
  }
};

// GET /api/inventory/movements-summary
// Returns per-day IN/OUT totals (aggregated in SQL so it never pulls raw rows,
// which keeps it fast over years of data). The frontend rolls these small
// day-totals up into the selected period buckets (weekly/monthly/yearly/...).
const getMovementsSummary = async (req, res, next) => {
  try {
    const { product_id, movement_type, from_date, to_date } = req.query;

    // Exclude legacy IN movements without a supplier (same rule as the list).
    const conditions = ["NOT (sm.movement_type = 'IN' AND sm.supplier_id IS NULL)"];
    const params = [];

    if (product_id) {
      params.push(product_id);
      conditions.push(`sm.product_id = $${params.length}`);
    }
    if (movement_type) {
      params.push(movement_type);
      conditions.push(`sm.movement_type = $${params.length}`);
    }
    if (from_date) {
      params.push(from_date);
      conditions.push(`sm.created_at >= $${params.length}::date`);
    }
    if (to_date) {
      params.push(to_date);
      conditions.push(`sm.created_at < ($${params.length}::date + interval '1 day')`);
    }

    const whereClause = ' WHERE ' + conditions.join(' AND ');

    // Aggregate per (day, product): keeps qty_per_box so the frontend can roll
    // days into period buckets AND compute aggregate box + loose per product.
    const dayResult = await pool.query(
      `SELECT TO_CHAR(sm.created_at, 'YYYY-MM-DD') AS day,
              sm.product_id, p.qty_per_box, p.sub_unit,
              COALESCE(SUM(CASE WHEN sm.movement_type = 'IN' THEN sm.quantity ELSE 0 END), 0)::int AS in_qty,
              COALESCE(SUM(CASE WHEN sm.movement_type = 'OUT' THEN sm.quantity ELSE 0 END), 0)::int AS out_qty
       FROM stock_movements sm
       JOIN products p ON p.id = sm.product_id
       ${whereClause}
       GROUP BY TO_CHAR(sm.created_at, 'YYYY-MM-DD'), sm.product_id, p.qty_per_box, p.sub_unit
       ORDER BY day DESC`,
      params
    );

    const days = dayResult.rows;
    const total_in = days.reduce((s, r) => s + r.in_qty, 0);
    const total_out = days.reduce((s, r) => s + r.out_qty, 0);

    let product = null;
    if (product_id) {
      const pr = await pool.query(
        'SELECT product_name, unit, sub_unit, qty_per_box FROM products WHERE id = $1',
        [product_id]
      );
      product = pr.rows[0] || null;
    }

    res.json({ days, total_in, total_out, product });
  } catch (err) {
    next(err);
  }
};

const getLiveStock = async (req, res, next) => {
  try {
    const result = await pool.query(`
      SELECT
        p.id AS product_id,
        p.product_name,
        p.product_code,
        p.unit,
        COALESCE(SUM(ib.quantity_remaining), 0)::int AS total_stock
      FROM products p
      LEFT JOIN inventory_batches ib ON ib.product_id = p.id
      WHERE p.status = 'active'
      GROUP BY p.id, p.product_name, p.product_code, p.unit
      ORDER BY p.product_name ASC
    `);
    res.json(result.rows);
  } catch (err) {
    next(err);
  }
};

const getLiveStockByProduct = async (req, res, next) => {
  try {
    const { product_id } = req.params;

    const productResult = await pool.query(
      'SELECT product_name, product_code, unit, sub_unit, qty_per_box FROM products WHERE id = $1',
      [product_id]
    );

    if (productResult.rows.length === 0) {
      return res.status(404).json({ error: 'Product not found' });
    }

    const batchesResult = await pool.query(
      `SELECT
        id AS batch_id,
        batch_number,
        quantity_received AS quantity_added,
        quantity_remaining,
        received_date
      FROM inventory_batches
      WHERE product_id = $1
      ORDER BY received_date ASC, created_at ASC`,
      [product_id]
    );

    const totalStock = batchesResult.rows.reduce((sum, b) => sum + b.quantity_remaining, 0);

    res.json({
      product: productResult.rows[0],
      total_stock: totalStock,
      batches: batchesResult.rows,
    });
  } catch (err) {
    next(err);
  }
};

const getStockReport = async (req, res, next) => {
  try {
    const { product_id, low_stock_threshold, low_stock, category, search, page, limit } = req.query;

    const params = [];
    let where = `p.status = 'active'`;

    if (product_id) { params.push(product_id); where += ` AND p.id = $${params.length}`; }
    if (category) { params.push(category); where += ` AND p.category = $${params.length}`; }
    if (search) { params.push(`%${search}%`); where += ` AND p.product_name ILIKE $${params.length}`; }

    let having = '';
    if (low_stock_threshold) {
      params.push(Number(low_stock_threshold));
      having = ` HAVING COALESCE(SUM(ib.quantity_remaining), 0) / COALESCE(p.qty_per_box, 1) < $${params.length}`;
    } else if (low_stock) {
      having = ` HAVING COALESCE(SUM(ib.quantity_remaining), 0) / COALESCE(p.qty_per_box, 1) < COALESCE(p.low_stock_threshold, 50)`;
    }

    const cte = `
      WITH stock_data AS (
        SELECT p.id AS product_id, p.product_name, p.product_code, p.unit, p.sub_unit, p.qty_per_box, p.low_stock_threshold, p.category,
               COALESCE(SUM(ib.quantity_remaining), 0)::int AS total_stock
        FROM products p
        LEFT JOIN inventory_batches ib ON ib.product_id = p.id
        WHERE ${where}
        GROUP BY p.id, p.product_name, p.product_code, p.unit, p.sub_unit, p.qty_per_box, p.low_stock_threshold, p.category
        ${having}
      )`;

    if (!page) {
      const result = await pool.query(`${cte} SELECT * FROM stock_data ORDER BY product_name ASC`, params);
      return res.json(result.rows);
    }

    const pg = Math.max(1, parseInt(page) || 1);
    const lim = Math.min(100, Math.max(1, parseInt(limit) || 20));
    const offset = (pg - 1) * lim;

    const [dataRes, countRes] = await Promise.all([
      pool.query(`${cte} SELECT * FROM stock_data ORDER BY product_name ASC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`, [...params, lim, offset]),
      pool.query(`${cte} SELECT COUNT(*)::int AS total FROM stock_data`, params),
    ]);

    res.json({ data: dataRes.rows, total: countRes.rows[0].total });
  } catch (err) {
    next(err);
  }
};

const getDashboardStats = async (req, res, next) => {
  try {
    const [productsRes, stockRes, customersRes, ordersRes, movementsRes, recentOrdersRes] = await Promise.all([
      pool.query("SELECT COUNT(*)::int AS count FROM products WHERE status = 'active'"),
      pool.query('SELECT COALESCE(SUM(quantity_remaining), 0)::int AS total FROM inventory_batches'),
      pool.query('SELECT COUNT(*)::int AS count FROM customers'),
      pool.query('SELECT COUNT(*)::int AS count FROM orders'),
      pool.query(`
        SELECT sm.*, p.product_name, ib.batch_number
        FROM stock_movements sm
        JOIN products p ON p.id = sm.product_id
        LEFT JOIN inventory_batches ib ON ib.id = sm.batch_id
        ORDER BY sm.created_at DESC
        LIMIT 5
      `),
      pool.query(`
        SELECT o.*, c.customer_name
        FROM orders o
        JOIN customers c ON c.id = o.customer_id
        ORDER BY o.created_at DESC
        LIMIT 5
      `),
    ]);

    res.json({
      total_products: productsRes.rows[0].count,
      total_stock: stockRes.rows[0].total,
      total_customers: customersRes.rows[0].count,
      total_orders: ordersRes.rows[0].count,
      recent_movements: movementsRes.rows,
      recent_orders: recentOrdersRes.rows,
    });
  } catch (err) {
    next(err);
  }
};

const getMovementsBySupplier = async (req, res, next) => {
  try {
    const { supplier_id, from_date, to_date, page = 1, limit = 20 } = req.query;

    const baseFrom = `
      FROM stock_movements sm
      LEFT JOIN customers c ON c.id = sm.supplier_id
      WHERE sm.movement_type = 'IN' AND sm.supplier_id IS NOT NULL
    `;
    const conditions = [];
    const params = [];

    if (supplier_id) {
      params.push(supplier_id);
      conditions.push(`sm.supplier_id = $${params.length}`);
    }

    if (from_date) {
      params.push(from_date);
      conditions.push(`sm.received_date >= $${params.length}::date`);
    }

    if (to_date) {
      params.push(to_date);
      conditions.push(`sm.received_date <= $${params.length}::date`);
    }

    const whereClause = conditions.length > 0 ? ' AND ' + conditions.join(' AND ') : '';

    // Get total count
    const countResult = await pool.query(
      `SELECT COUNT(*) FROM (SELECT supplier_id, received_date ${baseFrom}${whereClause} GROUP BY supplier_id, received_date) sub`,
      params
    );
    const total = parseInt(countResult.rows[0].count, 10);

    // Get paginated data
    const offset = (Number(page) - 1) * Number(limit);
    params.push(Number(limit));
    params.push(offset);

    const dataQuery = `
      SELECT
        sm.supplier_id,
        TO_CHAR(sm.received_date, 'YYYY-MM-DD') AS received_date,
        c.customer_name AS supplier_name,
        COUNT(*) AS item_count,
        SUM(sm.quantity) AS total_quantity,
        (array_agg(sm.voucher_number ORDER BY sm.created_at ASC))[1] AS voucher_number
      ${baseFrom}${whereClause}
      GROUP BY sm.supplier_id, sm.received_date, c.customer_name
      ORDER BY sm.received_date DESC
      LIMIT $${params.length - 1} OFFSET $${params.length}
    `;

    const result = await pool.query(dataQuery, params);
    res.json({ data: result.rows, total, page: Number(page), limit: Number(limit) });
  } catch (err) {
    next(err);
  }
};

const getMovementsByCustomer = async (req, res, next) => {
  try {
    const { customer_id, from_date, to_date, page = 1, limit = 20 } = req.query;

    const baseFrom = `
      FROM stock_movements sm
      JOIN orders o ON sm.reference_id = o.id AND sm.reference_type = 'ORDER'
      JOIN customers c ON c.id = o.customer_id
      WHERE sm.movement_type = 'OUT'
    `;
    const conditions = [];
    const params = [];

    if (customer_id) {
      params.push(customer_id);
      conditions.push(`o.customer_id = $${params.length}`);
    }

    if (from_date) {
      params.push(from_date);
      conditions.push(`COALESCE(o.material_out_date, o.order_date) >= $${params.length}::date`);
    }

    if (to_date) {
      params.push(to_date);
      conditions.push(`COALESCE(o.material_out_date, o.order_date) <= $${params.length}::date`);
    }

    const whereClause = conditions.length > 0 ? ' AND ' + conditions.join(' AND ') : '';

    // Get total count
    const countResult = await pool.query(
      `SELECT COUNT(*) FROM (SELECT o.id ${baseFrom}${whereClause} GROUP BY o.id) sub`,
      params
    );
    const total = parseInt(countResult.rows[0].count, 10);

    // Get paginated data
    const offset = (Number(page) - 1) * Number(limit);
    params.push(Number(limit));
    params.push(offset);

    const dataQuery = `
      SELECT
        o.id AS order_id,
        o.invoice_number,
        TO_CHAR(COALESCE(o.material_out_date, o.order_date), 'YYYY-MM-DD') AS material_out_date,
        TO_CHAR(o.order_date, 'YYYY-MM-DD') AS order_date,
        c.customer_name,
        COUNT(DISTINCT sm.product_id) AS item_count,
        SUM(sm.quantity) AS total_quantity
      ${baseFrom}${whereClause}
      GROUP BY o.id, o.invoice_number, o.material_out_date, o.order_date, c.customer_name
      ORDER BY COALESCE(o.material_out_date, o.order_date) DESC, o.created_at DESC
      LIMIT $${params.length - 1} OFFSET $${params.length}
    `;

    const result = await pool.query(dataQuery, params);
    res.json({ data: result.rows, total, page: Number(page), limit: Number(limit) });
  } catch (err) {
    next(err);
  }
};

const getProductMovements = async (req, res, next) => {
  try {
    const { product_id } = req.params;
    const { from_date, to_date, movement_type, sort_order, page = 1, limit = 20 } = req.query;
    const dir = String(sort_order).toLowerCase() === 'asc' ? 'ASC' : 'DESC';

    const baseFrom = `
      FROM stock_movements sm
      JOIN products p ON p.id = sm.product_id
      LEFT JOIN inventory_batches ib ON ib.id = sm.batch_id
      LEFT JOIN customers c_supplier ON c_supplier.id = sm.supplier_id
      LEFT JOIN orders o ON sm.reference_type = 'ORDER' AND o.id = sm.reference_id
      LEFT JOIN customers c_order ON c_order.id = o.customer_id
      WHERE sm.product_id = $1
    `;
    const conditions = [];
    const params = [product_id];

    if (from_date) {
      params.push(from_date);
      conditions.push(`sm.created_at >= $${params.length}::date`);
    }

    if (to_date) {
      params.push(to_date);
      conditions.push(`sm.created_at < ($${params.length}::date + interval '1 day')`);
    }

    if (movement_type) {
      params.push(movement_type);
      conditions.push(`sm.movement_type = $${params.length}`);
    }

    const whereClause = conditions.length > 0 ? ' AND ' + conditions.join(' AND ') : '';

    // FEFO writes one movement per batch consumed, so a single MO/MI can span several
    // rows. Collapse those back into one row per voucher+batch: IN always carries a
    // voucher_number (MI-xxxx) and OUT never does (it links to an order via
    // reference_id), so the COALESCE below picks the right key for each. Grouping on
    // batch_number keeps genuinely different lots apart, while unnumbered batches
    // (tapes) fold together because GROUP BY treats NULLs as equal.
    const groupKey = `COALESCE(sm.voucher_number, sm.reference_id::text, sm.id::text)`;
    const groupByClause = `
      ${groupKey},
      sm.movement_type,
      sm.reference_type,
      sm.voucher_number,
      sm.reference_number,
      ib.batch_number,
      p.product_name, p.product_code, p.unit, p.sub_unit, p.qty_per_box,
      c_supplier.customer_name,
      o.invoice_number, o.reference_number,
      c_order.customer_name
    `;

    // Count grouped rows, not raw movements, so pagination matches what is rendered.
    const countResult = await pool.query(
      `SELECT COUNT(*)::int AS count
       FROM (SELECT 1 ${baseFrom}${whereClause} GROUP BY ${groupByClause}) g`,
      params
    );
    const total = countResult.rows[0].count;

    // Totals sum raw quantities, so grouping does not affect them.
    const totalsResult = await pool.query(
      `SELECT COALESCE(SUM(CASE WHEN sm.movement_type = 'IN' THEN sm.quantity ELSE 0 END), 0)::int AS total_in,
              COALESCE(SUM(CASE WHEN sm.movement_type = 'OUT' THEN sm.quantity ELSE 0 END), 0)::int AS total_out
       ${baseFrom}${whereClause}`,
      params
    );
    const { total_in, total_out } = totalsResult.rows[0];

    // Get paginated data
    const offset = (Number(page) - 1) * Number(limit);
    params.push(Number(limit));
    params.push(offset);

    // id and reference_id are uuid, which has no min()/max() aggregate in Postgres.
    const dataQuery = `
      SELECT
        (array_agg(sm.id))[1] AS id,
        (array_agg(sm.reference_id))[1] AS reference_id,
        MAX(sm.created_at) AS created_at,
        SUM(sm.quantity)::int AS quantity,
        sm.movement_type,
        sm.reference_type,
        sm.voucher_number,
        sm.reference_number,
        ib.batch_number,
        p.product_name,
        p.product_code,
        p.unit, p.sub_unit, p.qty_per_box,
        c_supplier.customer_name AS supplier_name,
        o.invoice_number,
        o.reference_number AS order_reference,
        c_order.customer_name AS customer_name,
        MAX(COALESCE(NULLIF(TRIM(sm.party_name), ''), NULLIF(TRIM(o.party_name), ''))) AS party_name
      ${baseFrom}${whereClause}
      GROUP BY ${groupByClause}
      ORDER BY MAX(sm.created_at) ${dir}
      LIMIT $${params.length - 1} OFFSET $${params.length}
    `;

    const result = await pool.query(dataQuery, params);
    res.json({ data: result.rows, total, total_in, total_out, page: Number(page), limit: Number(limit) });
  } catch (err) {
    next(err);
  }
};

module.exports = { getStockMovements, getMovementsSummary, getLiveStock, getLiveStockByProduct, getStockReport, getDashboardStats, getMovementsBySupplier, getMovementsByCustomer, getProductMovements };
