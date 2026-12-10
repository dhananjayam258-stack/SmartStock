import { Router } from 'express';
import { getDb, runInTransaction } from '../db.ts';
import { generateId, requireAuth, requireOwner, requirePermission, type AuthedRequest } from '../security.ts';
import { insertTransaction, logAudit } from '../helpers.ts';
import { computeProfitAndLoss, round2 } from '../../utils/calculations.ts';
import type { FinanceSummary, TransactionRecord } from '../../types/smartstock.ts';

const router = Router();

router.get('/finance/summary', requireAuth, requireOwner, (req: AuthedRequest, res) => {
  try {
    const db = getDb();
    const shopId = req.auth!.shopId;
    const from = String(req.query.from || '1970-01-01');
    const to = String(req.query.to || '2099-12-31');

    const invRow = db
      .prepare(
        `SELECT
           COALESCE(SUM(subtotal), 0) as total_sales_gross,
           COALESCE(SUM(discount_amount), 0) as total_discounts,
           COALESCE(SUM(net_sales_excl_gst), 0) as net_sales_excl_gst,
           COALESCE(SUM(gst_amount), 0) as gst_collected,
           COALESCE(SUM(cogs), 0) as cogs_sold
         FROM invoices
         WHERE shop_id = ? AND status != 'cancelled' AND substr(created_at, 1, 10) BETWEEN ? AND ?`
      )
      .get(shopId, from, to) as Record<string, number>;

    const retRow = db
      .prepare(
        `SELECT
           COALESCE(SUM(refund_amount), 0) as customer_refunds,
           COALESCE(SUM(excl_gst_amount), 0) as refunds_excl_gst,
           COALESCE(SUM(gst_amount), 0) as refunds_gst,
           COALESCE(SUM(cost_amount), 0) as cogs_returned
         FROM returns
         WHERE shop_id = ? AND substr(created_at, 1, 10) BETWEEN ? AND ?`
      )
      .get(shopId, from, to) as Record<string, number>;

    const expRow = db
      .prepare(
        `SELECT COALESCE(SUM(amount), 0) as operating_expenses
         FROM expenses WHERE shop_id = ? AND expense_date BETWEEN ? AND ?`
      )
      .get(shopId, from, to) as { operating_expenses: number };

    const payRows = db
      .prepare(
        `SELECT payment_method, COALESCE(SUM(amount), 0) as total
         FROM payments WHERE shop_id = ? AND substr(created_at, 1, 10) BETWEEN ? AND ?
         GROUP BY payment_method`
      )
      .all(shopId, from, to) as { payment_method: string; total: number }[];

    const payMap: Record<string, number> = { Cash: 0, UPI: 0, Card: 0, Other: 0 };
    for (const p of payRows) {
      payMap[p.payment_method] = round2(Number(p.total));
    }

    const splitRow = db
      .prepare(
        `SELECT COALESCE(SUM(amount_received), 0) as total
         FROM invoices
         WHERE shop_id = ? AND status != 'cancelled' AND payment_method = 'Split Payment'
           AND substr(created_at, 1, 10) BETWEEN ? AND ?`
      )
      .get(shopId, from, to) as { total: number };

    const custPendingRow = db
      .prepare(`SELECT COALESCE(SUM(pending_amount), 0) as total FROM customers WHERE shop_id = ?`)
      .get(shopId) as { total: number };

    const purRow = db
      .prepare(
        `SELECT COALESCE(SUM(total_amount), 0) as total_purchases
         FROM purchases WHERE shop_id = ? AND purchase_date BETWEEN ? AND ?`
      )
      .get(shopId, from, to) as { total_purchases: number };

    const supPayRow = db
      .prepare(
        `SELECT COALESCE(SUM(amount), 0) as supplier_payments
         FROM supplier_payments WHERE shop_id = ? AND payment_date BETWEEN ? AND ?`
      )
      .get(shopId, from, to) as { supplier_payments: number };

    const supPendingRow = db
      .prepare(`SELECT COALESCE(SUM(pending_amount), 0) as total FROM suppliers WHERE shop_id = ?`)
      .get(shopId) as { total: number };

    const settingsRow = db
      .prepare(`SELECT opening_balance FROM shop_settings WHERE shop_id = ?`)
      .get(shopId) as { opening_balance: number } | undefined;

    const cashAdjRow = db
      .prepare(
        `SELECT COALESCE(SUM(amount), 0) as total
         FROM transactions
         WHERE shop_id = ? AND type = 'Cash Adjustments' AND transaction_date BETWEEN ? AND ?`
      )
      .get(shopId, from, to) as { total: number };

    const pnl = computeProfitAndLoss({
      netSalesExclGst: Number(invRow?.net_sales_excl_gst ?? 0),
      refundsExclGst: Number(retRow?.refunds_excl_gst ?? 0),
      cogsSold: Number(invRow?.cogs_sold ?? 0),
      cogsReturned: Number(retRow?.cogs_returned ?? 0),
      operatingExpenses: Number(expRow?.operating_expenses ?? 0),
    });

    const totalMoneyReceived = round2(payMap.Cash + payMap.UPI + payMap.Card + payMap.Other);
    const openingBalance = round2(Number(settingsRow?.opening_balance ?? 0));
    const cashAdjustments = round2(Number(cashAdjRow?.total ?? 0));
    const closingBalance = round2(
      openingBalance +
        totalMoneyReceived +
        cashAdjustments -
        Number(expRow?.operating_expenses ?? 0) -
        Number(supPayRow?.supplier_payments ?? 0) -
        Number(retRow?.customer_refunds ?? 0)
    );

    const summary: FinanceSummary = {
      totalSalesGross: round2(Number(invRow?.total_sales_gross ?? 0)),
      totalDiscounts: round2(Number(invRow?.total_discounts ?? 0)),
      netSalesExclGst: pnl.effectiveSales,
      gstCollected: round2(Math.max(0, Number(invRow?.gst_collected ?? 0) - Number(retRow?.refunds_gst ?? 0))),
      cogs: pnl.effectiveCogs,
      grossProfit: pnl.grossProfit,
      operatingExpenses: round2(Number(expRow?.operating_expenses ?? 0)),
      customerRefunds: round2(Number(retRow?.customer_refunds ?? 0)),
      netProfit: pnl.netProfit,
      cashReceived: payMap.Cash,
      upiReceived: payMap.UPI,
      cardReceived: payMap.Card,
      splitPaymentsTotal: round2(Number(splitRow?.total ?? 0)),
      otherReceived: payMap.Other,
      totalMoneyReceived,
      pendingCustomerPayments: round2(Number(custPendingRow?.total ?? 0)),
      totalPurchases: round2(Number(purRow?.total_purchases ?? 0)),
      supplierPayments: round2(Number(supPayRow?.supplier_payments ?? 0)),
      pendingSupplierPayments: round2(Number(supPendingRow?.total ?? 0)),
      openingBalance,
      cashAdjustments,
      closingBalance,
    };

    res.json(summary);
  } catch (err) {
    console.error('Finance summary error:', err);
    res.status(500).json({ error: 'Failed to calculate finance summary.' });
  }
});

