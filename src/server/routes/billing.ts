import { Router } from 'express';
import { getDb, runInTransaction } from '../db.ts';
import { generateId, requireAuth, requirePermission, type AuthedRequest } from '../security.ts';
import {
  checkAndNotifyProductStock,
  createNotification,
  insertTransaction,
  logAudit,
  logEmployeeActivity,
} from '../helpers.ts';
import {
  allocatePayment,
  computeInvoiceTotals,
  computeStockStatus,
  round2,
} from '../../utils/calculations.ts';
import type { Invoice, PaymentMethod, PaymentPart } from '../../types/smartstock.ts';

const router = Router();

function fetchFullInvoice(shopId: string, invoiceId: string): Invoice | null {
  const db = getDb();
  const inv = db
    .prepare('SELECT * FROM invoices WHERE id = ? AND shop_id = ?')
    .get(invoiceId, shopId) as Record<string, unknown> | undefined;
  if (!inv) return null;

  const items = db
    .prepare('SELECT * FROM invoice_items WHERE invoice_id = ?')
    .all(invoiceId) as Record<string, unknown>[];

  return {
    id: String(inv.id),
    shopId: String(inv.shop_id),
    invoiceNumber: String(inv.invoice_number),
    customerId: inv.customer_id ? String(inv.customer_id) : null,
    customerName: String(inv.customer_name || 'Walk-in Customer'),
    customerPhone: String(inv.customer_phone || ''),
    employeeId: inv.employee_id ? String(inv.employee_id) : null,
    employeeCode: String(inv.employee_code || 'OWNER'),
    employeeName: String(inv.employee_name || 'Owner'),
    subtotal: Number(inv.subtotal),
    discountAmount: Number(inv.discount_amount),
    netSalesExclGst: Number(inv.net_sales_excl_gst),
    gstAmount: Number(inv.gst_amount),
    grandTotal: Number(inv.grand_total),
    amountReceived: Number(inv.amount_received),
    pendingBalance: Number(inv.pending_balance),
    changeDue: Number(inv.change_due),
    paymentMethod: String(inv.payment_method) as PaymentMethod,
    paymentParts: JSON.parse(String(inv.payment_parts_json || '[]')),
    status: String(inv.status) as Invoice['status'],
    cancellationReason: inv.cancellation_reason ? String(inv.cancellation_reason) : null,
    items: items.map((it) => ({
      id: String(it.id),
      productId: String(it.product_id),
      productName: String(it.product_name),
      sku: String(it.sku),
      quantity: Number(it.quantity),
      returnedQuantity: Number(it.returned_quantity ?? 0),
      unitPrice: Number(it.unit_price),
      costPrice: Number(it.cost_price),
      discountAmount: Number(it.discount_amount),
      gstRate: Number(it.gst_rate),
      gstAmount: Number(it.gst_amount),
      lineTotal: Number(it.line_total),
    })),
    createdAt: String(inv.created_at),
  };
}

router.get('/', requireAuth, (req: AuthedRequest, res) => {
  try {
    const auth = req.auth!;
    if (auth.role === 'employee' && !auth.permissions.can_view_own_sales && !auth.permissions.can_bill && !auth.permissions.can_view_reports) {
      res.status(403).json({ error: 'Permission denied to view invoices.' });
      return;
    }

    const db = getDb();
    const limit = Math.min(200, Math.max(1, Number(req.query.limit || 50)));
    const q = String(req.query.q || '').trim().toLowerCase();

    const whereClauses = ['shop_id = ?'];
    const params: (string | number)[] = [auth.shopId];

    // Enforce employee data isolation: employees without full reports only see their own bills
    if (auth.role === 'employee' && !auth.permissions.can_view_reports) {
      whereClauses.push('employee_id = ?');
      params.push(auth.uid);
    }

    if (q) {
      whereClauses.push('(LOWER(invoice_number) LIKE ? OR LOWER(customer_name) LIKE ?)');
      params.push(`%${q}%`, `%${q}%`);
    }

    const rows = db
      .prepare(`SELECT id FROM invoices WHERE ${whereClauses.join(' AND ')} ORDER BY created_at DESC LIMIT ?`)
      .all(...params, limit) as { id: string }[];

    const invoices = rows.map((r) => fetchFullInvoice(auth.shopId, r.id)).filter(Boolean);
    res.json({ invoices });
  } catch (err) {
    console.error('List invoices error:', err);
    res.status(500).json({ error: 'Failed to load invoices.' });
  }
});

