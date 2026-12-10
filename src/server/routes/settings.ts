import { Router } from 'express';
import { getDb, runInTransaction } from '../db.ts';
import { requireAuth, requireOwner, type AuthedRequest } from '../security.ts';
import { logAudit } from '../helpers.ts';

const router = Router();

router.get('/notifications', requireAuth, (req: AuthedRequest, res) => {
  try {
    const db = getDb();
    const rows = db
      .prepare(`SELECT * FROM notifications WHERE shop_id = ? ORDER BY created_at DESC LIMIT 100`)
      .all(req.auth!.shopId) as Record<string, unknown>[];

    res.json({
      notifications: rows.map((r) => ({
        id: String(r.id),
        shopId: String(r.shop_id),
        eventType: String(r.event_type),
        title: String(r.title),
        message: String(r.message),
        severity: String(r.severity),
        isRead: Boolean(r.is_read),
        createdAt: String(r.created_at),
      })),
    });
  } catch (err) {
    console.error('Notifications error:', err);
    res.status(500).json({ error: 'Failed to load notifications.' });
  }
});

router.post('/notifications/:id/read', requireAuth, (req: AuthedRequest, res) => {
  const db = getDb();
  db.prepare(`UPDATE notifications SET is_read = 1 WHERE id = ? AND shop_id = ?`).run(
    req.params.id,
    req.auth!.shopId
  );
  res.json({ ok: true });
});

router.post('/notifications/read-all', requireAuth, (req: AuthedRequest, res) => {
  const db = getDb();
  db.prepare(`UPDATE notifications SET is_read = 1 WHERE shop_id = ?`).run(req.auth!.shopId);
  res.json({ ok: true });
});

router.put('/settings', requireAuth, requireOwner, (req: AuthedRequest, res) => {
  try {
    const auth = req.auth!;
    const {
      ownerName,
      shopName,
      address = '',
      phone = '',
      gstin = '',
      logoUrl,
      defaultGstRate = 5,
      gstEnabled = true,
      invoicePrefix = 'INV',
      invoiceFooter = 'Thank you for your business.',
      upiId = '',
      acceptedMethods = ['Cash', 'UPI', 'Card', 'Split Payment', 'Other'],
      sessionInactivityMinutes = 30,
      openingBalance = 0,
    } = req.body ?? {};

    if (!shopName?.trim()) {
      res.status(400).json({ error: 'Shop name is required.' });
      return;
    }

    const now = new Date().toISOString();
    runInTransaction((tx) => {
      if (ownerName?.trim()) {
        tx.prepare(`UPDATE users SET name = ? WHERE id = ?`).run(String(ownerName).trim(), auth.uid);
      }

      tx.prepare(
        `UPDATE shops SET name = ?, address = ?, phone = ?, gstin = ?, logo_url = COALESCE(?, logo_url) WHERE id = ?`
      ).run(
        String(shopName).trim(),
        String(address).trim(),
        String(phone).trim(),
        String(gstin).trim(),
        logoUrl !== undefined ? (logoUrl ? String(logoUrl) : null) : null,
        auth.shopId
      );

      if (logoUrl === null) {
        tx.prepare(`UPDATE shops SET logo_url = NULL WHERE id = ?`).run(auth.shopId);
      }

      tx.prepare(
        `UPDATE shop_settings SET
          default_gst_rate = ?, gst_enabled = ?, invoice_prefix = ?, invoice_footer = ?,
          upi_id = ?, accepted_methods_json = ?, session_inactivity_minutes = ?, opening_balance = ?, updated_at = ?
         WHERE shop_id = ?`
      ).run(
        Math.max(0, Number(defaultGstRate)),
        gstEnabled ? 1 : 0,
        String(invoicePrefix || 'INV').trim(),
        String(invoiceFooter || '').trim(),
        String(upiId || '').trim(),
        JSON.stringify(Array.isArray(acceptedMethods) ? acceptedMethods : ['Cash', 'UPI', 'Card', 'Split Payment', 'Other']),
        Math.max(5, Number(sessionInactivityMinutes || 30)),
        Number(openingBalance || 0),
        now,
        auth.shopId
      );

      logAudit(tx, {
        shopId: auth.shopId,
        actorId: auth.uid,
        actorRole: 'owner',
        actorName: auth.name,
        action: 'SETTINGS_UPDATED',
        entityType: 'shop_settings',
        entityId: auth.shopId,
      });
    });

    res.json({ ok: true });
  } catch (err) {
    console.error('Update settings error:', err);
    res.status(500).json({ error: 'Failed to update settings.' });
  }
});