router.post('/finance/cash-adjustment', requireAuth, requireOwner, (req: AuthedRequest, res) => {
  try {
    const auth = req.auth!;
    const { amount, reason = 'Manual cash drawer adjustment', paymentMethod = 'Cash' } = req.body ?? {};
    const amt = round2(Number(amount));
    if (!Number.isFinite(amt) || amt === 0) {
      res.status(400).json({ error: 'A non-zero adjustment amount is required.' });
      return;
    }

    runInTransaction((tx) => {
      const id = insertTransaction(tx, {
        shopId: auth.shopId,
        type: 'Cash Adjustments',
        partyName: 'Cash Drawer',
        paymentMethod: String(paymentMethod),
        amount: amt,
        status: 'completed',
        description: String(reason).trim(),
      });
      logAudit(tx, {
        shopId: auth.shopId,
        actorId: auth.uid,
        actorRole: 'owner',
        actorName: auth.name,
        action: 'CASH_ADJUSTMENT',
        entityType: 'transaction',
        entityId: id,
        details: { amount: amt, reason },
      });
    });

    res.status(201).json({ ok: true });
  } catch (err) {
    console.error('Cash adjustment error:', err);
    res.status(500).json({ error: 'Failed to record cash adjustment.' });
  }
});

// ALL TRANSACTIONS LEDGER
router.get('/transactions', requireAuth, (req: AuthedRequest, res) => {
  try {
    const auth = req.auth!;
    if (auth.role === 'employee' && !auth.permissions.can_view_own_sales && !auth.permissions.can_view_reports) {
      res.status(403).json({ error: 'Permission denied to view transaction history.' });
      return;
    }

    const db = getDb();
    const q = String(req.query.q || '').trim().toLowerCase();
    const type = String(req.query.type || 'All');
    const paymentMethod = String(req.query.paymentMethod || 'All');
    const status = String(req.query.status || 'All');
    const from = String(req.query.from || '');
    const to = String(req.query.to || '');
    const sortDir = String(req.query.sortDir || 'desc').toUpperCase() === 'ASC' ? 'ASC' : 'DESC';
    const page = Math.max(1, Number(req.query.page || 1));
    const limit = Math.min(200, Math.max(1, Number(req.query.limit || 40)));

    const where = ['shop_id = ?'];
    const params: (string | number)[] = [auth.shopId];

    if (auth.role === 'employee' && !auth.permissions.can_view_reports) {
      where.push('employee_id = ?');
      params.push(auth.uid);
    }

    if (q) {
      where.push(
        '(LOWER(id) LIKE ? OR LOWER(COALESCE(invoice_number, "")) LIKE ? OR LOWER(party_name) LIKE ? OR LOWER(COALESCE(employee_code, "")) LIKE ? OR LOWER(description) LIKE ?)'
      );
      const pat = `%${q}%`;
      params.push(pat, pat, pat, pat, pat);
    }
    if (type !== 'All') {
      where.push('type = ?');
      params.push(type);
    }
    if (paymentMethod !== 'All') {
      where.push('payment_method = ?');
      params.push(paymentMethod);
    }
    if (status !== 'All') {
      where.push('status = ?');
      params.push(status);
    }
    if (from) {
      where.push('transaction_date >= ?');
      params.push(from);
    }
    if (to) {
      where.push('transaction_date <= ?');
      params.push(to);
    }

    const whereSql = where.join(' AND ');
    const countRow = db
      .prepare(`SELECT COUNT(*) as total FROM transactions WHERE ${whereSql}`)
      .get(...params) as { total: number };

    const offset = (page - 1) * limit;
    const rows = db
      .prepare(
        `SELECT * FROM transactions WHERE ${whereSql} ORDER BY created_at ${sortDir} LIMIT ? OFFSET ?`
      )
      .all(...params, limit, offset) as Record<string, unknown>[];

    const transactions: TransactionRecord[] = rows.map((r) => ({
      id: String(r.id),
      shopId: String(r.shop_id),
      transactionDate: String(r.transaction_date),
      transactionTime: String(r.transaction_time),
      type: String(r.type) as TransactionRecord['type'],
      invoiceNumber: r.invoice_number ? String(r.invoice_number) : null,
      partyName: String(r.party_name || ''),
      employeeId: r.employee_id ? String(r.employee_id) : null,
      employeeCode: r.employee_code ? String(r.employee_code) : null,
      paymentMethod: String(r.payment_method) as TransactionRecord['paymentMethod'],
      amount: Number(r.amount),
      status: String(r.status) as TransactionRecord['status'],
      description: String(r.description || ''),
      referenceId: r.reference_id ? String(r.reference_id) : null,
      correctionReason: r.correction_reason ? String(r.correction_reason) : null,
      createdAt: String(r.created_at),
    }));

    res.json({
      transactions,
      total: Number(countRow?.total ?? 0),
      page,
      limit,
    });
  } catch (err) {
    console.error('Transactions error:', err);
    res.status(500).json({ error: 'Failed to load transactions.' });
  }
});

