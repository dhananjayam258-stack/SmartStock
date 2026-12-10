import { Router } from 'express';
import { getDb, runInTransaction } from '../db.ts';
import { generateId, requireAuth, requireOwner, type AuthedRequest } from '../security.ts';
import { checkAndNotifyProductStock, createNotification, insertTransaction } from '../helpers.ts';
import { computeStockStatus, round2 } from '../../utils/calculations.ts';
import type { Purchase, Supplier } from '../../types/smartstock.ts';

const router = Router();

function mapSupplier(r: Record<string, unknown>): Supplier {
  return {
    id: String(r.id),
    shopId: String(r.shop_id),
    name: String(r.name),
    phone: String(r.phone || ''),
    email: String(r.email || ''),
    address: String(r.address || ''),
    totalPurchases: Number(r.total_purchases ?? 0),
    amountPaid: Number(r.amount_paid ?? 0),
    pendingAmount: Number(r.pending_amount ?? 0),
    createdAt: String(r.created_at),
  };
}

router.get('/suppliers', requireAuth, (req: AuthedRequest, res) => {
  try {
    const db = getDb();
    const rows = db
      .prepare('SELECT * FROM suppliers WHERE shop_id = ? ORDER BY created_at DESC')
      .all(req.auth!.shopId) as Record<string, unknown>[];
    res.json({ suppliers: rows.map(mapSupplier) });
  } catch (err) {
    console.error('List suppliers error:', err);
    res.status(500).json({ error: 'Failed to load suppliers.' });
  }
});

