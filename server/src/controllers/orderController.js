const pool = require('../config/db');

const createOrder = async (req, res, next) => {
  try {
    const { customer_id, order_date, material_out_date, items, reference_number, party_name, is_hold } = req.body;
    const isHold = is_hold === true;

    if (!customer_id) {
      return res.status(400).json({ error: 'customer_id is required' });
    }
    if (!material_out_date) {
      return res.status(400).json({ error: 'material_out_date is required' });
    }
    if (!items || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: 'items must be a non-empty array' });
    }

    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (!item.product_id) {
        return res.status(400).json({ error: `Row ${i + 1}: Product is required` });
      }
      if (!item.quantity || item.quantity <= 0) {
        return res.status(400).json({ error: `Row ${i + 1}: Quantity must be greater than 0` });
      }
    }

    const customerCheck = await pool.query('SELECT id FROM customers WHERE id = $1', [customer_id]);
    if (customerCheck.rows.length === 0) {
      return res.status(404).json({ error: 'Customer not found' });
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      // Generate invoice number (skipped for hold orders)
      let invoiceNumber = null;
      if (!isHold) {
        const seqResult = await client.query("SELECT nextval('orders_invoice_seq') AS num");
        invoiceNumber = `MO-${String(parseInt(seqResult.rows[0].num)).padStart(4, '0')}`;
      }

      const orderDateVal = order_date || null;
      const expiresAt = isHold ? new Date(Date.now() + 72 * 60 * 60 * 1000).toISOString() : null;

      // Insert order
      const orderResult = await client.query(
        `INSERT INTO orders (invoice_number, customer_id, order_date, material_out_date, status, reference_number, party_name, expires_at, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         RETURNING *`,
        [invoiceNumber, customer_id, orderDateVal, material_out_date, isHold ? 'hold' : 'completed', reference_number || null, party_name || null, expiresAt, req.user ? req.user.id : null]
      );
      const order = orderResult.rows[0];

      const deductionDetails = [];

      for (const item of items) {
        const qty = Number(item.quantity);

        // Insert order item
        await client.query(
          `INSERT INTO order_items (order_id, product_id, quantity)
           VALUES ($1, $2, $3)`,
          [order.id, item.product_id, qty]
        );

        if (item.batch_id) {
          // Manual batch selection — deduct from specific batch
          const batchResult = await client.query(
            `SELECT id, batch_number, quantity_remaining
             FROM inventory_batches
             WHERE id = $1 AND product_id = $2 AND quantity_remaining > 0
             FOR UPDATE`,
            [item.batch_id, item.product_id]
          );

          if (batchResult.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: `Batch not found or empty for product ${item.product_id}` });
          }

          const batch = batchResult.rows[0];
          if (batch.quantity_remaining < qty) {
            await client.query('ROLLBACK');
            return res.status(400).json({
              error: `Insufficient stock in batch ${batch.batch_number}. Available: ${batch.quantity_remaining}, Requested: ${qty}`,
            });
          }

          await client.query(
            'UPDATE inventory_batches SET quantity_remaining = quantity_remaining - $1 WHERE id = $2',
            [qty, batch.id]
          );

          await client.query(
            `INSERT INTO stock_movements (product_id, batch_id, quantity, movement_type, reference_type, reference_id)
             VALUES ($1, $2, $3, 'OUT', 'ORDER', $4)`,
            [item.product_id, batch.id, qty, order.id]
          );

          deductionDetails.push({
            product_id: item.product_id,
            quantity: qty,
            deductions: [{ batch_id: batch.id, batch_number: batch.batch_number, quantity_deducted: qty }],
          });
        } else {
          // FIFO deduction (no batch specified)
          const batchesResult = await client.query(
            `SELECT id, batch_number, quantity_remaining
             FROM inventory_batches
             WHERE product_id = $1 AND quantity_remaining > 0
             ORDER BY received_date ASC, created_at ASC
             FOR UPDATE`,
            [item.product_id]
          );

          const totalAvailable = batchesResult.rows.reduce((sum, b) => sum + b.quantity_remaining, 0);
          if (totalAvailable < qty) {
            await client.query('ROLLBACK');
            return res.status(400).json({
              error: `Insufficient stock for product ${item.product_id}. Available: ${totalAvailable}, Requested: ${qty}`,
            });
          }

          let remaining = qty;
          const itemDeductions = [];

          for (const batch of batchesResult.rows) {
            if (remaining <= 0) break;

            const deduct = Math.min(remaining, batch.quantity_remaining);

            await client.query(
              'UPDATE inventory_batches SET quantity_remaining = quantity_remaining - $1 WHERE id = $2',
              [deduct, batch.id]
            );

            await client.query(
              `INSERT INTO stock_movements (product_id, batch_id, quantity, movement_type, reference_type, reference_id)
               VALUES ($1, $2, $3, 'OUT', 'ORDER', $4)`,
              [item.product_id, batch.id, deduct, order.id]
            );

            itemDeductions.push({
              batch_id: batch.id,
              batch_number: batch.batch_number,
              quantity_deducted: deduct,
            });

            remaining -= deduct;
          }

          deductionDetails.push({
            product_id: item.product_id,
            quantity: qty,
            deductions: itemDeductions,
          });
        }
      }

      await client.query('COMMIT');

      res.status(201).json({
        order,
        items: deductionDetails,
      });
    } catch (txErr) {
      await client.query('ROLLBACK');
      throw txErr;
    } finally {
      client.release();
    }
  } catch (err) {
    next(err);
  }
};

