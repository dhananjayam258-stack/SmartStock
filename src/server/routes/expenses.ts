import { Router } from 'express';
import { getDb, runInTransaction } from '../db.ts';
import { generateId, requireAuth, requireOwner, type AuthedRequest } from '../security.ts';
import { insertTransaction, logAudit } from '../helpers.ts';
import { round2 } from '../../utils/calculations.ts';
import type { Expense, ExpenseCategory, PaymentMethod } from '../../types/smartstock.ts';

const router = Router();

function mapExpense(r: Record<string, unknown>): Expense {
  return {
    id: String(r.id),
    shopId: String(r.shop_id),
    expenseDate: String(r.expense_date),
    category: String(r.category) as ExpenseCategory,
    amount: Number(r.amount),
    paymentMethod: String(r.payment_method) as PaymentMethod,
    description: String(r.description || ''),
    receiptUrl: r.receipt_url ? String(r.receipt_url) : null,
    actorName: String(r.actor_name),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

router.get('/', requireAuth, requireOwner, (req: AuthedRequest, res) => {
  try {
    const auth = req.auth!;
    const db = getDb();
    const q = String(req.query.q || '').trim().toLowerCase();
    const category = String(req.query.category || '').trim();
    const from = String(req.query.from || '').trim();
    const to = String(req.query.to || '').trim();

    const where = ['shop_id = ?'];
    const params: string[] = [auth.shopId];

    if (q) {
      where.push('(LOWER(description) LIKE ? OR LOWER(category) LIKE ? OR LOWER(id) LIKE ?)');
      params.push(`%${q}%`, `%${q}%`, `%${q}%`);
    }
    if (category && category !== 'All') {
      where.push('category = ?');
      params.push(category);
    }
    if (from) {
      where.push('expense_date >= ?');
      params.push(from);
    }
    if (to) {
      where.push('expense_date <= ?');
      params.push(to);
    }

    const rows = db
      .prepare(`SELECT * FROM expenses WHERE ${where.join(' AND ')} ORDER BY expense_date DESC, created_at DESC`)
      .all(...params) as Record<string, unknown>[];

    res.json({ expenses: rows.map(mapExpense) });
  } catch (err) {
    console.error('List expenses error:', err);
    res.status(500).json({ error: 'Failed to load expenses.' });
  }
});

router.post('/', requireAuth, requireOwner, (req: AuthedRequest, res) => {
  try {
    const auth = req.auth!;
    const {
      expenseDate,
      category = 'Other',
      amount,
      paymentMethod = 'Cash',
      description = '',
      receiptUrl = null,
    } = req.body ?? {};

    const cleanAmt = round2(Number(amount));
    if (!Number.isFinite(cleanAmt) || cleanAmt <= 0) {
      res.status(400).json({ error: 'Expense amount must be greater than zero.' });
      return;
    }

    const now = new Date().toISOString();
    const expDate = expenseDate ? String(expenseDate) : now.slice(0, 10);
    const id = generateId('exp');

    const created = runInTransaction((tx) => {
      tx.prepare(
        `INSERT INTO expenses (
          id, shop_id, expense_date, category, amount, payment_method, description, receipt_url, actor_name, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        id,
        auth.shopId,
        expDate,
        String(category),
        cleanAmt,
        String(paymentMethod),
        String(description).trim(),
        receiptUrl ? String(receiptUrl) : null,
        auth.name,
        now,
        now
      );

      insertTransaction(tx, {
        shopId: auth.shopId,
        isoTimestamp: now,
        type: 'Expenses',
        partyName: String(category),
        paymentMethod: String(paymentMethod),
        amount: cleanAmt,
        status: 'completed',
        description: String(description).trim() || `${category} expense`,
        referenceId: id,
      });

      const row = tx.prepare('SELECT * FROM expenses WHERE id = ?').get(id) as Record<string, unknown>;
      return mapExpense(row);
    });

    res.status(201).json({ expense: created });
  } catch (err) {
    console.error('Create expense error:', err);
    res.status(500).json({ error: 'Failed to record expense.' });
  }
});

router.put('/:id', requireAuth, requireOwner, (req: AuthedRequest, res) => {
  try {
    const auth = req.auth!;
    const expenseId = req.params.id;
    const { expenseDate, category, amount, paymentMethod, description = '', receiptUrl = null } = req.body ?? {};
    const cleanAmt = round2(Number(amount));

    if (!Number.isFinite(cleanAmt) || cleanAmt <= 0) {
      res.status(400).json({ error: 'Expense amount must be greater than zero.' });
      return;
    }

    const updated = runInTransaction((tx) => {
      const existing = tx
        .prepare('SELECT * FROM expenses WHERE id = ? AND shop_id = ?')
        .get(expenseId, auth.shopId) as Record<string, unknown> | undefined;
      if (!existing) throw new Error('NOT_FOUND');

      const now = new Date().toISOString();
      const prevAmt = Number(existing.amount);
      tx.prepare(
        `UPDATE expenses
         SET expense_date = ?, category = ?, amount = ?, payment_method = ?, description = ?, receipt_url = ?, updated_at = ?
         WHERE id = ? AND shop_id = ?`
      ).run(
        expenseDate ? String(expenseDate) : String(existing.expense_date),
        String(category || existing.category),
        cleanAmt,
        String(paymentMethod || existing.payment_method),
        String(description).trim(),
        receiptUrl !== undefined
          ? receiptUrl
            ? String(receiptUrl)
            : null
          : existing.receipt_url
          ? String(existing.receipt_url)
          : null,
        now,
        expenseId,
        auth.shopId
      );

      // Update or log correction on transaction without erasing financial history
      tx.prepare(
        `UPDATE transactions
         SET amount = ?, payment_method = ?, party_name = ?, description = ?, status = 'corrected', correction_reason = ?
         WHERE reference_id = ? AND type = 'Expenses'`
      ).run(
        cleanAmt,
        String(paymentMethod || existing.payment_method),
        String(category || existing.category),
        String(description).trim() || `${category} expense`,
        `Updated from ₹${prevAmt.toFixed(2)} to ₹${cleanAmt.toFixed(2)}`,
        expenseId
      );

      logAudit(tx, {
        shopId: auth.shopId,
        actorId: auth.uid,
        actorRole: 'owner',
        actorName: auth.name,
        action: 'EXPENSE_UPDATED',
        entityType: 'expense',
        entityId: expenseId,
        details: { previousAmount: prevAmt, newAmount: cleanAmt },
      });

      const row = tx.prepare('SELECT * FROM expenses WHERE id = ?').get(expenseId) as Record<string, unknown>;
      return mapExpense(row);
    });

    res.json({ expense: updated });
  } catch (err) {
    if (err instanceof Error && err.message === 'NOT_FOUND') {
      res.status(404).json({ error: 'Expense not found.' });
      return;
    }
    console.error('Update expense error:', err);
    res.status(500).json({ error: 'Failed to update expense.' });
  }
});

export default router;