// Transaction correction entry (never deletes financial history)
router.post('/transactions/:id/correct', requireAuth, requireOwner, (req: AuthedRequest, res) => {
  try {
    const auth = req.auth!;
    const reason = String(req.body?.reason || '').trim();
    const correctionAmount = Number(req.body?.correctionAmount ?? 0);
    if (!reason) {
      res.status(400).json({ error: 'A correction reason is required.' });
      return;
    }

    runInTransaction((tx) => {
      const orig = tx
        .prepare('SELECT * FROM transactions WHERE id = ? AND shop_id = ?')
        .get(req.params.id, auth.shopId) as Record<string, unknown> | undefined;
      if (!orig) throw new Error('NOT_FOUND');

      tx.prepare(`UPDATE transactions SET status = 'corrected', correction_reason = ? WHERE id = ?`).run(
        reason,
        req.params.id
      );

      if (Number.isFinite(correctionAmount) && correctionAmount !== 0) {
        insertTransaction(tx, {
          shopId: auth.shopId,
          type: 'Cash Adjustments',
          invoiceNumber: orig.invoice_number ? String(orig.invoice_number) : null,
          partyName: String(orig.party_name),
          paymentMethod: String(orig.payment_method),
          amount: round2(correctionAmount),
          status: 'completed',
          description: `Correction for ${orig.id}: ${reason}`,
          referenceId: String(orig.id),
          correctionReason: reason,
        });
      }

      logAudit(tx, {
        shopId: auth.shopId,
        actorId: auth.uid,
        actorRole: 'owner',
        actorName: auth.name,
        action: 'TRANSACTION_CORRECTED',
        entityType: 'transaction',
        entityId: req.params.id,
        details: { reason, correctionAmount },
      });
    });

    res.json({ ok: true });
  } catch (err) {
    if (err instanceof Error && err.message === 'NOT_FOUND') {
      res.status(404).json({ error: 'Transaction not found.' });
      return;
    }
    console.error('Correct transaction error:', err);
    res.status(500).json({ error: 'Failed to record correction.' });
  }
});