const getAllOrders = async (req, res, next) => {
  try {
    const { customer_id, product_id, status, from_date, to_date, sort_order, page = 1, limit = 20 } = req.query;
    const dir = String(sort_order).toLowerCase() === 'asc' ? 'ASC' : 'DESC';

    const baseFrom = `
      FROM orders o
      JOIN customers c ON c.id = o.customer_id
    `;
    const conditions = [];
    const params = [];

    if (customer_id) {
      params.push(customer_id);
      conditions.push(`o.customer_id = $${params.length}`);
    }
    let productParamIdx = null;
    if (product_id) {
      params.push(product_id);
      productParamIdx = params.length;
      conditions.push(`EXISTS (SELECT 1 FROM order_items oi WHERE oi.order_id = o.id AND oi.product_id = $${productParamIdx})`);
    }
    if (status) {
      params.push(status);
      conditions.push(`o.status = $${params.length}`);
    } else {
      conditions.push(`o.status != 'expired'`);
    }

    if (from_date) {
      params.push(from_date);
      conditions.push(`COALESCE(o.material_out_date, o.order_date) >= $${params.length}`);
    }
    if (to_date) {
      params.push(to_date);
      conditions.push(`COALESCE(o.material_out_date, o.order_date) <= $${params.length}`);
    }

    const whereClause = conditions.length > 0 ? ' WHERE ' + conditions.join(' AND ') : '';

    // Get total count
    const countResult = await pool.query(`SELECT COUNT(*) ${baseFrom}${whereClause}`, params);
    const total = parseInt(countResult.rows[0].count, 10);

    // Get paginated data — with per-order aggregate carton total (Σ full boxes
    // across the order's products + Σ leftover loose; no box config ⇒ loose).
    const offset = (Number(page) - 1) * Number(limit);
    params.push(Number(limit));
    params.push(offset);
    const dataQuery = `
      SELECT o.*, c.customer_name,
             q.total_boxes, q.total_loose, q.total_qty, q.box_label, q.loose_label
      FROM orders o
      JOIN customers c ON c.id = o.customer_id
      LEFT JOIN LATERAL (
        SELECT
          COALESCE(SUM(CASE WHEN sub.sub_unit IS NOT NULL AND sub.qty_per_box > 0 THEN FLOOR(sub.qty / sub.qty_per_box) ELSE 0 END), 0)::int AS total_boxes,
          COALESCE(SUM(CASE WHEN sub.sub_unit IS NOT NULL AND sub.qty_per_box > 0 THEN (sub.qty % sub.qty_per_box) ELSE sub.qty END), 0)::int AS total_loose,
          COALESCE(SUM(sub.qty), 0)::int AS total_qty,
          -- Real unit labels only when the order is a single product; NULL ⇒ generic Box/Pcs.
          CASE WHEN COUNT(*) = 1 AND MIN(sub.sub_unit) IS NOT NULL AND MIN(sub.qty_per_box) > 0 THEN MIN(sub.unit) END AS box_label,
          CASE WHEN COUNT(*) = 1 THEN
            CASE WHEN MIN(sub.sub_unit) IS NOT NULL AND MIN(sub.qty_per_box) > 0 THEN MIN(sub.sub_unit) ELSE MIN(sub.unit) END
          END AS loose_label
        FROM (
          SELECT p.unit, p.qty_per_box, p.sub_unit, SUM(oi.quantity) AS qty
          FROM order_items oi
          JOIN products p ON p.id = oi.product_id
          WHERE oi.order_id = o.id${productParamIdx ? ` AND oi.product_id = $${productParamIdx}` : ''}
          GROUP BY oi.product_id, p.unit, p.qty_per_box, p.sub_unit
        ) sub
      ) q ON true
      ${whereClause}
      ORDER BY COALESCE(o.material_out_date, o.order_date) ${dir}, o.created_at ${dir}, o.invoice_number ${dir} NULLS LAST
      LIMIT $${params.length - 1} OFFSET $${params.length}
    `;

    const result = await pool.query(dataQuery, params);
    res.json({ data: result.rows, total, page: Number(page), limit: Number(limit) });
  } catch (err) {
    next(err);
  }
};

