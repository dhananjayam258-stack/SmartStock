import { Router } from 'express';
import { getDb, runInTransaction } from '../db.ts';
import { generateId, requireAuth, requirePermission, type AuthedRequest } from '../security.ts';
import { insertTransaction, logEmployeeActivity } from '../helpers.ts';
import { round2 } from '../../utils/calculations.ts';
import type { Customer } from '../../types/smartstock.ts';

const router = Router();

function mapCustomer(r: Record<string, unknown>): Customer {
  return {
    id: String(r.id),
    shopId: String(r.shop_id),
    name: String(r.name),
    phone: String(r.phone || ''),
    address: String(r.address || ''),
    totalPurchases: Number(r.total_purchases ?? 0),
    amountPaid: Number(r.amount_paid ?? 0),
    pendingAmount: Number(r.pending_amount ?? 0),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

router.get('/', requireAuth, (req: AuthedRequest, res) => {
  try {
    const auth = req.auth!;
    if (auth.role === 'employee' && !auth.permissions.can_manage_customers && !auth.permissions.can_bill) {
      res.status(403).json({ error: 'Permission denied to view customers.' });
      return;
    }

    const db = getDb();
    const q = String(req.query.q || '').trim().toLowerCase();
    const where = ['shop_id = ?'];
    const params: string[] = [auth.shopId];

    if (q) {
      where.push('(LOWER(name) LIKE ? OR LOWER(phone) LIKE ? OR LOWER(id) LIKE ?)');
      params.push(`%${q}%`, `%${q}%`, `%${q}%`);
    }

    const rows = db
      .prepare(`SELECT * FROM customers WHERE ${where.join(' AND ')} ORDER BY updated_at DESC`)
      .all(...params) as Record<string, unknown>[];

    res.json({ customers: rows.map(mapCustomer) });
  } catch (err) {
    console.error('List customers error:', err);
    res.status(500).json({ error: 'Failed to load customers.' });
  }
});

router.post('/', requireAuth, requirePermission('can_manage_customers'), (req: AuthedRequest, res) => {
  try {
    const auth = req.auth!;
    const { name, phone = '', address = '' } = req.body ?? {};
    if (!name?.trim()) {
      res.status(400).json({ error: 'Customer name is required.' });
      return;
    }

    const db = getDb();
    const id = generateId('cus');
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO customers (id, shop_id, name, phone, address, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(id, auth.shopId, String(name).trim(), String(phone).trim(), String(address).trim(), now, now);

    const row = db.prepare('SELECT * FROM customers WHERE id = ?').get(id) as Record<string, unknown>;
    res.status(201).json({ customer: mapCustomer(row) });
  } catch (err) {
    console.error('Create customer error:', err);
    res.status(500).json({ error: 'Failed to create customer.' });
  }
});

router.put('/:id', requireAuth, requirePermission('can_manage_customers'), (req: AuthedRequest, res) => {
  try {
    const auth = req.auth!;
    const { name, phone = '', address = '' } = req.body ?? {};
    if (!name?.trim()) {
      res.status(400).json({ error: 'Customer name is required.' });
      return;
    }
    const db = getDb();
    const now = new Date().toISOString();
    const info = db
      .prepare(
        `UPDATE customers SET name = ?, phone = ?, address = ?, updated_at = ? WHERE id = ? AND shop_id = ?`
      )
      .run(String(name).trim(), String(phone).trim(), String(address).trim(), now, req.params.id, auth.shopId);

    if (info.changes === 0) {
      res.status(404).json({ error: 'Customer not found.' });
      return;
    }

    const row = db.prepare('SELECT * FROM customers WHERE id = ?').get(req.params.id) as Record<string, unknown>;
    res.json({ customer: mapCustomer(row) });
  } catch (err) {
    console.error('Update customer error:', err);
    res.status(500).json({ error: 'Failed to update customer.' });
  }
});

router.get('/:id/history', requireAuth, requirePermission('can_manage_customers'), (req: AuthedRequest, res) => {
  try {
    const auth = req.auth!;
    const db = getDb();
    const cust = db
      .prepare('SELECT * FROM customers WHERE id = ? AND shop_id = ?')
      .get(req.params.id, auth.shopId) as Record<string, unknown> | undefined;
    if (!cust) {
      res.status(404).json({ error: 'Customer not found.' });
      return;
    }

    const invoices = db
      .prepare('SELECT * FROM invoices WHERE customer_id = ? AND shop_id = ? ORDER BY created_at DESC')
      .all(req.params.id, auth.shopId);

    const payments = db
      .prepare('SELECT * FROM payments WHERE customer_id = ? AND shop_id = ? ORDER BY created_at DESC')
      .all(req.params.id, auth.shopId);

    const refunds = db
      .prepare('SELECT * FROM refunds WHERE customer_id = ? AND shop_id = ? ORDER BY created_at DESC')
      .all(req.params.id, auth.shopId);

    res.json({
      customer: mapCustomer(cust),
      invoices,
      payments,
      refunds,
    });
  } catch (err) {
    console.error('Customer history error:', err);
    res.status(500).json({ error: 'Failed to load customer statement.' });
  }
});

// Record pending credit payment collection
router.post('/:id/payments', requireAuth, requirePermission('can_record_payments'), (req: AuthedRequest, res) => {
  try {
    const auth = req.auth!;
    const customerId = req.params.id;
    const { amount, paymentMethod = 'Cash', notes = '' } = req.body ?? {};
    const payAmt = round2(Number(amount));

    if (!Number.isFinite(payAmt) || payAmt <= 0) {
      res.status(400).json({ error: 'Payment amount must be greater than zero.' });
      return;
    }

    const updated = runInTransaction((tx) => {
      const cust = tx
        .prepare('SELECT * FROM customers WHERE id = ? AND shop_id = ?')
        .get(customerId, auth.shopId) as Record<string, unknown> | undefined;
      if (!cust) throw new Error('NOT_FOUND');

      const pending = Number(cust.pending_amount ?? 0);
      if (payAmt > pending + 0.01) {
        throw new Error(`EXCEEDS_PENDING:${pending.toFixed(2)}`);
      }

      const applied = Math.min(pending, payAmt);
      const now = new Date().toISOString();

      tx.prepare(
        `UPDATE customers
         SET amount_paid = ROUND(amount_paid + ?, 2),
             pending_amount = MAX(0, ROUND(pending_amount - ?, 2)),
             updated_at = ?
         WHERE id = ?`
      ).run(applied, applied, now, customerId);

      // Settle pending balances across oldest pending invoices sequentially
      let rem = applied;
      const pendingInvs = tx
        .prepare(
          `SELECT id, pending_balance, amount_received FROM invoices
           WHERE customer_id = ? AND shop_id = ? AND pending_balance > 0 AND status != 'cancelled'
           ORDER BY created_at ASC`
        )
        .all(customerId, auth.shopId) as { id: string; pending_balance: number; amount_received: number }[];

      for (const inv of pendingInvs) {
        if (rem <= 0) break;
        const settle = round2(Math.min(rem, Number(inv.pending_balance)));
        tx.prepare(
          `UPDATE invoices
           SET amount_received = ROUND(amount_received + ?, 2),
               pending_balance = MAX(0, ROUND(pending_balance - ?, 2))
           WHERE id = ?`
        ).run(settle, settle, inv.id);
        rem = round2(rem - settle);
      }

      const paymentId = generateId('pay');
      tx.prepare(
        `INSERT INTO payments (id, shop_id, customer_id, payment_method, amount, reference, actor_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        paymentId,
        auth.shopId,
        customerId,
        String(paymentMethod),
        applied,
        String(notes || 'Credit collection'),
        auth.uid,
        now
      );

      insertTransaction(tx, {
        shopId: auth.shopId,
        isoTimestamp: now,
        type: 'Customer Payments',
        partyName: String(cust.name),
        employeeId: auth.role === 'employee' ? auth.uid : null,
        employeeCode: auth.role === 'employee' ? auth.employeeCode || 'EMP' : 'OWNER',
        paymentMethod: String(paymentMethod),
        amount: applied,
        status: 'completed',
        description: `Collected pending payment from ${cust.name}${notes ? `: ${notes}` : ''}`,
        referenceId: paymentId,
      });

      if (auth.role === 'employee') {
        logEmployeeActivity(tx, {
          shopId: auth.shopId,
          employeeId: auth.uid,
          action: 'CUSTOMER_PAYMENT',
          description: `Collected ₹${applied.toFixed(2)} (${paymentMethod}) from ${cust.name}.`,
        });
      }

      const fresh = tx.prepare('SELECT * FROM customers WHERE id = ?').get(customerId) as Record<string, unknown>;
      return mapCustomer(fresh);
    });

    res.json({ customer: updated });
  } catch (err) {
    if (err instanceof Error) {
      if (err.message === 'NOT_FOUND') {
        res.status(404).json({ error: 'Customer not found.' });
        return;
      }
      if (err.message.startsWith('EXCEEDS_PENDING:')) {
        const [, max] = err.message.split(':');
        res.status(400).json({ error: `Payment exceeds pending customer balance (₹${max}).` });
        return;
      }
    }
    console.error('Collect customer payment error:', err);
    res.status(500).json({ error: 'Failed to record customer payment.' });
  }
});

export default router;