// ALL 14 REPORT TYPES
router.get('/reports', requireAuth, requirePermission('can_view_reports'), (req: AuthedRequest, res) => {
  try {
    const db = getDb();
    const shopId = req.auth!.shopId;
    const reportType = String(req.query.type || 'daily_sales');
    const from = String(req.query.from || '1970-01-01');
    const to = String(req.query.to || '2099-12-31');

    let columns: string[] = [];
    let rows: Record<string, string | number>[] = [];
    let chartData: { label: string; value: number; secondary?: number }[] = [];

    switch (reportType) {
      case 'daily_sales': {
        columns = ['Date', 'Bills', 'Net Sales (Excl. GST)', 'GST', 'Grand Total'];
        const data = db
          .prepare(
            `SELECT substr(created_at, 1, 10) as dt, COUNT(*) as bills,
                    ROUND(SUM(net_sales_excl_gst), 2) as net_sales,
                    ROUND(SUM(gst_amount), 2) as gst,
                    ROUND(SUM(grand_total), 2) as total
             FROM invoices
             WHERE shop_id = ? AND status != 'cancelled' AND substr(created_at, 1, 10) BETWEEN ? AND ?
             GROUP BY dt ORDER BY dt DESC`
          )
          .all(shopId, from, to) as Record<string, unknown>[];
        rows = data.map((r) => ({
          Date: String(r.dt),
          Bills: Number(r.bills),
          'Net Sales (Excl. GST)': Number(r.net_sales),
          GST: Number(r.gst),
          'Grand Total': Number(r.total),
        }));
        chartData = [...data].reverse().map((r) => ({ label: String(r.dt), value: Number(r.total) }));
        break;
      }

      case 'weekly_sales': {
        columns = ['Week', 'Bills', 'Net Sales', 'Grand Total'];
        const data = db
          .prepare(
            `SELECT strftime('%Y-W%W', created_at) as wk, COUNT(*) as bills,
                    ROUND(SUM(net_sales_excl_gst), 2) as net_sales,
                    ROUND(SUM(grand_total), 2) as total
             FROM invoices
             WHERE shop_id = ? AND status != 'cancelled' AND substr(created_at, 1, 10) BETWEEN ? AND ?
             GROUP BY wk ORDER BY wk DESC`
          )
          .all(shopId, from, to) as Record<string, unknown>[];
        rows = data.map((r) => ({
          Week: String(r.wk),
          Bills: Number(r.bills),
          'Net Sales': Number(r.net_sales),
          'Grand Total': Number(r.total),
        }));
        chartData = [...data].reverse().map((r) => ({ label: String(r.wk), value: Number(r.total) }));
        break;
      }

      case 'monthly_sales': {
        columns = ['Month', 'Bills', 'Net Sales', 'GST', 'Grand Total'];
        const data = db
          .prepare(
            `SELECT substr(created_at, 1, 7) as mo, COUNT(*) as bills,
                    ROUND(SUM(net_sales_excl_gst), 2) as net_sales,
                    ROUND(SUM(gst_amount), 2) as gst,
                    ROUND(SUM(grand_total), 2) as total
             FROM invoices
             WHERE shop_id = ? AND status != 'cancelled' AND substr(created_at, 1, 10) BETWEEN ? AND ?
             GROUP BY mo ORDER BY mo DESC`
          )
          .all(shopId, from, to) as Record<string, unknown>[];
        rows = data.map((r) => ({
          Month: String(r.mo),
          Bills: Number(r.bills),
          'Net Sales': Number(r.net_sales),
          GST: Number(r.gst),
          'Grand Total': Number(r.total),
        }));
        chartData = [...data].reverse().map((r) => ({ label: String(r.mo), value: Number(r.total) }));
        break;
      }

      case 'yearly_sales': {
        columns = ['Year', 'Bills', 'Net Sales', 'GST', 'Grand Total'];
        const data = db
          .prepare(
            `SELECT substr(created_at, 1, 4) as yr, COUNT(*) as bills,
                    ROUND(SUM(net_sales_excl_gst), 2) as net_sales,
                    ROUND(SUM(gst_amount), 2) as gst,
                    ROUND(SUM(grand_total), 2) as total
             FROM invoices
             WHERE shop_id = ? AND status != 'cancelled' AND substr(created_at, 1, 10) BETWEEN ? AND ?
             GROUP BY yr ORDER BY yr DESC`
          )
          .all(shopId, from, to) as Record<string, unknown>[];
        rows = data.map((r) => ({
          Year: String(r.yr),
          Bills: Number(r.bills),
          'Net Sales': Number(r.net_sales),
          GST: Number(r.gst),
          'Grand Total': Number(r.total),
        }));
        chartData = [...data].reverse().map((r) => ({ label: String(r.yr), value: Number(r.total) }));
        break;
      }

      case 'cash_collection':
      case 'upi_collection': {
        const method = reportType === 'cash_collection' ? 'Cash' : 'UPI';
        columns = ['Date', 'Payments Count', `${method} Amount Collected`];
        const data = db
          .prepare(
            `SELECT substr(created_at, 1, 10) as dt, COUNT(*) as cnt, ROUND(SUM(amount), 2) as total
             FROM payments
             WHERE shop_id = ? AND payment_method = ? AND substr(created_at, 1, 10) BETWEEN ? AND ?
             GROUP BY dt ORDER BY dt DESC`
          )
          .all(shopId, method, from, to) as Record<string, unknown>[];
        rows = data.map((r) => ({
          Date: String(r.dt),
          'Payments Count': Number(r.cnt),
          [`${method} Amount Collected`]: Number(r.total),
        }));
        chartData = [...data].reverse().map((r) => ({ label: String(r.dt), value: Number(r.total) }));
        break;
      }

      case 'expense_report': {
        columns = ['Date', 'Category', 'Payment Method', 'Description', 'Amount'];
        const data = db
          .prepare(
            `SELECT expense_date, category, payment_method, description, amount
             FROM expenses
             WHERE shop_id = ? AND expense_date BETWEEN ? AND ?
             ORDER BY expense_date DESC`
          )
          .all(shopId, from, to) as Record<string, unknown>[];
        rows = data.map((r) => ({
          Date: String(r.expense_date),
          Category: String(r.category),
          'Payment Method': String(r.payment_method),
          Description: String(r.description || '-'),
          Amount: Number(r.amount),
        }));
        const byCat = db
          .prepare(
            `SELECT category, ROUND(SUM(amount), 2) as total FROM expenses
             WHERE shop_id = ? AND expense_date BETWEEN ? AND ? GROUP BY category`
          )
          .all(shopId, from, to) as { category: string; total: number }[];
        chartData = byCat.map((c) => ({ label: c.category, value: Number(c.total) }));
        break;
      }

      case 'profit_and_loss': {
        const inv = db
          .prepare(
            `SELECT COALESCE(SUM(net_sales_excl_gst), 0) as sales, COALESCE(SUM(cogs), 0) as cogs, COALESCE(SUM(gst_amount), 0) as gst
             FROM invoices WHERE shop_id = ? AND status != 'cancelled' AND substr(created_at, 1, 10) BETWEEN ? AND ?`
          )
          .get(shopId, from, to) as Record<string, number>;
        const ret = db
          .prepare(
            `SELECT COALESCE(SUM(excl_gst_amount), 0) as ret_sales, COALESCE(SUM(cost_amount), 0) as ret_cogs
             FROM returns WHERE shop_id = ? AND substr(created_at, 1, 10) BETWEEN ? AND ?`
          )
          .get(shopId, from, to) as Record<string, number>;
        const exp = db
          .prepare(
            `SELECT COALESCE(SUM(amount), 0) as expenses FROM expenses WHERE shop_id = ? AND expense_date BETWEEN ? AND ?`
          )
          .get(shopId, from, to) as { expenses: number };
        const pnl = computeProfitAndLoss({
          netSalesExclGst: Number(inv?.sales ?? 0),
          refundsExclGst: Number(ret?.ret_sales ?? 0),
          cogsSold: Number(inv?.cogs ?? 0),
          cogsReturned: Number(ret?.ret_cogs ?? 0),
          operatingExpenses: Number(exp?.expenses ?? 0),
        });
        columns = ['Line Item', 'Amount'];
        rows = [
          { 'Line Item': 'Net Sales (Excl. GST & Returns)', Amount: pnl.effectiveSales },
          { 'Line Item': 'Cost of Goods Sold (COGS)', Amount: pnl.effectiveCogs },
          { 'Line Item': 'Gross Profit', Amount: pnl.grossProfit },
          { 'Line Item': 'Operating Expenses', Amount: round2(Number(exp?.expenses ?? 0)) },
          { 'Line Item': 'Net Profit', Amount: pnl.netProfit },
          { 'Line Item': 'GST Collected (Separate Liability)', Amount: round2(Number(inv?.gst ?? 0)) },
        ];
        chartData = [
          { label: 'Net Sales', value: pnl.effectiveSales },
          { label: 'COGS', value: pnl.effectiveCogs },
          { label: 'Gross Profit', value: pnl.grossProfit },
          { label: 'Expenses', value: round2(Number(exp?.expenses ?? 0)) },
          { label: 'Net Profit', value: pnl.netProfit },
        ];
        break;
      }

      case 'stock_valuation': {
        columns = ['Product', 'SKU', 'Category', 'Available Qty', 'Cost Price', 'Selling Price', 'Stock Cost Value', 'Retail Value'];
        const data = db
          .prepare(
            `SELECT name, sku, category, available_quantity, purchase_price, selling_price,
                    ROUND(available_quantity * purchase_price, 2) as cost_val,
                    ROUND(available_quantity * selling_price, 2) as retail_val
             FROM products WHERE shop_id = ? ORDER BY cost_val DESC`
          )
          .all(shopId) as Record<string, unknown>[];
        rows = data.map((r) => ({
          Product: String(r.name),
          SKU: String(r.sku),
          Category: String(r.category),
          'Available Qty': Number(r.available_quantity),
          'Cost Price': Number(r.purchase_price),
          'Selling Price': Number(r.selling_price),
          'Stock Cost Value': Number(r.cost_val),
          'Retail Value': Number(r.retail_val),
        }));
        chartData = data.slice(0, 10).map((r) => ({
          label: String(r.name),
          value: Number(r.cost_val),
          secondary: Number(r.retail_val),
        }));
        break;
      }

      case 'best_selling': {
        columns = ['Product', 'SKU', 'Qty Sold', 'Revenue'];
        const data = db
          .prepare(
            `SELECT ii.product_name, ii.sku,
                    ROUND(SUM(ii.quantity - ii.returned_quantity), 2) as qty_sold,
                    ROUND(SUM(ii.line_total), 2) as revenue
             FROM invoice_items ii
             JOIN invoices i ON ii.invoice_id = i.id
             WHERE i.shop_id = ? AND i.status != 'cancelled' AND substr(i.created_at, 1, 10) BETWEEN ? AND ?
             GROUP BY ii.product_id, ii.product_name, ii.sku
             ORDER BY qty_sold DESC`
          )
          .all(shopId, from, to) as Record<string, unknown>[];
        rows = data.map((r) => ({
          Product: String(r.product_name),
          SKU: String(r.sku),
          'Qty Sold': Number(r.qty_sold),
          Revenue: Number(r.revenue),
        }));
        chartData = data.slice(0, 10).map((r) => ({ label: String(r.product_name), value: Number(r.revenue) }));
        break;
      }

      case 'employee_sales': {
        columns = ['Employee ID', 'Employee Name', 'Bills Generated', 'Total Sales'];
        const data = db
          .prepare(
            `SELECT employee_code, employee_name, COUNT(*) as bills, ROUND(SUM(grand_total), 2) as sales
             FROM invoices
             WHERE shop_id = ? AND status != 'cancelled' AND substr(created_at, 1, 10) BETWEEN ? AND ?
             GROUP BY employee_code, employee_name ORDER BY sales DESC`
          )
          .all(shopId, from, to) as Record<string, unknown>[];
        rows = data.map((r) => ({
          'Employee ID': String(r.employee_code),
          'Employee Name': String(r.employee_name),
          'Bills Generated': Number(r.bills),
          'Total Sales': Number(r.sales),
        }));
        chartData = data.map((r) => ({ label: String(r.employee_name), value: Number(r.sales) }));
        break;
      }

      case 'supplier_outstanding': {
        columns = ['Supplier', 'Phone', 'Total Purchases', 'Amount Paid', 'Pending Payable'];
        const data = db
          .prepare(
            `SELECT name, phone, total_purchases, amount_paid, pending_amount
             FROM suppliers WHERE shop_id = ? ORDER BY pending_amount DESC`
          )
          .all(shopId) as Record<string, unknown>[];
        rows = data.map((r) => ({
          Supplier: String(r.name),
          Phone: String(r.phone || '-'),
          'Total Purchases': Number(r.total_purchases),
          'Amount Paid': Number(r.amount_paid),
          'Pending Payable': Number(r.pending_amount),
        }));
        chartData = data.filter((r) => Number(r.pending_amount) > 0).map((r) => ({
          label: String(r.name),
          value: Number(r.pending_amount),
        }));
        break;
      }

      case 'customer_outstanding': {
        columns = ['Customer', 'Phone', 'Total Purchases', 'Amount Paid', 'Pending Receivable'];
        const data = db
          .prepare(
            `SELECT name, phone, total_purchases, amount_paid, pending_amount
             FROM customers WHERE shop_id = ? ORDER BY pending_amount DESC`
          )
          .all(shopId) as Record<string, unknown>[];
        rows = data.map((r) => ({
          Customer: String(r.name),
          Phone: String(r.phone || '-'),
          'Total Purchases': Number(r.total_purchases),
          'Amount Paid': Number(r.amount_paid),
          'Pending Receivable': Number(r.pending_amount),
        }));
        chartData = data.filter((r) => Number(r.pending_amount) > 0).map((r) => ({
          label: String(r.name),
          value: Number(r.pending_amount),
        }));
        break;
      }

      case 'returns_refunds': {
        columns = ['Date', 'Invoice #', 'Product', 'Qty Returned', 'Refund Amount', 'Reason', 'Processed By'];
        const data = db
          .prepare(
            `SELECT r.created_at, i.invoice_number, p.name as product_name, r.quantity, r.refund_amount, r.reason, r.actor_name
             FROM returns r
             JOIN invoices i ON r.invoice_id = i.id
             JOIN products p ON r.product_id = p.id
             WHERE r.shop_id = ? AND substr(r.created_at, 1, 10) BETWEEN ? AND ?
             ORDER BY r.created_at DESC`
          )
          .all(shopId, from, to) as Record<string, unknown>[];
        rows = data.map((r) => ({
          Date: String(r.created_at).slice(0, 10),
          'Invoice #': String(r.invoice_number),
          Product: String(r.product_name),
          'Qty Returned': Number(r.quantity),
          'Refund Amount': Number(r.refund_amount),
          Reason: String(r.reason),
          'Processed By': String(r.actor_name),
        }));
        chartData = data.slice(0, 10).map((r) => ({
          label: String(r.product_name),
          value: Number(r.refund_amount),
        }));
        break;
      }
    }

    res.json({ reportType, columns, rows, chartData });
  } catch (err) {
    console.error('Reports error:', err);
    res.status(500).json({ error: 'Failed to generate report.' });
  }
});

export default router;