router.get('/:id', requireAuth, (req: AuthedRequest, res) => {
  const auth = req.auth!;
  const invoice = fetchFullInvoice(auth.shopId, req.params.id);
  if (!invoice) {
    res.status(404).json({ error: 'Invoice not found.' });
    return;
  }
  if (auth.role === 'employee' && !auth.permissions.can_view_reports && invoice.employeeId !== auth.uid) {
    res.status(403).json({ error: 'You may only view your own invoices.' });
    return;
  }
  res.json({ invoice });
});

// ATOMIC POS BILLING & STOCK SYNCHRONIZATION
router.post('/', requireAuth, requirePermission('can_bill'), (req: AuthedRequest, res) => {
  try {
    const auth = req.auth!;
    const {
      items = [],
      billDiscount = 0,
      customerId = null,
      paymentMethod = 'Cash',
      amountReceived,
      splitParts = [],
      idempotencyKey,
    } = req.body ?? {};

    if (!Array.isArray(items) || items.length === 0) {
      res.status(400).json({ error: 'Add at least one product to generate an invoice.' });
      return;
    }

    const createdInvoice = runInTransaction((tx) => {
      // Prevent duplicate submissions if idempotency key provided
      if (idempotencyKey) {
        const dup = tx
          .prepare('SELECT id FROM audit_logs WHERE shop_id = ? AND action = ? AND entity_id = ?')
          .get(auth.shopId, 'INVOICE_IDEMPOTENCY', String(idempotencyKey));
        if (dup) throw new Error('DUPLICATE_INVOICE');
      }

      // Aggregate requested quantity per productId to guarantee negative-stock check across split lines
      const requestedQtyMap = new Map<string, number>();
      for (const line of items) {
        const pid = String(line.productId || '');
        const qty = Number(line.quantity);
        if (!pid || !Number.isFinite(qty) || qty <= 0) {
          throw new Error('INVALID_QUANTITY');
        }
        requestedQtyMap.set(pid, (requestedQtyMap.get(pid) ?? 0) + qty);
      }

      const productCache = new Map<string, Record<string, unknown>>();
      for (const [pid, totalRequested] of requestedQtyMap.entries()) {
        const prod = tx
          .prepare('SELECT * FROM products WHERE id = ? AND shop_id = ?')
          .get(pid, auth.shopId) as Record<string, unknown> | undefined;
        if (!prod) throw new Error(`PRODUCT_NOT_FOUND:${pid}`);

        const available = Number(prod.available_quantity);
        if (totalRequested > available) {
          throw new Error(`INSUFFICIENT_STOCK:${prod.name}:${available}:${totalRequested}`);
        }
        productCache.set(pid, prod);
      }

      const settings = tx
        .prepare('SELECT gst_enabled, invoice_prefix FROM shop_settings WHERE shop_id = ?')
        .get(auth.shopId) as { gst_enabled: number; invoice_prefix: string } | undefined;

      const gstEnabled = Boolean(settings?.gst_enabled ?? 1);
      const prefix = settings?.invoice_prefix || 'INV';

      const billLines = items.map((line: { productId: string; quantity: number; discountAmount?: number; unitPrice?: number }) => {
        const prod = productCache.get(String(line.productId))!;
        return {
          productId: String(line.productId),
          quantity: Number(line.quantity),
          unitPrice: line.unitPrice !== undefined ? Math.max(0, Number(line.unitPrice)) : Number(prod.selling_price),
          costPrice: Number(prod.purchase_price),
          discountAmount: Number(line.discountAmount ?? 0),
          gstRate: Number(prod.gst_rate ?? 0),
        };
      });

      const totals = computeInvoiceTotals(billLines, Number(billDiscount ?? 0), gstEnabled);
      const method = paymentMethod as PaymentMethod;
      const effectiveReceivedInput =
        amountReceived !== undefined && amountReceived !== null ? Number(amountReceived) : totals.grandTotal;

      const paymentAlloc = allocatePayment(
        totals.grandTotal,
        method,
        effectiveReceivedInput,
        (Array.isArray(splitParts) ? splitParts : []) as PaymentPart[]
      );

      // Walk-in customers cannot have unpaid credit balance without selecting a customer record
      let custName = 'Walk-in Customer';
      let custPhone = '';
      if (customerId) {
        const cust = tx
          .prepare('SELECT id, name, phone FROM customers WHERE id = ? AND shop_id = ?')
          .get(String(customerId), auth.shopId) as { id: string; name: string; phone: string } | undefined;
        if (!cust) throw new Error('CUSTOMER_NOT_FOUND');
        custName = cust.name;
        custPhone = cust.phone;
      } else if (paymentAlloc.pendingBalance > 0.01) {
        throw new Error('CREDIT_REQUIRES_CUSTOMER');
      }

      const countRow = tx
        .prepare('SELECT COUNT(*) as cnt FROM invoices WHERE shop_id = ?')
        .get(auth.shopId) as { cnt: number };
      const seq = Number(countRow?.cnt ?? 0) + 1;
      const invoiceNumber = `${prefix}-${String(seq).padStart(5, '0')}`;
      const invoiceId = generateId('inv');
      const now = new Date().toISOString();

      tx.prepare(
        `INSERT INTO invoices (
          id, shop_id, invoice_number, customer_id, customer_name, customer_phone,
          employee_id, employee_code, employee_name, subtotal, discount_amount,
          net_sales_excl_gst, gst_amount, cogs, grand_total, amount_received,
          pending_balance, change_due, payment_method, payment_parts_json, status, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'completed', ?)`
      ).run(
        invoiceId,
        auth.shopId,
        invoiceNumber,
        customerId ? String(customerId) : null,
        custName,
        custPhone,
        auth.role === 'employee' ? auth.uid : null,
        auth.role === 'employee' ? auth.employeeCode || 'EMP' : 'OWNER',
        auth.name,
        totals.subtotal,
        totals.discountAmount,
        totals.netSalesExclGst,
        totals.gstAmount,
        totals.cogs,
        totals.grandTotal,
        paymentAlloc.appliedToInvoice,
        paymentAlloc.pendingBalance,
        paymentAlloc.changeDue,
        method,
        JSON.stringify(splitParts || []),
        now
      );

      // Insert invoice items & deduct stock atomically
      totals.items.forEach((line, idx) => {
        const prod = productCache.get(line.productId)!;
        tx.prepare(
          `INSERT INTO invoice_items (
            id, invoice_id, product_id, product_name, sku, quantity, returned_quantity,
            unit_price, cost_price, discount_amount, gst_rate, gst_amount, line_total
          ) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?)`
        ).run(
          generateId(`ii${idx}`),
          invoiceId,
          line.productId,
          String(prod.name),
          String(prod.sku),
          line.quantity,
          line.unitPrice,
          line.costPrice,
          line.discountAmount,
          line.gstRate,
          line.gstAmount,
          line.lineTotal
        );
      });

      // Deduct exact aggregated quantities per product
      for (const [pid, soldQty] of requestedQtyMap.entries()) {
        const prod = tx.prepare('SELECT * FROM products WHERE id = ?').get(pid) as Record<string, unknown>;
        const prevQty = Number(prod.available_quantity);
        const nextQty = round2(prevQty - soldQty);
        if (nextQty < 0) {
          throw new Error(`INSUFFICIENT_STOCK:${prod.name}:${prevQty}:${soldQty}`);
        }
        const minLevel = Number(prod.min_stock_level);
        const nextStatus = computeStockStatus(nextQty, minLevel);

        tx.prepare(
          `UPDATE products SET available_quantity = ?, stock_status = ?, updated_at = ? WHERE id = ? AND shop_id = ?`
        ).run(nextQty, nextStatus, now, pid, auth.shopId);

        tx.prepare(
          `INSERT INTO stock_movements (
            id, shop_id, product_id, movement_type, quantity_change, previous_quantity, new_quantity,
            reference_id, reason, actor_name, actor_id, created_at
          ) VALUES (?, ?, ?, 'sale', ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          generateId('mov'),
          auth.shopId,
          pid,
          -soldQty,
          prevQty,
          nextQty,
          invoiceId,
          `POS Sale ${invoiceNumber}`,
          auth.name,
          auth.uid,
          now
        );

        checkAndNotifyProductStock(
          tx,
          auth.shopId,
          String(prod.name),
          nextQty,
          minLevel,
          prod.expiry_date ? String(prod.expiry_date) : null
        );
      }

      // Record payments without double counting split methods
      const methodsList: ('Cash' | 'UPI' | 'Card' | 'Other')[] = ['Cash', 'UPI', 'Card', 'Other'];
      for (const m of methodsList) {
        const amt = paymentAlloc.appliedByMethod[m];
        if (amt > 0) {
          tx.prepare(
            `INSERT INTO payments (id, shop_id, invoice_id, customer_id, payment_method, amount, reference, actor_id, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).run(
            generateId('pay'),
            auth.shopId,
            invoiceId,
            customerId ? String(customerId) : null,
            m,
            amt,
            invoiceNumber,
            auth.uid,
            now
          );
        }
      }

      // Update customer credit & purchase totals
      if (customerId) {
        tx.prepare(
          `UPDATE customers
           SET total_purchases = ROUND(total_purchases + ?, 2),
               amount_paid = ROUND(amount_paid + ?, 2),
               pending_amount = ROUND(pending_amount + ?, 2),
               updated_at = ?
           WHERE id = ? AND shop_id = ?`
        ).run(
          totals.grandTotal,
          paymentAlloc.appliedToInvoice,
          paymentAlloc.pendingBalance,
          now,
          String(customerId),
          auth.shopId
        );

        if (paymentAlloc.pendingBalance > 0) {
          createNotification(tx, {
            shopId: auth.shopId,
            eventType: 'Pending Customer Payments',
            title: `Pending Credit: ${custName}`,
            message: `Invoice ${invoiceNumber} left ₹${paymentAlloc.pendingBalance.toFixed(2)} pending for ${custName}.`,
            severity: 'warning',
          });
        }
      }

      // Record Transaction History entry
      insertTransaction(tx, {
        shopId: auth.shopId,
        isoTimestamp: now,
        type: 'Sales',
        invoiceNumber,
        partyName: custName,
        employeeId: auth.role === 'employee' ? auth.uid : null,
        employeeCode: auth.role === 'employee' ? auth.employeeCode || 'EMP' : 'OWNER',
        paymentMethod: method,
        amount: totals.grandTotal,
        status: paymentAlloc.pendingBalance > 0 ? 'pending' : 'completed',
        description: `POS Invoice ${invoiceNumber} (${items.length} item${items.length > 1 ? 's' : ''}, received ₹${paymentAlloc.appliedToInvoice.toFixed(2)})`,
        referenceId: invoiceId,
      });

      // Update active employee session sales counters
      if (auth.role === 'employee' && auth.sessionId) {
        tx.prepare(
          `UPDATE employee_sessions
           SET bills_generated = bills_generated + 1,
               total_sales = ROUND(total_sales + ?, 2),
               last_activity_at = ?
           WHERE id = ?`
        ).run(totals.grandTotal, now, auth.sessionId);

        logEmployeeActivity(tx, {
          shopId: auth.shopId,
          employeeId: auth.uid,
          action: 'INVOICE_CREATED',
          description: `Generated bill ${invoiceNumber} for ₹${totals.grandTotal.toFixed(2)} (${method}).`,
        });
      }

      if (idempotencyKey) {
        logAudit(tx, {
          shopId: auth.shopId,
          actorId: auth.uid,
          actorRole: auth.role,
          actorName: auth.name,
          action: 'INVOICE_IDEMPOTENCY',
          entityType: 'invoice',
          entityId: String(idempotencyKey),
        });
      }

      return invoiceId;
    });

    const invoice = fetchFullInvoice(auth.shopId, createdInvoice);
    res.status(201).json({ invoice });
  } catch (err) {
    if (err instanceof Error) {
      if (err.message === 'DUPLICATE_INVOICE') {
        res.status(409).json({ error: 'Duplicate invoice submission prevented.' });
        return;
      }
      if (err.message === 'INVALID_QUANTITY') {
        res.status(400).json({ error: 'All billed quantities must be greater than zero.' });
        return;
      }
      if (err.message === 'CREDIT_REQUIRES_CUSTOMER') {
        res.status(400).json({ error: 'Select a customer account to leave a pending credit balance.' });
        return;
      }
      if (err.message === 'CUSTOMER_NOT_FOUND') {
        res.status(404).json({ error: 'Selected customer was not found.' });
        return;
      }
      if (err.message.startsWith('INSUFFICIENT_STOCK:')) {
        const [, prodName, avail, reqQty] = err.message.split(':');
        res.status(400).json({
          error: `Insufficient stock for "${prodName}": requested ${reqQty}, available ${avail}. Negative inventory is blocked.`,
        });
        return;
      }
      if (err.message.startsWith('PRODUCT_NOT_FOUND:')) {
        res.status(404).json({ error: 'One or more products in the cart no longer exist.' });
        return;
      }
    }
    console.error('Create invoice error:', err);
    res.status(500).json({ error: 'Failed to process billing transaction.' });
  }
});