const getOrderById = async (req, res, next) => {
  try {
    const { id } = req.params;

    const orderResult = await pool.query(
      `SELECT o.*, c.customer_name, c.phone, c.email, c.address,
              u.name AS created_by_name
       FROM orders o
       JOIN customers c ON c.id = o.customer_id
       LEFT JOIN users u ON u.id = o.created_by
       WHERE o.id = $1`,
      [id]
    );

    if (orderResult.rows.length === 0) {
      return res.status(404).json({ error: 'Order not found' });
    }

    const order = orderResult.rows[0];

    const itemsResult = await pool.query(
      `SELECT oi.*, p.product_name, p.product_code, p.unit, p.sub_unit, p.qty_per_box, p.image_url
       FROM order_items oi
       JOIN products p ON p.id = oi.product_id
       WHERE oi.order_id = $1`,
      [id]
    );

    const movementsResult = await pool.query(
      `SELECT sm.*, ib.batch_number
       FROM stock_movements sm
       LEFT JOIN inventory_batches ib ON ib.id = sm.batch_id
       WHERE sm.reference_type = 'ORDER' AND sm.reference_id = $1`,
      [id]
    );

    // Merge order_items with the same product_id into single items
    const mergedItems = [];
    for (const item of itemsResult.rows) {
      const existing = mergedItems.find((m) => m.product_id === item.product_id);
      if (existing) {
        existing.quantity += item.quantity;
      } else {
        mergedItems.push({ ...item, quantity: item.quantity });
      }
    }

    // Build deductions from stock_movements, grouped by product_id
    // Each movement is unique, so no deduplication needed
    const movementsByProduct = {};
    for (const m of movementsResult.rows) {
      if (!movementsByProduct[m.product_id]) {
        movementsByProduct[m.product_id] = [];
      }
      movementsByProduct[m.product_id].push({
        batch_id: m.batch_id,
        batch_number: m.batch_number,
        quantity: m.quantity,
      });
    }

    const itemsWithDeductions = mergedItems.map((item) => ({
      ...item,
      deductions: movementsByProduct[item.product_id] || [],
    }));

    res.json({
      ...order,
      items: itemsWithDeductions,
    });
  } catch (err) {
    next(err);
  }
};

