import { Router } from 'express';
import { getDb } from '../db.ts';
import { requireAuth, requireOwner, type AuthedRequest } from '../security.ts';
import { computeProfitAndLoss, computeStockStatus, round2 } from '../../utils/calculations.ts';
import type { DashboardSummary } from '../../types/smartstock.ts';

const router = Router();

function getRangeBounds(range: string, from?: string, to?: string): { fromDate: string; toDate: string } {
  const now = new Date();
  const today = now.toISOString().slice(0, 10);
  if (range === 'today') return { fromDate: today, toDate: today };
  if (range === '7d') {
    const d = new Date(now.getTime() - 6 * 24 * 60 * 60 * 1000);
    return { fromDate: d.toISOString().slice(0, 10), toDate: today };
  }
  if (range === '30d') {
    const d = new Date(now.getTime() - 29 * 24 * 60 * 60 * 1000);
    return { fromDate: d.toISOString().slice(0, 10), toDate: today };
  }
  if (range === 'custom' && from && to) {
    return { fromDate: from, toDate: to };
  }
  return { fromDate: '1970-01-01', toDate: '2099-12-31' };
}

router.get('/', requireAuth, requireOwner, (req: AuthedRequest, res) => {
  try {
    const db = getDb();
    const shopId = req.auth!.shopId;
    const range = String(req.query.range || 'all');
    const { fromDate, toDate } = getRangeBounds(
      range,
      req.query.from ? String(req.query.from) : undefined,
      req.query.to ? String(req.query.to) : undefined
    );
    const todayStr = new Date().toISOString().slice(0, 10);

    // 1. Inventory metrics
    const prodStats = db
      .prepare(
        `SELECT
           COUNT(*) as total_products,
           COALESCE(SUM(available_quantity), 0) as total_qty,
           COALESCE(SUM(available_quantity * purchase_price), 0) as stock_value,
           SUM(CASE WHEN stock_status = 'Low Stock' THEN 1 ELSE 0 END) as low_count,
           SUM(CASE WHEN stock_status = 'Out of Stock' THEN 1 ELSE 0 END) as out_count
         FROM products WHERE shop_id = ?`
      )
      .get(shopId) as Record<string, number>;

    // 2. Sales & COGS inside date range (excluding cancelled invoices)
    const salesRow = db
      .prepare(
        `SELECT
           COALESCE(SUM(net_sales_excl_gst), 0) as net_sales_excl_gst,
           COALESCE(SUM(grand_total), 0) as gross_revenue,
           COALESCE(SUM(cogs), 0) as cogs_sold
         FROM invoices
         WHERE shop_id = ? AND status != 'cancelled'
           AND substr(created_at, 1, 10) BETWEEN ? AND ?`
      )
      .get(shopId, fromDate, toDate) as Record<string, number>;

    const todaysSalesRow = db
      .prepare(
        `SELECT COALESCE(SUM(grand_total), 0) as today_sales
         FROM invoices
         WHERE shop_id = ? AND status != 'cancelled' AND substr(created_at, 1, 10) = ?`
      )
      .get(shopId, todayStr) as { today_sales: number };

    // 3. Returns & Refunds in range
    const returnsRow = db
      .prepare(
        `SELECT
           COALESCE(SUM(excl_gst_amount), 0) as refunds_excl_gst,
           COALESCE(SUM(cost_amount), 0) as cogs_returned
         FROM returns
         WHERE shop_id = ? AND substr(created_at, 1, 10) BETWEEN ? AND ?`
      )
      .get(shopId, fromDate, toDate) as Record<string, number>;

    // 4. Operating Expenses in range
    const expenseRow = db
      .prepare(
        `SELECT COALESCE(SUM(amount), 0) as total_expenses
         FROM expenses
         WHERE shop_id = ? AND expense_date BETWEEN ? AND ?`
      )
      .get(shopId, fromDate, toDate) as { total_expenses: number };

    // 5. Recorded Payments received by method (excluding pending balances!)
    const paymentRows = db
      .prepare(
        `SELECT payment_method, COALESCE(SUM(amount), 0) as total
         FROM payments
         WHERE shop_id = ? AND substr(created_at, 1, 10) BETWEEN ? AND ?
         GROUP BY payment_method`
      )
      .all(shopId, fromDate, toDate) as { payment_method: string; total: number }[];

    const payTotals: Record<string, number> = { Cash: 0, UPI: 0, Card: 0, Other: 0 };
    for (const p of paymentRows) {
      payTotals[p.payment_method] = round2(Number(p.total));
    }

    // 6. Pending Customer Payments
    const pendingRow = db
      .prepare(`SELECT COALESCE(SUM(pending_amount), 0) as pending_total FROM customers WHERE shop_id = ?`)
      .get(shopId) as { pending_total: number };

    const pnl = computeProfitAndLoss({
      netSalesExclGst: Number(salesRow?.net_sales_excl_gst ?? 0),
      refundsExclGst: Number(returnsRow?.refunds_excl_gst ?? 0),
      cogsSold: Number(salesRow?.cogs_sold ?? 0),
      cogsReturned: Number(returnsRow?.cogs_returned ?? 0),
      operatingExpenses: Number(expenseRow?.total_expenses ?? 0),
    });

    // 7. Daily Sales Graph (last 14 days)
    const dailyRows = db
      .prepare(
        `SELECT substr(created_at, 1, 10) as day,
                COALESCE(SUM(grand_total), 0) as sales,
                COALESCE(SUM(net_sales_excl_gst - cogs), 0) as gross_profit
         FROM invoices
         WHERE shop_id = ? AND status != 'cancelled' AND substr(created_at, 1, 10) >= date('now', '-13 days')
         GROUP BY day
         ORDER BY day ASC`
      )
      .all(shopId) as { day: string; sales: number; gross_profit: number }[];

    const dailyExpRows = db
      .prepare(
        `SELECT expense_date as day, COALESCE(SUM(amount), 0) as expenses
         FROM expenses
         WHERE shop_id = ? AND expense_date >= date('now', '-13 days')
         GROUP BY expense_date`
      )
      .all(shopId) as { day: string; expenses: number }[];

    const dailyExpMap = new Map(dailyExpRows.map((r) => [r.day, Number(r.expenses)]));
    const dailySalesMap = new Map(dailyRows.map((r) => [r.day, r]));
    const dailySeries: DashboardSummary['dailySeries'] = [];
    for (let i = 13; i >= 0; i--) {
      const d = new Date(Date.now() - i * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
      const s = dailySalesMap.get(d);
      const exp = dailyExpMap.get(d) ?? 0;
      const gp = s ? Number(s.gross_profit) : 0;
      dailySeries.push({
        label: d.slice(5),
        sales: round2(s ? Number(s.sales) : 0),
        expenses: round2(exp),
        profit: round2(gp - exp),
      });
    }

    // 8. Weekly Sales Graph (last 8 weeks)
    const weeklyRows = db
      .prepare(
        `SELECT strftime('%Y-W%W', created_at) as wk,
                COALESCE(SUM(grand_total), 0) as sales,
                COUNT(*) as bills
         FROM invoices
         WHERE shop_id = ? AND status != 'cancelled' AND substr(created_at, 1, 10) >= date('now', '-56 days')
         GROUP BY wk
         ORDER BY wk ASC`
      )
      .all(shopId) as { wk: string; sales: number; bills: number }[];

    // 9. Monthly Revenue Graph (last 6 months)
    const monthlyInvRows = db
      .prepare(
        `SELECT substr(created_at, 1, 7) as mo,
                COALESCE(SUM(grand_total), 0) as revenue,
                COALESCE(SUM(net_sales_excl_gst - cogs), 0) as gp
         FROM invoices
         WHERE shop_id = ? AND status != 'cancelled' AND substr(created_at, 1, 10) >= date('now', '-180 days')
         GROUP BY mo
         ORDER BY mo ASC`
      )
      .all(shopId) as { mo: string; revenue: number; gp: number }[];

    const monthlyExpRows = db
      .prepare(
        `SELECT substr(expense_date, 1, 7) as mo,
                COALESCE(SUM(amount), 0) as expenses
         FROM expenses
         WHERE shop_id = ? AND expense_date >= date('now', '-180 days')
         GROUP BY mo`
      )
      .all(shopId) as { mo: string; expenses: number }[];
    const mExpMap = new Map(monthlyExpRows.map((r) => [r.mo, Number(r.expenses)]));
    const monthlySeries = monthlyInvRows.map((r) => {
      const exp = mExpMap.get(r.mo) ?? 0;
      return {
        label: r.mo,
        revenue: round2(Number(r.revenue)),
        expenses: round2(exp),
        netProfit: round2(Number(r.gp) - exp),
      };
    });

    // 10. Recent Transactions
    const recentTxRows = db
      .prepare(`SELECT * FROM transactions WHERE shop_id = ? ORDER BY created_at DESC LIMIT 8`)
      .all(shopId) as Record<string, unknown>[];

    // 11. Best Selling Products
    const bestSellingRows = db
      .prepare(
        `SELECT ii.product_id, ii.product_name, ii.sku,
                COALESCE(SUM(ii.quantity - ii.returned_quantity), 0) as qty_sold,
                COALESCE(SUM(ii.line_total), 0) as revenue
         FROM invoice_items ii
         JOIN invoices i ON ii.invoice_id = i.id
         WHERE i.shop_id = ? AND i.status != 'cancelled'
         GROUP BY ii.product_id, ii.product_name, ii.sku
         HAVING qty_sold > 0
         ORDER BY qty_sold DESC
         LIMIT 6`
      )
      .all(shopId) as Record<string, unknown>[];

    // 12. Employee Sales Summary
    const empSummaryRows = db
      .prepare(
        `SELECT employee_code, employee_name, COUNT(*) as bills, COALESCE(SUM(grand_total), 0) as total_sales
         FROM invoices
         WHERE shop_id = ? AND status != 'cancelled'
         GROUP BY employee_code, employee_name
         ORDER BY total_sales DESC`
      )
      .all(shopId) as Record<string, unknown>[];

    // 13. Low Stock Alerts & Pending Customers
    const lowStockRows = db
      .prepare(
        `SELECT p.*, s.name as supplier_name
         FROM products p
         LEFT JOIN suppliers s ON p.supplier_id = s.id
         WHERE p.shop_id = ? AND p.available_quantity <= p.min_stock_level
         ORDER BY p.available_quantity ASC
         LIMIT 8`
      )
      .all(shopId) as Record<string, unknown>[];

    const pendingCustRows = db
      .prepare(
        `SELECT * FROM customers WHERE shop_id = ? AND pending_amount > 0 ORDER BY pending_amount DESC LIMIT 8`
      )
      .all(shopId) as Record<string, unknown>[];

    const summary: DashboardSummary = {
      totalProducts: Number(prodStats?.total_products ?? 0),
      totalStockQuantity: round2(Number(prodStats?.total_qty ?? 0)),
      totalStockValue: round2(Number(prodStats?.stock_value ?? 0)),
      todaysSales: round2(Number(todaysSalesRow?.today_sales ?? 0)),
      totalRevenue: round2(Number(salesRow?.gross_revenue ?? 0)),
      totalExpenses: round2(Number(expenseRow?.total_expenses ?? 0)),
      grossProfit: pnl.grossProfit,
      netProfit: pnl.netProfit,
      cashReceived: payTotals.Cash,
      upiReceived: payTotals.UPI,
      cardReceived: payTotals.Card,
      otherReceived: payTotals.Other,
      pendingCustomerPayments: round2(Number(pendingRow?.pending_total ?? 0)),
      lowStockProductsCount: Number(prodStats?.low_count ?? 0) + Number(prodStats?.out_count ?? 0),
      outOfStockProductsCount: Number(prodStats?.out_count ?? 0),
      dailySeries,
      weeklySeries: weeklyRows.map((w) => ({
        label: w.wk,
        sales: round2(Number(w.sales)),
        bills: Number(w.bills),
      })),
      monthlySeries,
      recentTransactions: recentTxRows.map((r) => ({
        id: String(r.id),
        shopId: String(r.shop_id),
        transactionDate: String(r.transaction_date),
        transactionTime: String(r.transaction_time),
        type: String(r.type) as DashboardSummary['recentTransactions'][number]['type'],
        invoiceNumber: r.invoice_number ? String(r.invoice_number) : null,
        partyName: String(r.party_name || ''),
        employeeId: r.employee_id ? String(r.employee_id) : null,
        employeeCode: r.employee_code ? String(r.employee_code) : null,
        paymentMethod: String(r.payment_method) as DashboardSummary['recentTransactions'][number]['paymentMethod'],
        amount: Number(r.amount),
        status: String(r.status) as DashboardSummary['recentTransactions'][number]['status'],
        description: String(r.description || ''),
        referenceId: r.reference_id ? String(r.reference_id) : null,
        correctionReason: r.correction_reason ? String(r.correction_reason) : null,
        createdAt: String(r.created_at),
      })),
      bestSellingProducts: bestSellingRows.map((r) => ({
        productId: String(r.product_id),
        name: String(r.product_name),
        sku: String(r.sku),
        qtySold: Number(r.qty_sold),
        revenue: round2(Number(r.revenue)),
      })),
      employeeSalesSummary: empSummaryRows.map((r) => ({
        employeeCode: String(r.employee_code),
        name: String(r.employee_name),
        bills: Number(r.bills),
        totalSales: round2(Number(r.total_sales)),
      })),
      lowStockAlerts: lowStockRows.map((r) => ({
        id: String(r.id),
        shopId: String(r.shop_id),
        name: String(r.name),
        sku: String(r.sku),
        barcode: String(r.barcode || ''),
        category: String(r.category || 'General'),
        imageUrl: r.image_url ? String(r.image_url) : null,
        purchasePrice: Number(r.purchase_price),
        sellingPrice: Number(r.selling_price),
        gstRate: Number(r.gst_rate),
        availableQuantity: Number(r.available_quantity),
        minStockLevel: Number(r.min_stock_level),
        expiryDate: r.expiry_date ? String(r.expiry_date) : null,
        supplierId: r.supplier_id ? String(r.supplier_id) : null,
        supplierName: r.supplier_name ? String(r.supplier_name) : null,
        stockStatus: computeStockStatus(Number(r.available_quantity), Number(r.min_stock_level)),
        createdAt: String(r.created_at),
        updatedAt: String(r.updated_at),
      })),
      pendingCustomers: pendingCustRows.map((r) => ({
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
      })),
    };

    res.json(summary);
  } catch (err) {
    console.error('Dashboard error:', err);
    res.status(500).json({ error: 'Failed to load dashboard summary.' });
  }
});

// Employee restricted dashboard: only own sales, own bills, permitted inventory count
router.get('/employee', requireAuth, (req: AuthedRequest, res) => {
  try {
    const auth = req.auth!;
    const db = getDb();
    const todayStr = new Date().toISOString().slice(0, 10);

    const ownToday = db
      .prepare(
        `SELECT COUNT(*) as bills, COALESCE(SUM(grand_total), 0) as sales
         FROM invoices
         WHERE shop_id = ? AND employee_id = ? AND status != 'cancelled' AND substr(created_at, 1, 10) = ?`
      )
      .get(auth.shopId, auth.uid, todayStr) as { bills: number; sales: number };

    const ownTotal = db
      .prepare(
        `SELECT COUNT(*) as bills, COALESCE(SUM(grand_total), 0) as sales
         FROM invoices
         WHERE shop_id = ? AND employee_id = ? AND status != 'cancelled'`
      )
      .get(auth.shopId, auth.uid) as { bills: number; sales: number };

    const recentOwnBills = db
      .prepare(
        `SELECT id, invoice_number, customer_name, grand_total, amount_received, pending_balance, payment_method, status, created_at
         FROM invoices
         WHERE shop_id = ? AND employee_id = ?
         ORDER BY created_at DESC
         LIMIT 10`
      )
      .all(auth.shopId, auth.uid);

    const lowStockCount = auth.permissions.can_view_inventory
      ? (
          db
            .prepare(`SELECT COUNT(*) as cnt FROM products WHERE shop_id = ? AND available_quantity <= min_stock_level`)
            .get(auth.shopId) as { cnt: number }
        ).cnt
      : 0;

    res.json({
      todayBills: Number(ownToday?.bills ?? 0),
      todaySales: round2(Number(ownToday?.sales ?? 0)),
      totalBills: Number(ownTotal?.bills ?? 0),
      totalSales: round2(Number(ownTotal?.sales ?? 0)),
      lowStockCount: Number(lowStockCount),
      recentOwnBills,
    });
  } catch (err) {
    console.error('Employee dashboard error:', err);
    res.status(500).json({ error: 'Failed to load employee dashboard.' });
  }
});

export default router;