// Full Shop Backup JSON
router.get('/backup', requireAuth, requireOwner, (req: AuthedRequest, res) => {
  try {
    const db = getDb();
    const shopId = req.auth!.shopId;
    const backup = {
      version: 1,
      exportedAt: new Date().toISOString(),
      shopId,
      shop: db.prepare('SELECT * FROM shops WHERE id = ?').get(shopId),
      settings: db.prepare('SELECT * FROM shop_settings WHERE shop_id = ?').get(shopId),
      categories: db.prepare('SELECT * FROM categories WHERE shop_id = ?').all(shopId),
      suppliers: db.prepare('SELECT * FROM suppliers WHERE shop_id = ?').all(shopId),
      products: db.prepare('SELECT * FROM products WHERE shop_id = ?').all(shopId),
      customers: db.prepare('SELECT * FROM customers WHERE shop_id = ?').all(shopId),
      expenses: db.prepare('SELECT * FROM expenses WHERE shop_id = ?').all(shopId),
      stock_movements: db.prepare('SELECT * FROM stock_movements WHERE shop_id = ?').all(shopId),
      transactions: db.prepare('SELECT * FROM transactions WHERE shop_id = ?').all(shopId),
    };
    res.json(backup);
  } catch (err) {
    console.error('Backup error:', err);
    res.status(500).json({ error: 'Failed to export backup.' });
  }
});