// PUT /api/orders/:id — update an order (reverse old deductions, apply new)
const updateOrder = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { customer_id, order_date, material_out_date, items, reference_number, party_name } = req.body;

    if (!customer_id) {
      return res.status(400).json({ error: 'customer_id is required' });
    }
    if (!material_out_date) {
      return res.status(400).json({ error: 'material_out_date is required' });
    }
    if (!items || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: 'items must be a non-empty array' });
    }

    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (!item.product_id) {
        return res.status(400).json({ error: `Row ${i + 1}: Product is required` });
      }
      if (!item.quantity || item.quantity <= 0) {
        return res.status(400).json({ error: `Row ${i + 1}: Quantity must be greater than 0` });
      }
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      // Check order exists
      const orderCheck = await client.query('SELECT * FROM orders WHERE id = $1 FOR UPDATE', [id]);
      if (orderCheck.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'Order not found' });
      }

      if (orderCheck.rows[0].status === 'expired') {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: 'Cannot edit an expired hold order' });
      }

      // 1. Reverse all existing stock deductions
      const oldMovements = await client.query(
        "SELECT * FROM stock_movements WHERE reference_type = 'ORDER' AND reference_id = $1 AND movement_type = 'OUT'",
        [id]
      );

      for (const mov of oldMovements.rows) {
        await client.query(
          'UPDATE inventory_batches SET quantity_remaining = quantity_remaining + $1 WHERE id = $2',
          [mov.quantity, mov.batch_id]
        );
      }

      // 2. Delete old order items and stock movements
      await client.query("DELETE FROM stock_movements WHERE reference_type = 'ORDER' AND reference_id = $1", [id]);
      await client.query('DELETE FROM order_items WHERE order_id = $1', [id]);

      // 3. Update order header
      await client.query(
        'UPDATE orders SET customer_id = $1, order_date = $2, material_out_date = $3, reference_number = $4, party_name = $5 WHERE id = $6',
        [customer_id, order_date || null, material_out_date, reference_number || null, party_name || null, id]
      );

      // 4. Re-create order items and deductions (same logic as createOrder)
      const deductionDetails = [];

      for (const item of items) {
        const qty = Number(item.quantity);

        await client.query(
          'INSERT INTO order_items (order_id, product_id, quantity) VALUES ($1, $2, $3)',
          [id, item.product_id, qty]
        );

        if (item.batch_id) {
          const batchResult = await client.query(
            `SELECT id, batch_number, quantity_remaining
             FROM inventory_batches
             WHERE id = $1 AND product_id = $2 AND quantity_remaining > 0
             FOR UPDATE`,
            [item.batch_id, item.product_id]
          );

          if (batchResult.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: `Batch not found or empty for product ${item.product_id}` });
          }

          const batch = batchResult.rows[0];
          if (batch.quantity_remaining < qty) {
            await client.query('ROLLBACK');
            return res.status(400).json({
              error: `Insufficient stock in batch ${batch.batch_number}. Available: ${batch.quantity_remaining}, Requested: ${qty}`,
            });
          }

          await client.query(
            'UPDATE inventory_batches SET quantity_remaining = quantity_remaining - $1 WHERE id = $2',
            [qty, batch.id]
          );

          await client.query(
            `INSERT INTO stock_movements (product_id, batch_id, quantity, movement_type, reference_type, reference_id)
             VALUES ($1, $2, $3, 'OUT', 'ORDER', $4)`,
            [item.product_id, batch.id, qty, id]
          );

          deductionDetails.push({
            product_id: item.product_id,
            quantity: qty,
            deductions: [{ batch_id: batch.id, batch_number: batch.batch_number, quantity_deducted: qty }],
          });
        } else {
          const batchesResult = await client.query(
            `SELECT id, batch_number, quantity_remaining
             FROM inventory_batches
             WHERE product_id = $1 AND quantity_remaining > 0
             ORDER BY received_date ASC, created_at ASC
             FOR UPDATE`,
            [item.product_id]
          );

          const totalAvailable = batchesResult.rows.reduce((sum, b) => sum + b.quantity_remaining, 0);
          if (totalAvailable < qty) {
            await client.query('ROLLBACK');
            return res.status(400).json({
              error: `Insufficient stock for product ${item.product_id}. Available: ${totalAvailable}, Requested: ${qty}`,
            });
          }

          let remaining = qty;
          const itemDeductions = [];

          for (const batch of batchesResult.rows) {
            if (remaining <= 0) break;

            const deduct = Math.min(remaining, batch.quantity_remaining);

            await client.query(
              'UPDATE inventory_batches SET quantity_remaining = quantity_remaining - $1 WHERE id = $2',
              [deduct, batch.id]
            );

            await client.query(
              `INSERT INTO stock_movements (product_id, batch_id, quantity, movement_type, reference_type, reference_id)
               VALUES ($1, $2, $3, 'OUT', 'ORDER', $4)`,
              [item.product_id, batch.id, deduct, id]
            );

            itemDeductions.push({
              batch_id: batch.id,
              batch_number: batch.batch_number,
              quantity_deducted: deduct,
            });

            remaining -= deduct;
          }

          deductionDetails.push({
            product_id: item.product_id,
            quantity: qty,
            deductions: itemDeductions,
          });
        }
      }

      await client.query('COMMIT');

      const updatedOrder = await pool.query('SELECT * FROM orders WHERE id = $1', [id]);
      res.json({ order: updatedOrder.rows[0], items: deductionDetails });
    } catch (txErr) {
      await client.query('ROLLBACK');
      throw txErr;
    } finally {
      client.release();
    }
  } catch (err) {
    next(err);
  }
};