// Cancel Invoice (restores unreturned stock atomically & logs reversal — never deletes financial records)
router.post('/:id/cancel', requireAuth, requirePermission('can_process_returns'), (req: AuthedRequest, res) => {
  try {
    const auth = req.auth!;
    const invoiceId = req.params.id;
    const reason = String(req.body?.reason || '').trim();
    if (!reason) {
      res.status(400).json({ error: 'A cancellation reason is required for audit compliance.' });
      return;
    }

    runInTransaction((tx) => {
      const inv = tx
        .prepare('SELECT * FROM invoices WHERE id = ? AND shop_id = ?')
        .get(invoiceId, auth.shopId) as Record<string, unknown> | undefined;

      if (!inv) throw new Error('NOT_FOUND');
      if (inv.status === 'cancelled' || inv.status === 'refunded') {
        throw new Error('ALREADY_TERMINAL');
      }

      const items = tx
        .prepare('SELECT * FROM invoice_items WHERE invoice_id = ?')
        .all(invoiceId) as Record<string, unknown>[];

      const now = new Date().toISOString();

      for (const item of items) {
        const remainingQty = round2(Number(item.quantity) - Number(item.returned_quantity ?? 0));
        if (remainingQty <= 0) continue;

        const prod = tx
          .prepare('SELECT * FROM products WHERE id = ? AND shop_id = ?')
          .get(String(item.product_id), auth.shopId) as Record<string, unknown> | undefined;

        if (prod) {
          const prevQty = Number(prod.available_quantity);
          const nextQty = round2(prevQty + remainingQty);
          const nextStatus = computeStockStatus(nextQty, Number(prod.min_stock_level));
          tx.prepare(
            `UPDATE products SET available_quantity = ?, stock_status = ?, updated_at = ? WHERE id = ?`
          ).run(nextQty, nextStatus, now, String(prod.id));

          tx.prepare(
            `INSERT INTO stock_movements (
              id, shop_id, product_id, movement_type, quantity_change, previous_quantity, new_quantity,
              reference_id, reason, actor_name, actor_id, created_at
            ) VALUES (?, ?, ?, 'cancellation', ?, ?, ?, ?, ?, ?, ?, ?)`
          ).run(
            generateId('mov'),
            auth.shopId,
            String(prod.id),
            remainingQty,
            prevQty,
            nextQty,
            invoiceId,
            `Invoice ${inv.invoice_number} cancelled: ${reason}`,
            auth.name,
            auth.uid,
            now
          );
        }
      }

      tx.prepare(
        `UPDATE invoices SET status = 'cancelled', cancellation_reason = ? WHERE id = ?`
      ).run(reason, invoiceId);

      // Reverse customer totals if attached
      if (inv.customer_id) {
        tx.prepare(
          `UPDATE customers
           SET total_purchases = MAX(0, ROUND(total_purchases - ?, 2)),
               amount_paid = MAX(0, ROUND(amount_paid - ?, 2)),
               pending_amount = MAX(0, ROUND(pending_amount - ?, 2)),
               updated_at = ?
           WHERE id = ?`
        ).run(
          Number(inv.grand_total),
          Number(inv.amount_received),
          Number(inv.pending_balance),
          now,
          String(inv.customer_id)
        );
      }

      // Mark original transaction cancelled & log correction entry
      tx.prepare(
        `UPDATE transactions SET status = 'cancelled', correction_reason = ? WHERE reference_id = ? AND type = 'Sales'`
      ).run(reason, invoiceId);

      insertTransaction(tx, {
        shopId: auth.shopId,
        isoTimestamp: now,
        type: 'Refunds',
        invoiceNumber: String(inv.invoice_number),
        partyName: String(inv.customer_name),
        employeeId: auth.role === 'employee' ? auth.uid : null,
        employeeCode: auth.role === 'employee' ? auth.employeeCode || 'EMP' : 'OWNER',
        paymentMethod: String(inv.payment_method),
        amount: -Number(inv.amount_received),
        status: 'completed',
        description: `Cancelled Invoice ${inv.invoice_number}: ${reason}`,
        referenceId: invoiceId,
        correctionReason: reason,
      });

      createNotification(tx, {
        shopId: auth.shopId,
        eventType: 'Important Financial Changes',
        title: `Invoice Cancelled: ${inv.invoice_number}`,
        message: `${auth.name} cancelled invoice ${inv.invoice_number} (₹${Number(inv.grand_total).toFixed(2)}). Reason: ${reason}`,
        severity: 'warning',
      });

      logAudit(tx, {
        shopId: auth.shopId,
        actorId: auth.uid,
        actorRole: auth.role,
        actorName: auth.name,
        action: 'INVOICE_CANCELLED',
        entityType: 'invoice',
        entityId: invoiceId,
        details: { reason },
      });
    });

    res.json({ invoice: fetchFullInvoice(auth.shopId, invoiceId) });
  } catch (err) {
    if (err instanceof Error) {
      if (err.message === 'NOT_FOUND') {
        res.status(404).json({ error: 'Invoice not found.' });
        return;
      }
      if (err.message === 'ALREADY_TERMINAL') {
        res.status(400).json({ error: 'This invoice is already cancelled or fully refunded.' });
        return;
      }
    }
    console.error('Cancel invoice error:', err);
    res.status(500).json({ error: 'Failed to cancel invoice.' });
  }
});

