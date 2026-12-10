import { Router } from 'express';
import { getDb, runInTransaction } from '../db.ts';
import { generateId, requireAuth, requirePermission, type AuthedRequest } from '../security.ts';
import {
  checkAndNotifyProductStock,
  createNotification,
  logAudit,
  logEmployeeActivity,
} from '../helpers.ts';
import { computeStockStatus } from '../../utils/calculations.ts';
import type { Product } from '../../types/smartstock.ts';

const router = Router();

function mapProductRow(r: Record<string, unknown>): Product {
  const qty = Number(r.available_quantity ?? 0);
  const min = Number(r.min_stock_level ?? 10);
  return {
    id: String(r.id),
    shopId: String(r.shop_id),
    name: String(r.name),
    sku: String(r.sku),
    barcode: String(r.barcode || ''),
    category: String(r.category || 'General'),
    imageUrl: r.image_url ? String(r.image_url) : null,
    purchasePrice: Number(r.purchase_price ?? 0),
    sellingPrice: Number(r.selling_price ?? 0),
    gstRate: Number(r.gst_rate ?? 5),
    availableQuantity: qty,
    minStockLevel: min,
    expiryDate: r.expiry_date ? String(r.expiry_date) : null,
    supplierId: r.supplier_id ? String(r.supplier_id) : null,
    supplierName: r.supplier_name ? String(r.supplier_name) : null,
    stockStatus: computeStockStatus(qty, min),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

router.get('/products', requireAuth, requirePermission('can_view_inventory'), (req: AuthedRequest, res) => {
  try {
    const db = getDb();
    const shopId = req.auth!.shopId;
    const q = String(req.query.q || '').trim().toLowerCase();
    const category = String(req.query.category || '').trim();
    const status = String(req.query.status || '').trim();
    const sortBy = String(req.query.sortBy || 'updated_at');
    const sortDir = String(req.query.sortDir || 'desc').toUpperCase() === 'ASC' ? 'ASC' : 'DESC';
    const page = Math.max(1, Number(req.query.page || 1));
    const limit = Math.min(200, Math.max(1, Number(req.query.limit || 50)));

    const allowedSort: Record<string, string> = {
      name: 'p.name',
      sku: 'p.sku',
      sellingPrice: 'p.selling_price',
      purchasePrice: 'p.purchase_price',
      availableQuantity: 'p.available_quantity',
      expiryDate: 'p.expiry_date',
      updated_at: 'p.updated_at',
    };
    const orderCol = allowedSort[sortBy] || 'p.updated_at';

    const whereClauses: string[] = ['p.shop_id = ?'];
    const params: (string | number)[] = [shopId];

    if (q) {
      whereClauses.push(
        '(LOWER(p.id) LIKE ? OR LOWER(p.name) LIKE ? OR LOWER(p.sku) LIKE ? OR LOWER(p.barcode) LIKE ?)'
      );
      const pattern = `%${q}%`;
      params.push(pattern, pattern, pattern, pattern);
    }
    if (category && category !== 'All') {
      whereClauses.push('p.category = ?');
      params.push(category);
    }
    if (status && status !== 'All') {
      whereClauses.push('p.stock_status = ?');
      params.push(status);
    }

    const whereSql = whereClauses.join(' AND ');
    const countRow = db
      .prepare(`SELECT COUNT(*) as total FROM products p WHERE ${whereSql}`)
      .get(...params) as { total: number };

    const offset = (page - 1) * limit;
    const rows = db
      .prepare(
        `SELECT p.*, s.name as supplier_name
         FROM products p
         LEFT JOIN suppliers s ON p.supplier_id = s.id
         WHERE ${whereSql}
         ORDER BY ${orderCol} ${sortDir}
         LIMIT ? OFFSET ?`
      )
      .all(...params, limit, offset) as Record<string, unknown>[];

    const categories = db
      .prepare('SELECT DISTINCT category FROM products WHERE shop_id = ? ORDER BY category ASC')
      .all(shopId)
      .map((r) => String((r as { category: string }).category));

    res.json({
      products: rows.map(mapProductRow),
      total: Number(countRow?.total ?? 0),
      page,
      limit,
      categories,
    });
  } catch (err) {
    console.error('List products error:', err);
    res.status(500).json({ error: 'Failed to load products.' });
  }
});

router.post('/products', requireAuth, requirePermission('can_edit_inventory'), (req: AuthedRequest, res) => {
  try {
    const auth = req.auth!;
    const {
      name,
      sku,
      barcode = '',
      category = 'General',
      imageUrl = null,
      purchasePrice,
      sellingPrice,
      gstRate = 5,
      availableQuantity = 0,
      minStockLevel = 10,
      expiryDate = null,
      supplierId = null,
    } = req.body ?? {};

    if (!name?.trim()) {
      res.status(400).json({ error: 'Product name is required.' });
      return;
    }

    const pPrice = Number(purchasePrice ?? 0);
    const sPrice = Number(sellingPrice ?? 0);
    const qty = Number(availableQuantity ?? 0);
    const minLevel = Number(minStockLevel ?? 10);
    const gst = Number(gstRate ?? 5);

    if (pPrice < 0 || sPrice < 0 || qty < 0 || minLevel < 0 || gst < 0) {
      res.status(400).json({ error: 'Prices, quantity, and GST cannot be negative.' });
      return;
    }

    const cleanSku = String(sku || `SKU-${Date.now().toString(36).toUpperCase()}`).trim();
    const cleanCat = String(category || 'General').trim() || 'General';
    const productId = generateId('prd');
    const now = new Date().toISOString();
    const stockStatus = computeStockStatus(qty, minLevel);

    const created = runInTransaction((tx) => {
      const dupSku = tx
        .prepare('SELECT id FROM products WHERE shop_id = ? AND UPPER(sku) = UPPER(?)')
        .get(auth.shopId, cleanSku);
      if (dupSku) {
        throw new Error('DUPLICATE_SKU');
      }

      tx.prepare(
        `INSERT OR IGNORE INTO categories (id, shop_id, name, created_at) VALUES (?, ?, ?, ?)`
      ).run(generateId('cat'), auth.shopId, cleanCat, now);

      tx.prepare(
        `INSERT INTO products (
          id, shop_id, name, sku, barcode, category, image_url,
          purchase_price, selling_price, gst_rate, available_quantity, min_stock_level,
          expiry_date, supplier_id, stock_status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        productId,
        auth.shopId,
        String(name).trim(),
        cleanSku,
        String(barcode).trim(),
        cleanCat,
        imageUrl ? String(imageUrl) : null,
        pPrice,
        sPrice,
        gst,
        qty,
        minLevel,
        expiryDate ? String(expiryDate) : null,
        supplierId ? String(supplierId) : null,
        stockStatus,
        now,
        now
      );

      if (qty > 0) {
        tx.prepare(
          `INSERT INTO stock_movements (
            id, shop_id, product_id, movement_type, quantity_change, previous_quantity, new_quantity,
            reason, actor_name, actor_id, created_at
          ) VALUES (?, ?, ?, 'initial', ?, 0, ?, 'Initial inventory entry', ?, ?, ?)`
        ).run(generateId('mov'), auth.shopId, productId, qty, qty, auth.name, auth.uid, now);
      }

      checkAndNotifyProductStock(tx, auth.shopId, String(name).trim(), qty, minLevel, expiryDate);

      if (auth.role === 'employee') {
        logEmployeeActivity(tx, {
          shopId: auth.shopId,
          employeeId: auth.uid,
          action: 'PRODUCT_CREATE',
          description: `Added product ${String(name).trim()} (${cleanSku}) with qty ${qty}.`,
        });
      }

      logAudit(tx, {
        shopId: auth.shopId,
        actorId: auth.uid,
        actorRole: auth.role,
        actorName: auth.name,
        action: 'PRODUCT_CREATE',
        entityType: 'product',
        entityId: productId,
      });

      const row = tx
        .prepare(
          `SELECT p.*, s.name as supplier_name FROM products p LEFT JOIN suppliers s ON p.supplier_id = s.id WHERE p.id = ?`
        )
        .get(productId) as Record<string, unknown>;
      return mapProductRow(row);
    });

    res.status(201).json({ product: created });
  } catch (err) {
    if (err instanceof Error && err.message === 'DUPLICATE_SKU') {
      res.status(409).json({ error: 'A product with this SKU already exists in your shop.' });
      return;
    }
    console.error('Create product error:', err);
    res.status(500).json({ error: 'Failed to create product.' });
  }
});

router.put('/products/:id', requireAuth, requirePermission('can_edit_inventory'), (req: AuthedRequest, res) => {
  try {
    const auth = req.auth!;
    const productId = req.params.id;
    const {
      name,
      sku,
      barcode = '',
      category = 'General',
      imageUrl = null,
      purchasePrice,
      sellingPrice,
      gstRate = 5,
      availableQuantity,
      minStockLevel = 10,
      expiryDate = null,
      supplierId = null,
    } = req.body ?? {};

    if (!name?.trim() || !sku?.trim()) {
      res.status(400).json({ error: 'Product name and SKU are required.' });
      return;
    }

    const updated = runInTransaction((tx) => {
      const existing = tx
        .prepare('SELECT * FROM products WHERE id = ? AND shop_id = ?')
        .get(productId, auth.shopId) as Record<string, unknown> | undefined;

      if (!existing) {
        throw new Error('NOT_FOUND');
      }

      const prevQty = Number(existing.available_quantity);
      const nextQty = availableQuantity !== undefined ? Number(availableQuantity) : prevQty;
      const pPrice = Number(purchasePrice ?? existing.purchase_price);
      const sPrice = Number(sellingPrice ?? existing.selling_price);
      const minLevel = Number(minStockLevel ?? existing.min_stock_level);
      const gst = Number(gstRate ?? existing.gst_rate);

      if (nextQty < 0 || pPrice < 0 || sPrice < 0 || minLevel < 0 || gst < 0) {
        throw new Error('NEGATIVE_VALUE');
      }

      const dupSku = tx
        .prepare('SELECT id FROM products WHERE shop_id = ? AND UPPER(sku) = UPPER(?) AND id != ?')
        .get(auth.shopId, String(sku).trim(), productId);
      if (dupSku) {
        throw new Error('DUPLICATE_SKU');
      }

      const now = new Date().toISOString();
      const stockStatus = computeStockStatus(nextQty, minLevel);
      const cleanCat = String(category || 'General').trim() || 'General';

      tx.prepare(
        `INSERT OR IGNORE INTO categories (id, shop_id, name, created_at) VALUES (?, ?, ?, ?)`
      ).run(generateId('cat'), auth.shopId, cleanCat, now);

      tx.prepare(
        `UPDATE products SET
          name = ?, sku = ?, barcode = ?, category = ?, image_url = ?,
          purchase_price = ?, selling_price = ?, gst_rate = ?, available_quantity = ?,
          min_stock_level = ?, expiry_date = ?, supplier_id = ?, stock_status = ?, updated_at = ?
         WHERE id = ? AND shop_id = ?`
      ).run(
        String(name).trim(),
        String(sku).trim(),
        String(barcode).trim(),
        cleanCat,
        imageUrl ? String(imageUrl) : null,
        pPrice,
        sPrice,
        gst,
        nextQty,
        minLevel,
        expiryDate ? String(expiryDate) : null,
        supplierId ? String(supplierId) : null,
        stockStatus,
        now,
        productId,
        auth.shopId
      );

      if (nextQty !== prevQty) {
        const delta = nextQty - prevQty;
        tx.prepare(
          `INSERT INTO stock_movements (
            id, shop_id, product_id, movement_type, quantity_change, previous_quantity, new_quantity,
            reason, actor_name, actor_id, created_at
          ) VALUES (?, ?, ?, 'adjustment', ?, ?, ?, 'Product edit stock update', ?, ?, ?)`
        ).run(generateId('mov'), auth.shopId, productId, delta, prevQty, nextQty, auth.name, auth.uid, now);
      }

      checkAndNotifyProductStock(tx, auth.shopId, String(name).trim(), nextQty, minLevel, expiryDate);

      logAudit(tx, {
        shopId: auth.shopId,
        actorId: auth.uid,
        actorRole: auth.role,
        actorName: auth.name,
        action: 'PRODUCT_UPDATE',
        entityType: 'product',
        entityId: productId,
      });

      const row = tx
        .prepare(
          `SELECT p.*, s.name as supplier_name FROM products p LEFT JOIN suppliers s ON p.supplier_id = s.id WHERE p.id = ?`
        )
        .get(productId) as Record<string, unknown>;
      return mapProductRow(row);
    });

    res.json({ product: updated });
  } catch (err) {
    if (err instanceof Error) {
      if (err.message === 'NOT_FOUND') {
        res.status(404).json({ error: 'Product not found.' });
        return;
      }
      if (err.message === 'NEGATIVE_VALUE') {
        res.status(400).json({ error: 'Quantity, price, and threshold values cannot be negative.' });
        return;
      }
      if (err.message === 'DUPLICATE_SKU') {
        res.status(409).json({ error: 'Another product already uses this SKU.' });
        return;
      }
    }
    console.error('Update product error:', err);
    res.status(500).json({ error: 'Failed to update product.' });
  }
});

router.delete('/products/:id', requireAuth, requirePermission('can_edit_inventory'), (req: AuthedRequest, res) => {
  try {
    const auth = req.auth!;
    const db = getDb();
    const productId = req.params.id;
    const usedInInvoice = db
      .prepare('SELECT id FROM invoice_items WHERE product_id = ? LIMIT 1')
      .get(productId);
    const usedInPurchase = db
      .prepare('SELECT id FROM purchase_items WHERE product_id = ? LIMIT 1')
      .get(productId);

    if (usedInInvoice || usedInPurchase) {
      res.status(409).json({
        error: 'Cannot delete a product linked to existing invoices or purchase records. Set its stock to 0 instead.',
      });
      return;
    }

    const info = db.prepare('DELETE FROM products WHERE id = ? AND shop_id = ?').run(productId, auth.shopId);
    if (info.changes === 0) {
      res.status(404).json({ error: 'Product not found.' });
      return;
    }
    res.json({ ok: true });
  } catch (err) {
    console.error('Delete product error:', err);
    res.status(500).json({ error: 'Failed to delete product.' });
  }
});

// Stock Adjustment & Restocking
router.post('/products/:id/adjust', requireAuth, requirePermission('can_edit_inventory'), (req: AuthedRequest, res) => {
  try {
    const auth = req.auth!;
    const productId = req.params.id;
    const { delta, reason = 'Manual stock adjustment', type = 'adjustment' } = req.body ?? {};
    const qtyDelta = Number(delta);

    if (!Number.isFinite(qtyDelta) || qtyDelta === 0) {
      res.status(400).json({ error: 'A non-zero stock quantity change is required.' });
      return;
    }

    const updated = runInTransaction((tx) => {
      const existing = tx
        .prepare('SELECT * FROM products WHERE id = ? AND shop_id = ?')
        .get(productId, auth.shopId) as Record<string, unknown> | undefined;

      if (!existing) throw new Error('NOT_FOUND');

      const prevQty = Number(existing.available_quantity);
      const nextQty = prevQty + qtyDelta;
      if (nextQty < 0) throw new Error('NEGATIVE_STOCK');

      const minLevel = Number(existing.min_stock_level);
      const nextStatus = computeStockStatus(nextQty, minLevel);
      const now = new Date().toISOString();

      tx.prepare(
        `UPDATE products SET available_quantity = ?, stock_status = ?, updated_at = ? WHERE id = ? AND shop_id = ?`
      ).run(nextQty, nextStatus, now, productId, auth.shopId);

      const movType = type === 'purchase' || qtyDelta > 0 ? (type === 'purchase' ? 'purchase' : 'adjustment') : 'adjustment';
      tx.prepare(
        `INSERT INTO stock_movements (
          id, shop_id, product_id, movement_type, quantity_change, previous_quantity, new_quantity,
          reason, actor_name, actor_id, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        generateId('mov'),
        auth.shopId,
        productId,
        movType,
        qtyDelta,
        prevQty,
        nextQty,
        String(reason).trim() || 'Stock adjustment',
        auth.name,
        auth.uid,
        now
      );

      if (qtyDelta <= -10) {
        createNotification(tx, {
          shopId: auth.shopId,
          eventType: 'Unusual Stock Adjustments',
          title: `Large Stock Reduction: ${existing.name}`,
          message: `${auth.name} reduced stock of ${existing.name} by ${Math.abs(qtyDelta)} units (${reason}).`,
          severity: 'warning',
        });
      }

      checkAndNotifyProductStock(tx, auth.shopId, String(existing.name), nextQty, minLevel, existing.expiry_date ? String(existing.expiry_date) : null);

      const row = tx
        .prepare(
          `SELECT p.*, s.name as supplier_name FROM products p LEFT JOIN suppliers s ON p.supplier_id = s.id WHERE p.id = ?`
        )
        .get(productId) as Record<string, unknown>;
      return mapProductRow(row);
    });

    res.json({ product: updated });
  } catch (err) {
    if (err instanceof Error) {
      if (err.message === 'NOT_FOUND') {
        res.status(404).json({ error: 'Product not found.' });
        return;
      }
      if (err.message === 'NEGATIVE_STOCK') {
        res.status(400).json({ error: 'Adjustment denied: resulting stock quantity cannot be negative.' });
        return;
      }
    }
    console.error('Stock adjust error:', err);
    res.status(500).json({ error: 'Failed to adjust stock.' });
  }
});

router.get('/movements', requireAuth, requirePermission('can_view_inventory'), (req: AuthedRequest, res) => {
  try {
    const db = getDb();
    const shopId = req.auth!.shopId;
    const productId = String(req.query.productId || '').trim();
    const params: string[] = [shopId];
    let filterSql = 'm.shop_id = ?';
    if (productId) {
      filterSql += ' AND m.product_id = ?';
      params.push(productId);
    }

    const rows = db
      .prepare(
        `SELECT m.*, p.name as product_name, p.sku
         FROM stock_movements m
         JOIN products p ON m.product_id = p.id
         WHERE ${filterSql}
         ORDER BY m.created_at DESC
         LIMIT 250`
      )
      .all(...params) as Record<string, unknown>[];

    res.json({
      movements: rows.map((r) => ({
        id: String(r.id),
        shopId: String(r.shop_id),
        productId: String(r.product_id),
        productName: String(r.product_name),
        sku: String(r.sku),
        movementType: String(r.movement_type),
        quantityChange: Number(r.quantity_change),
        previousQuantity: Number(r.previous_quantity),
        newQuantity: Number(r.new_quantity),
        referenceId: r.reference_id ? String(r.reference_id) : null,
        reason: String(r.reason || ''),
        actorName: String(r.actor_name),
        actorId: String(r.actor_id),
        createdAt: String(r.created_at),
      })),
    });
  } catch (err) {
    console.error('Movements error:', err);
    res.status(500).json({ error: 'Failed to load stock movements.' });
  }
});

router.post('/import', requireAuth, requirePermission('can_edit_inventory'), (req: AuthedRequest, res) => {
  try {
    const auth = req.auth!;
    const items = Array.isArray(req.body?.items) ? req.body.items : [];
    if (items.length === 0) {
      res.status(400).json({ error: 'No products provided for import.' });
      return;
    }

    const importedCount = runInTransaction((tx) => {
      let count = 0;
      const now = new Date().toISOString();
      for (const raw of items) {
        const name = String(raw.name || raw.Name || '').trim();
        if (!name) continue;
        const sku = String(raw.sku || raw.SKU || `SKU-${generateId('imp').slice(-6).toUpperCase()}`).trim();
        const barcode = String(raw.barcode || raw.Barcode || '').trim();
        const category = String(raw.category || raw.Category || 'General').trim() || 'General';
        const purchasePrice = Math.max(0, Number(raw.purchasePrice ?? raw['Purchase Price'] ?? 0));
        const sellingPrice = Math.max(0, Number(raw.sellingPrice ?? raw['Selling Price'] ?? 0));
        const gstRate = Math.max(0, Number(raw.gstRate ?? raw.GST ?? 5));
        const availableQuantity = Math.max(0, Number(raw.availableQuantity ?? raw.Quantity ?? 0));
        const minStockLevel = Math.max(0, Number(raw.minStockLevel ?? raw['Min Stock'] ?? 10));
        const expiryDate = raw.expiryDate || raw['Expiry Date'] || null;

        const existing = tx
          .prepare('SELECT id FROM products WHERE shop_id = ? AND UPPER(sku) = UPPER(?)')
          .get(auth.shopId, sku);
        if (existing) continue;

        const productId = generateId('prd');
        const stockStatus = computeStockStatus(availableQuantity, minStockLevel);

        tx.prepare(`INSERT OR IGNORE INTO categories (id, shop_id, name, created_at) VALUES (?, ?, ?, ?)`).run(
          generateId('cat'),
          auth.shopId,
          category,
          now
        );

        tx.prepare(
          `INSERT INTO products (
            id, shop_id, name, sku, barcode, category, purchase_price, selling_price, gst_rate,
            available_quantity, min_stock_level, expiry_date, stock_status, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          productId,
          auth.shopId,
          name,
          sku,
          barcode,
          category,
          purchasePrice,
          sellingPrice,
          gstRate,
          availableQuantity,
          minStockLevel,
          expiryDate ? String(expiryDate) : null,
          stockStatus,
          now,
          now
        );

        if (availableQuantity > 0) {
          tx.prepare(
            `INSERT INTO stock_movements (
              id, shop_id, product_id, movement_type, quantity_change, previous_quantity, new_quantity,
              reason, actor_name, actor_id, created_at
            ) VALUES (?, ?, ?, 'initial', ?, 0, ?, 'Bulk product import', ?, ?, ?)`
          ).run(generateId('mov'), auth.shopId, productId, availableQuantity, availableQuantity, auth.name, auth.uid, now);
        }
        count++;
      }
      return count;
    });

    res.json({ importedCount });
  } catch (err) {
    console.error('Import products error:', err);
    res.status(500).json({ error: 'Failed to import products.' });
  }
});

export default router;