// DELETE /api/orders/:id — delete an order and reverse stock movements
const deleteOrder = async (req, res, next) => {
  try {
    const { id } = req.params;

    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      // Check order exists
      const orderCheck = await client.query('SELECT * FROM orders WHERE id = $1 FOR UPDATE', [id]);
      if (orderCheck.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'Order not found' });
      }

      // 1. Get all OUT stock movements for this order
      const movements = await client.query(
        "SELECT * FROM stock_movements WHERE reference_type = 'ORDER' AND reference_id = $1 AND movement_type = 'OUT'",
        [id]
      );

      // 2. Reverse each movement — add quantity back to batch
      for (const mov of movements.rows) {
        await client.query(
          'UPDATE inventory_batches SET quantity_remaining = quantity_remaining + $1 WHERE id = $2',
          [mov.quantity, mov.batch_id]
        );
      }

      // 3. Delete all stock movements for this order
      await client.query("DELETE FROM stock_movements WHERE reference_type = 'ORDER' AND reference_id = $1", [id]);

      // 4. Delete all order items
      await client.query('DELETE FROM order_items WHERE order_id = $1', [id]);

      // 5. Delete the order
      await client.query('DELETE FROM orders WHERE id = $1', [id]);

      await client.query('COMMIT');
      res.json({ message: 'Order deleted successfully' });
    } catch (txErr) {
      await client.query('ROLLBACK');
      throw txErr;
    } finally {
      client.release();
    }
  } catch (err) {
    next(err);
  }
};