// Product Return & Refund
router.post('/returns', requireAuth, requirePermission('can_process_returns'), (req: AuthedRequest, res) => {
  try {
    const auth = req.auth!;
    const { invoiceId, productId, quantity, paymentMethod = 'Cash', reason = 'Customer return' } = req.body ?? {};
    const returnQty = Number(quantity);

    if (!invoiceId || !productId || !Number.isFinite(returnQty) || returnQty <= 0) {
      res.status(400).json({ error: 'Invoice, product, and a positive return quantity are required.' });
      return;
    }

    const result = runInTransaction((tx) => {
      const inv = tx
        .prepare('SELECT * FROM invoices WHERE id = ? AND shop_id = ?')
        .get(String(invoiceId), auth.shopId) as Record<string, unknown> | undefined;
      if (!inv) throw new Error('INVOICE_NOT_FOUND');
      if (inv.status === 'cancelled' || inv.status === 'refunded') throw new Error('INVOICE_TERMINAL');

      const item = tx
        .prepare('SELECT * FROM invoice_items WHERE invoice_id = ? AND product_id = ?')
        .get(String(invoiceId), String(productId)) as Record<string, unknown> | undefined;
      if (!item) throw new Error('ITEM_NOT_FOUND');

      const soldQty = Number(item.quantity);
      const alreadyReturned = Number(item.returned_quantity ?? 0);
      const returnable = round2(soldQty - alreadyReturned);
      if (returnQty > returnable) {
        throw new Error(`EXCEEDS_RETURNABLE:${returnable}`);
      }

      const ratio = returnQty / soldQty;
      const refundTotal = round2(Number(item.line_total) * ratio);
      const refundGst = round2(Number(item.gst_amount) * ratio);
      const refundExclGst = round2(refundTotal - refundGst);
      const costAmount = round2(Number(item.cost_price) * returnQty);
      const now = new Date().toISOString();

      // Restore stock atomically
      const prod = tx
        .prepare('SELECT * FROM products WHERE id = ? AND shop_id = ?')
        .get(String(productId), auth.shopId) as Record<string, unknown>;
      const prevQty = Number(prod.available_quantity);
      const nextQty = round2(prevQty + returnQty);
      const nextStatus = computeStockStatus(nextQty, Number(prod.min_stock_level));

      tx.prepare(
        `UPDATE products SET available_quantity = ?, stock_status = ?, updated_at = ? WHERE id = ?`
      ).run(nextQty, nextStatus, now, String(productId));

      tx.prepare(
        `INSERT INTO stock_movements (
          id, shop_id, product_id, movement_type, quantity_change, previous_quantity, new_quantity,
          reference_id, reason, actor_name, actor_id, created_at
        ) VALUES (?, ?, ?, 'return', ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        generateId('mov'),
        auth.shopId,
        String(productId),
        returnQty,
        prevQty,
        nextQty,
        String(invoiceId),
        `Return on ${inv.invoice_number}: ${reason}`,
        auth.name,
        auth.uid,
        now
      );

      tx.prepare(
        `UPDATE invoice_items SET returned_quantity = ROUND(returned_quantity + ?, 2) WHERE id = ?`
      ).run(returnQty, String(item.id));

      // Check if all items are fully returned
      const allItems = tx
        .prepare('SELECT quantity, returned_quantity FROM invoice_items WHERE invoice_id = ?')
        .all(String(invoiceId)) as { quantity: number; returned_quantity: number }[];
      const allReturned = allItems.every((x) => Number(x.returned_quantity) >= Number(x.quantity));
      tx.prepare(`UPDATE invoices SET status = ? WHERE id = ?`).run(
        allReturned ? 'refunded' : 'partially_returned',
        String(invoiceId)
      );

      const returnId = generateId('ret');
      tx.prepare(
        `INSERT INTO returns (
          id, shop_id, invoice_id, product_id, quantity, refund_amount, excl_gst_amount,
          gst_amount, cost_amount, reason, actor_id, actor_name, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        returnId,
        auth.shopId,
        String(invoiceId),
        String(productId),
        returnQty,
        refundTotal,
        refundExclGst,
        refundGst,
        costAmount,
        String(reason),
        auth.uid,
        auth.name,
        now
      );

      const refundId = generateId('ref');
      tx.prepare(
        `INSERT INTO refunds (
          id, shop_id, invoice_id, return_id, customer_id, amount, payment_method, reason, actor_id, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        refundId,
        auth.shopId,
        String(invoiceId),
        returnId,
        inv.customer_id ? String(inv.customer_id) : null,
        refundTotal,
        String(paymentMethod),
        String(reason),
        auth.uid,
        now
      );

      if (inv.customer_id) {
        tx.prepare(
          `UPDATE customers
           SET pending_amount = MAX(0, ROUND(pending_amount - ?, 2)),
               updated_at = ?
           WHERE id = ?`
        ).run(refundTotal, now, String(inv.customer_id));
      }

      insertTransaction(tx, {
        shopId: auth.shopId,
        isoTimestamp: now,
        type: 'Returns',
        invoiceNumber: String(inv.invoice_number),
        partyName: String(inv.customer_name),
        employeeId: auth.role === 'employee' ? auth.uid : null,
        employeeCode: auth.role === 'employee' ? auth.employeeCode || 'EMP' : 'OWNER',
        paymentMethod: String(paymentMethod),
        amount: refundTotal,
        status: 'refunded',
        description: `Returned ${returnQty}x ${item.product_name} on ${inv.invoice_number}`,
        referenceId: returnId,
        correctionReason: String(reason),
      });

      createNotification(tx, {
        shopId: auth.shopId,
        eventType: 'Important Financial Changes',
        title: `Return Processed: ${inv.invoice_number}`,
        message: `${returnQty}x ${item.product_name} returned for ₹${refundTotal.toFixed(2)}. Stock restored.`,
        severity: 'info',
      });

      return { returnId, refundId, refundTotal };
    });

    res.status(201).json(result);
  } catch (err) {
    if (err instanceof Error) {
      if (err.message === 'INVOICE_NOT_FOUND' || err.message === 'ITEM_NOT_FOUND') {
        res.status(404).json({ error: 'Invoice or product item not found.' });
        return;
      }
      if (err.message === 'INVOICE_TERMINAL') {
        res.status(400).json({ error: 'Cannot process return on a cancelled or already fully refunded invoice.' });
        return;
      }
      if (err.message.startsWith('EXCEEDS_RETURNABLE:')) {
        const [, maxQty] = err.message.split(':');
        res.status(400).json({ error: `Maximum returnable quantity for this item is ${maxQty}.` });
        return;
      }
    }
    console.error('Return error:', err);
    res.status(500).json({ error: 'Failed to process return.' });
  }
});

export default router;