// Restore Shop Backup JSON
router.post('/restore', requireAuth, requireOwner, (req: AuthedRequest, res) => {
  try {
    const auth = req.auth!;
    const data = req.body;
    if (!data || data.version !== 1) {
      res.status(400).json({ error: 'Invalid SmartStock backup file.' });
      return;
    }

    runInTransaction((tx) => {
      const clearTables = [
        'notifications',
        'stock_movements',
        'transactions',
        'expenses',
        'products',
        'customers',
        'suppliers',
        'categories',
      ];
      for (const tbl of clearTables) {
        tx.prepare(`DELETE FROM ${tbl} WHERE shop_id = ?`).run(auth.shopId);
      }

      if (Array.isArray(data.categories)) {
        for (const c of data.categories) {
          tx.prepare(`INSERT OR IGNORE INTO categories (id, shop_id, name, created_at) VALUES (?, ?, ?, ?)`).run(
            String(c.id),
            auth.shopId,
            String(c.name),
            String(c.created_at)
          );
        }
      }

      if (Array.isArray(data.suppliers)) {
        for (const s of data.suppliers) {
          tx.prepare(
            `INSERT INTO suppliers (id, shop_id, name, phone, email, address, total_purchases, amount_paid, pending_amount, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).run(
            String(s.id),
            auth.shopId,
            String(s.name),
            String(s.phone || ''),
            String(s.email || ''),
            String(s.address || ''),
            Number(s.total_purchases || 0),
            Number(s.amount_paid || 0),
            Number(s.pending_amount || 0),
            String(s.created_at),
            String(s.updated_at || s.created_at)
          );
        }
      }

      if (Array.isArray(data.products)) {
        for (const p of data.products) {
          tx.prepare(
            `INSERT INTO products (
              id, shop_id, name, sku, barcode, category, image_url, purchase_price, selling_price,
              gst_rate, available_quantity, min_stock_level, expiry_date, supplier_id, stock_status, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).run(
            String(p.id),
            auth.shopId,
            String(p.name),
            String(p.sku),
            String(p.barcode || ''),
            String(p.category || 'General'),
            p.image_url ? String(p.image_url) : null,
            Number(p.purchase_price || 0),
            Number(p.selling_price || 0),
            Number(p.gst_rate || 5),
            Number(p.available_quantity || 0),
            Number(p.min_stock_level || 10),
            p.expiry_date ? String(p.expiry_date) : null,
            p.supplier_id ? String(p.supplier_id) : null,
            String(p.stock_status || 'In Stock'),
            String(p.created_at),
            String(p.updated_at || p.created_at)
          );
        }
      }

      if (Array.isArray(data.customers)) {
        for (const c of data.customers) {
          tx.prepare(
            `INSERT INTO customers (id, shop_id, name, phone, address, total_purchases, amount_paid, pending_amount, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).run(
            String(c.id),
            auth.shopId,
            String(c.name),
            String(c.phone || ''),
            String(c.address || ''),
            Number(c.total_purchases || 0),
            Number(c.amount_paid || 0),
            Number(c.pending_amount || 0),
            String(c.created_at),
            String(c.updated_at || c.created_at)
          );
        }
      }

      if (Array.isArray(data.expenses)) {
        for (const e of data.expenses) {
          tx.prepare(
            `INSERT INTO expenses (id, shop_id, expense_date, category, amount, payment_method, description, receipt_url, actor_name, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).run(
            String(e.id),
            auth.shopId,
            String(e.expense_date),
            String(e.category),
            Number(e.amount),
            String(e.payment_method),
            String(e.description || ''),
            e.receipt_url ? String(e.receipt_url) : null,
            String(e.actor_name || auth.name),
            String(e.created_at),
            String(e.updated_at || e.created_at)
          );
        }
      }
    });

    res.json({ ok: true });
  } catch (err) {
    console.error('Restore error:', err);
    res.status(500).json({ error: 'Failed to restore backup.' });
  }
});

// Reset Workspace (clears business data while preserving Owner & Shop)
router.post('/reset-workspace', requireAuth, requireOwner, (req: AuthedRequest, res) => {
  try {
    const auth = req.auth!;
    runInTransaction((tx) => {
      tx.prepare(`DELETE FROM refund_items`).run();
    });
  } catch {
    // ignore non-existent optional table
  }

  try {
    const auth = req.auth!;
    runInTransaction((tx) => {
      const orderedTables = [
        'refunds',
        'returns',
        'payments',
        'invoice_items',
        'invoices',
        'supplier_payments',
        'purchase_items',
        'purchases',
        'stock_movements',
        'transactions',
        'expenses',
        'products',
        'customers',
        'suppliers',
        'categories',
        'notifications',
        'employee_activity_logs',
        'employee_sessions',
        'audit_logs',
      ];
      for (const tbl of orderedTables) {
        if (tbl === 'invoice_items') {
          tx.prepare(`DELETE FROM invoice_items WHERE invoice_id IN (SELECT id FROM invoices WHERE shop_id = ?)`).run(auth.shopId);
        } else if (tbl === 'purchase_items') {
          tx.prepare(`DELETE FROM purchase_items WHERE purchase_id IN (SELECT id FROM purchases WHERE shop_id = ?)`).run(auth.shopId);
        } else {
          tx.prepare(`DELETE FROM ${tbl} WHERE shop_id = ?`).run(auth.shopId);
        }
      }
      logAudit(tx, {
        shopId: auth.shopId,
        actorId: auth.uid,
        actorRole: 'owner',
        actorName: auth.name,
        action: 'WORKSPACE_RESET',
        entityType: 'shop',
        entityId: auth.shopId,
      });
    });

    res.json({ ok: true });
  } catch (err) {
    console.error('Reset workspace error:', err);
    res.status(500).json({ error: 'Failed to reset workspace.' });
  }
});

export default router;