// POST /api/orders/:id/convert — convert a hold order to a completed MO
const convertToMO = async (req, res, next) => {
  try {
    const { id } = req.params;
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const orderCheck = await client.query('SELECT * FROM orders WHERE id = $1 FOR UPDATE', [id]);
      if (orderCheck.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'Order not found' });
      }
      const order = orderCheck.rows[0];
      if (order.status !== 'hold') {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: 'Only hold orders can be converted to MO' });
      }
      if (order.expires_at && new Date(order.expires_at) < new Date()) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: 'This hold order has expired' });
      }
      // Generate invoice number
      const seqResult = await client.query("SELECT nextval('orders_invoice_seq') AS num");
      const invoiceNumber = `MO-${String(parseInt(seqResult.rows[0].num)).padStart(4, '0')}`;
      const result = await client.query(
        "UPDATE orders SET invoice_number = $1, status = 'completed', expires_at = NULL WHERE id = $2 RETURNING *",
        [invoiceNumber, id]
      );
      await client.query('COMMIT');
      res.json({ order: result.rows[0] });
    } catch (txErr) {
      await client.query('ROLLBACK');
      throw txErr;
    } finally {
      client.release();
    }
  } catch (err) {
    next(err);
  }
};

// Background job — expire and clean up hold orders past their expires_at
const expireHolds = async () => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const expired = await client.query(
      "SELECT id FROM orders WHERE status = 'hold' AND expires_at IS NOT NULL AND expires_at < NOW()"
    );
    for (const row of expired.rows) {
      const movements = await client.query(
        "SELECT * FROM stock_movements WHERE reference_type = 'ORDER' AND reference_id = $1 AND movement_type = 'OUT'",
        [row.id]
      );
      for (const mov of movements.rows) {
        await client.query(
          'UPDATE inventory_batches SET quantity_remaining = quantity_remaining + $1 WHERE id = $2',
          [mov.quantity, mov.batch_id]
        );
      }
      await client.query("DELETE FROM stock_movements WHERE reference_type = 'ORDER' AND reference_id = $1", [row.id]);
      await client.query('DELETE FROM order_items WHERE order_id = $1', [row.id]);
      await client.query("DELETE FROM orders WHERE id = $1", [row.id]);
    }
    await client.query('COMMIT');
    if (expired.rows.length > 0) {
      console.log(`[expireHolds] Cleaned up ${expired.rows.length} expired hold order(s)`);
    }
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('[expireHolds] Error:', err.message);
  } finally {
    client.release();
  }
};

// PATCH /api/orders/:id/cancel — soft-delete a hold order: reverse stock, mark as cancelled
const cancelHold = async (req, res, next) => {
  try {
    const { id } = req.params;

    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      const orderCheck = await client.query('SELECT * FROM orders WHERE id = $1 FOR UPDATE', [id]);
      if (orderCheck.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: { message: 'Order not found' } });
      }
      const order = orderCheck.rows[0];
      if (order.status !== 'hold') {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: { message: 'Only hold orders can be cancelled this way' } });
      }

      // Reverse stock movements — add quantity back to each batch
      const movements = await client.query(
        "SELECT * FROM stock_movements WHERE reference_type = 'ORDER' AND reference_id = $1 AND movement_type = 'OUT'",
        [id]
      );
      for (const mov of movements.rows) {
        await client.query(
          'UPDATE inventory_batches SET quantity_remaining = quantity_remaining + $1 WHERE id = $2',
          [mov.quantity, mov.batch_id]
        );
      }

      // Remove stock movements and order items but keep the order record
      await client.query("DELETE FROM stock_movements WHERE reference_type = 'ORDER' AND reference_id = $1", [id]);
      await client.query('DELETE FROM order_items WHERE order_id = $1', [id]);

      // Mark order as cancelled (soft delete)
      const result = await client.query(
        "UPDATE orders SET status = 'cancelled', expires_at = NULL WHERE id = $1 RETURNING *",
        [id]
      );

      await client.query('COMMIT');
      res.json({ order: result.rows[0] });
    } catch (txErr) {
      await client.query('ROLLBACK');
      throw txErr;
    } finally {
      client.release();
    }
  } catch (err) {
    next(err);
  }
};

module.exports = { createOrder, getAllOrders, getOrderById, updateOrder, deleteOrder, convertToMO, expireHolds, cancelHold };