router.post('/suppliers', requireAuth, requireOwner, (req: AuthedRequest, res) => {
  try {
    const auth = req.auth!;
    const { name, phone = '', email = '', address = '' } = req.body ?? {};
    if (!name?.trim()) {
      res.status(400).json({ error: 'Supplier name is required.' });
      return;
    }
    const db = getDb();
    const id = generateId('sup');
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO suppliers (id, shop_id, name, phone, email, address, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(id, auth.shopId, String(name).trim(), String(phone).trim(), String(email).trim(), String(address).trim(), now, now);

    const row = db.prepare('SELECT * FROM suppliers WHERE id = ?').get(id) as Record<string, unknown>;
    res.status(201).json({ supplier: mapSupplier(row) });
  } catch (err) {
    console.error('Create supplier error:', err);
    res.status(500).json({ error: 'Failed to create supplier.' });
  }
});

router.put('/suppliers/:id', requireAuth, requireOwner, (req: AuthedRequest, res) => {
  try {
    const auth = req.auth!;
    const { name, phone = '', email = '', address = '' } = req.body ?? {};
    if (!name?.trim()) {
      res.status(400).json({ error: 'Supplier name is required.' });
      return;
    }
    const db = getDb();
    const now = new Date().toISOString();
    const info = db
      .prepare(
        `UPDATE suppliers SET name = ?, phone = ?, email = ?, address = ?, updated_at = ? WHERE id = ? AND shop_id = ?`
      )
      .run(String(name).trim(), String(phone).trim(), String(email).trim(), String(address).trim(), now, req.params.id, auth.shopId);

    if (info.changes === 0) {
      res.status(404).json({ error: 'Supplier not found.' });
      return;
    }
    const row = db.prepare('SELECT * FROM suppliers WHERE id = ?').get(req.params.id) as Record<string, unknown>;
    res.json({ supplier: mapSupplier(row) });
  } catch (err) {
    console.error('Update supplier error:', err);
    res.status(500).json({ error: 'Failed to update supplier.' });
  }
});

router.get('/suppliers/:id/history', requireAuth, requireOwner, (req: AuthedRequest, res) => {
  try {
    const auth = req.auth!;
    const db = getDb();
    const supplier = db
      .prepare('SELECT * FROM suppliers WHERE id = ? AND shop_id = ?')
      .get(req.params.id, auth.shopId) as Record<string, unknown> | undefined;
    if (!supplier) {
      res.status(404).json({ error: 'Supplier not found.' });
      return;
    }

    const purchases = db
      .prepare('SELECT * FROM purchases WHERE supplier_id = ? AND shop_id = ? ORDER BY purchase_date DESC, created_at DESC')
      .all(req.params.id, auth.shopId);
    const payments = db
      .prepare('SELECT * FROM supplier_payments WHERE supplier_id = ? AND shop_id = ? ORDER BY payment_date DESC, created_at DESC')
      .all(req.params.id, auth.shopId);

    res.json({ supplier: mapSupplier(supplier), purchases, payments });
  } catch (err) {
    console.error('Supplier history error:', err);
    res.status(500).json({ error: 'Failed to load supplier history.' });
  }
});

router.post('/suppliers/:id/payments', requireAuth, requireOwner, (req: AuthedRequest, res) => {
  try {
    const auth = req.auth!;
    const supplierId = req.params.id;
    const { amount, paymentMethod = 'Cash', notes = '', paymentDate } = req.body ?? {};
    const payAmt = round2(Number(amount));

    if (!Number.isFinite(payAmt) || payAmt <= 0) {
      res.status(400).json({ error: 'Payment amount must be greater than zero.' });
      return;
    }

    const updated = runInTransaction((tx) => {
      const sup = tx
        .prepare('SELECT * FROM suppliers WHERE id = ? AND shop_id = ?')
        .get(supplierId, auth.shopId) as Record<string, unknown> | undefined;
      if (!sup) throw new Error('NOT_FOUND');

      const pending = Number(sup.pending_amount ?? 0);
      if (payAmt > pending + 0.01) {
        throw new Error(`EXCEEDS_PENDING:${pending.toFixed(2)}`);
      }
      const applied = Math.min(pending, payAmt);
      const now = new Date().toISOString();
      const payDate = paymentDate ? String(paymentDate) : now.slice(0, 10);

      tx.prepare(
        `UPDATE suppliers
         SET amount_paid = ROUND(amount_paid + ?, 2),
             pending_amount = MAX(0, ROUND(pending_amount - ?, 2)),
             updated_at = ?
         WHERE id = ?`
      ).run(applied, applied, now, supplierId);

      // Apply to pending purchase invoices sequentially
      let rem = applied;
      const pendingPurchases = tx
        .prepare(
          `SELECT id, pending_amount FROM purchases WHERE supplier_id = ? AND shop_id = ? AND pending_amount > 0 ORDER BY purchase_date ASC, created_at ASC`
        )
        .all(supplierId, auth.shopId) as { id: string; pending_amount: number }[];
      for (const p of pendingPurchases) {
        if (rem <= 0) break;
        const settle = round2(Math.min(rem, Number(p.pending_amount)));
        tx.prepare(
          `UPDATE purchases
           SET amount_paid = ROUND(amount_paid + ?, 2),
               pending_amount = MAX(0, ROUND(pending_amount - ?, 2))
           WHERE id = ?`
        ).run(settle, settle, p.id);
        rem = round2(rem - settle);
      }

      const spId = generateId('spy');
      tx.prepare(
        `INSERT INTO supplier_payments (id, shop_id, supplier_id, amount, payment_method, notes, payment_date, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(spId, auth.shopId, supplierId, applied, String(paymentMethod), String(notes), payDate, now);

      insertTransaction(tx, {
        shopId: auth.shopId,
        isoTimestamp: now,
        type: 'Supplier Payments',
        partyName: String(sup.name),
        paymentMethod: String(paymentMethod),
        amount: applied,
        status: 'completed',
        description: `Paid supplier ${sup.name}${notes ? `: ${notes}` : ''}`,
        referenceId: spId,
      });

      const fresh = tx.prepare('SELECT * FROM suppliers WHERE id = ?').get(supplierId) as Record<string, unknown>;
      return mapSupplier(fresh);
    });

    res.json({ supplier: updated });
  } catch (err) {
    if (err instanceof Error) {
      if (err.message === 'NOT_FOUND') {
        res.status(404).json({ error: 'Supplier not found.' });
        return;
      }
      if (err.message.startsWith('EXCEEDS_PENDING:')) {
        const [, max] = err.message.split(':');
        res.status(400).json({ error: `Payment exceeds supplier pending balance (₹${max}).` });
        return;
      }
    }
    console.error('Supplier payment error:', err);
    res.status(500).json({ error: 'Failed to record supplier payment.' });
  }
});

router.get('/purchases', requireAuth, requireOwner, (req: AuthedRequest, res) => {
  try {
    const db = getDb();
    const rows = db
      .prepare(
        `SELECT p.*, s.name as supplier_name
         FROM purchases p
         JOIN suppliers s ON p.supplier_id = s.id
         WHERE p.shop_id = ?
         ORDER BY p.purchase_date DESC, p.created_at DESC
         LIMIT 200`
      )
      .all(req.auth!.shopId) as Record<string, unknown>[];

    const purchases: Purchase[] = rows.map((r) => {
      const items = db
        .prepare('SELECT * FROM purchase_items WHERE purchase_id = ?')
        .all(String(r.id)) as Record<string, unknown>[];
      return {
        id: String(r.id),
        shopId: String(r.shop_id),
        supplierId: String(r.supplier_id),
        supplierName: String(r.supplier_name),
        invoiceNumber: String(r.invoice_number),
        totalAmount: Number(r.total_amount),
        amountPaid: Number(r.amount_paid),
        pendingAmount: Number(r.pending_amount),
        paymentMethod: String(r.payment_method) as Purchase['paymentMethod'],
        purchaseDate: String(r.purchase_date),
        notes: String(r.notes || ''),
        items: items.map((it) => ({
          id: String(it.id),
          productId: String(it.product_id),
          productName: String(it.product_name),
          quantity: Number(it.quantity),
          purchasePrice: Number(it.purchase_price),
          lineTotal: Number(it.line_total),
        })),
        createdAt: String(r.created_at),
      };
    });

    res.json({ purchases });
  } catch (err) {
    console.error('List purchases error:', err);
    res.status(500).json({ error: 'Failed to load purchases.' });
  }
});

// Record Purchase & Automatically Add Stock to Inventory
router.post('/purchases', requireAuth, requireOwner, (req: AuthedRequest, res) => {
  try {
    const auth = req.auth!;
    const {
      supplierId,
      invoiceNumber,
      items = [],
      amountPaid = 0,
      paymentMethod = 'Cash',
      purchaseDate,
      notes = '',
    } = req.body ?? {};

    if (!supplierId || !Array.isArray(items) || items.length === 0) {
      res.status(400).json({ error: 'Select a supplier and add at least one purchased product.' });
      return;
    }

    const purchaseId = runInTransaction((tx) => {
      const sup = tx
        .prepare('SELECT * FROM suppliers WHERE id = ? AND shop_id = ?')
        .get(String(supplierId), auth.shopId) as Record<string, unknown> | undefined;
      if (!sup) throw new Error('SUPPLIER_NOT_FOUND');

      let totalAmount = 0;
      const computedItems: {
        productId: string;
        productName: string;
        quantity: number;
        purchasePrice: number;
        lineTotal: number;
      }[] = [];

      for (const raw of items) {
        const pid = String(raw.productId || '');
        const qty = Number(raw.quantity);
        const unitCost = round2(Number(raw.purchasePrice));
        if (!pid || !Number.isFinite(qty) || qty <= 0 || unitCost < 0) {
          throw new Error('INVALID_PURCHASE_ITEM');
        }
        const prod = tx
          .prepare('SELECT * FROM products WHERE id = ? AND shop_id = ?')
          .get(pid, auth.shopId) as Record<string, unknown> | undefined;
        if (!prod) throw new Error('PRODUCT_NOT_FOUND');

        const lineTotal = round2(qty * unitCost);
        totalAmount = round2(totalAmount + lineTotal);
        computedItems.push({
          productId: pid,
          productName: String(prod.name),
          quantity: qty,
          purchasePrice: unitCost,
          lineTotal,
        });
      }

      const paid = Math.min(totalAmount, Math.max(0, round2(Number(amountPaid))));
      const pending = round2(totalAmount - paid);
      const now = new Date().toISOString();
      const purDate = purchaseDate ? String(purchaseDate) : now.slice(0, 10);
      const purInv = String(invoiceNumber || `PUR-${Date.now().toString().slice(-6)}`).trim();
      const pid = generateId('pur');

      tx.prepare(
        `INSERT INTO purchases (
          id, shop_id, supplier_id, invoice_number, total_amount, amount_paid, pending_amount,
          payment_method, purchase_date, notes, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(pid, auth.shopId, String(supplierId), purInv, totalAmount, paid, pending, String(paymentMethod), purDate, String(notes), now);

      for (const it of computedItems) {
        tx.prepare(
          `INSERT INTO purchase_items (id, purchase_id, product_id, product_name, quantity, purchase_price, line_total)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        ).run(generateId('pit'), pid, it.productId, it.productName, it.quantity, it.purchasePrice, it.lineTotal);

        const prod = tx.prepare('SELECT * FROM products WHERE id = ?').get(it.productId) as Record<string, unknown>;
        const prevQty = Number(prod.available_quantity);
        const nextQty = round2(prevQty + it.quantity);
        const nextStatus = computeStockStatus(nextQty, Number(prod.min_stock_level));

        tx.prepare(
          `UPDATE products
           SET available_quantity = ?, purchase_price = ?, stock_status = ?, supplier_id = COALESCE(supplier_id, ?), updated_at = ?
           WHERE id = ?`
        ).run(nextQty, it.purchasePrice, nextStatus, String(supplierId), now, it.productId);

        tx.prepare(
          `INSERT INTO stock_movements (
            id, shop_id, product_id, movement_type, quantity_change, previous_quantity, new_quantity,
            reference_id, reason, actor_name, actor_id, created_at
          ) VALUES (?, ?, ?, 'purchase', ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          generateId('mov'),
          auth.shopId,
          it.productId,
          it.quantity,
          prevQty,
          nextQty,
          pid,
          `Purchase ${purInv} from ${sup.name}`,
          auth.name,
          auth.uid,
          now
        );

        checkAndNotifyProductStock(
          tx,
          auth.shopId,
          it.productName,
          nextQty,
          Number(prod.min_stock_level),
          prod.expiry_date ? String(prod.expiry_date) : null
        );
      }

      tx.prepare(
        `UPDATE suppliers
         SET total_purchases = ROUND(total_purchases + ?, 2),
             amount_paid = ROUND(amount_paid + ?, 2),
             pending_amount = ROUND(pending_amount + ?, 2),
             updated_at = ?
         WHERE id = ?`
      ).run(totalAmount, paid, pending, now, String(supplierId));

      if (paid > 0) {
        tx.prepare(
          `INSERT INTO supplier_payments (id, shop_id, supplier_id, purchase_id, amount, payment_method, notes, payment_date, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(generateId('spy'), auth.shopId, String(supplierId), pid, paid, String(paymentMethod), `Payment on purchase ${purInv}`, purDate, now);
      }

      if (pending > 0) {
        createNotification(tx, {
          shopId: auth.shopId,
          eventType: 'Pending Supplier Payments',
          title: `Supplier Payable: ${sup.name}`,
          message: `Purchase ${purInv} added ₹${pending.toFixed(2)} payable to ${sup.name}.`,
          severity: 'warning',
        });
      }

      insertTransaction(tx, {
        shopId: auth.shopId,
        isoTimestamp: now,
        type: 'Purchases',
        invoiceNumber: purInv,
        partyName: String(sup.name),
        paymentMethod: String(paymentMethod),
        amount: totalAmount,
        status: pending > 0 ? 'pending' : 'completed',
        description: `Stock purchase ${purInv} (${computedItems.length} item${computedItems.length > 1 ? 's' : ''})`,
        referenceId: pid,
      });

      return pid;
    });

    res.status(201).json({ id: purchaseId });
  } catch (err) {
    if (err instanceof Error) {
      if (err.message === 'SUPPLIER_NOT_FOUND' || err.message === 'PRODUCT_NOT_FOUND') {
        res.status(404).json({ error: 'Supplier or product not found.' });
        return;
      }
      if (err.message === 'INVALID_PURCHASE_ITEM') {
        res.status(400).json({ error: 'Purchase quantities must be > 0 and prices >= 0.' });
        return;
      }
    }
    console.error('Create purchase error:', err);
    res.status(500).json({ error: 'Failed to record purchase.' });
  }
});

export default router;
