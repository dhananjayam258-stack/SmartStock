import test from 'node:test';
import assert from 'node:assert/strict';
import {
  allocatePayment,
  computeInvoiceTotals,
  computeProfitAndLoss,
  computeSessionDurationSeconds,
  computeStockStatus,
  formatDurationSeconds,
  isSessionTimedOut,
} from './calculations';

test('computeStockStatus distinguishes In Stock, Low Stock, and Out of Stock', () => {
  assert.equal(computeStockStatus(100, 10), 'In Stock');
  assert.equal(computeStockStatus(10, 10), 'Low Stock');
  assert.equal(computeStockStatus(3, 10), 'Low Stock');
  assert.equal(computeStockStatus(0, 10), 'Out of Stock');
  assert.equal(computeStockStatus(-1, 10), 'Out of Stock');
});

test('computeInvoiceTotals calculates subtotal, discounts, GST, COGS, and grand total accurately', () => {
  const result = computeInvoiceTotals(
    [
      { productId: 'p1', quantity: 5, unitPrice: 60, costPrice: 40, discountAmount: 20, gstRate: 5 },
      { productId: 'p2', quantity: 2, unitPrice: 100, costPrice: 70, discountAmount: 0, gstRate: 18 },
    ],
    0,
    true
  );

  // p1: 5*60 = 300 - 20 = 280 taxable; 5% GST = 14; total = 294
  // p2: 2*100 = 200 taxable; 18% GST = 36; total = 236
  assert.equal(result.subtotal, 500);
  assert.equal(result.discountAmount, 20);
  assert.equal(result.netSalesExclGst, 480);
  assert.equal(result.gstAmount, 50);
  assert.equal(result.grandTotal, 530);
  assert.equal(result.cogs, 340); // 5*40 + 2*70
});

test('allocatePayment handles Split Payment without double counting and calculates pending/change', () => {
  const split = allocatePayment(530, 'Split Payment', 0, [
    { method: 'Cash', amount: 300 },
    { method: 'UPI', amount: 230 },
  ]);
  assert.equal(split.amountReceived, 530);
  assert.equal(split.appliedToInvoice, 530);
  assert.equal(split.pendingBalance, 0);
  assert.equal(split.changeDue, 0);
  assert.equal(split.appliedByMethod.Cash, 300);
  assert.equal(split.appliedByMethod.UPI, 230);

  const partial = allocatePayment(500, 'Cash', 350);
  assert.equal(partial.appliedToInvoice, 350);
  assert.equal(partial.pendingBalance, 150);
  assert.equal(partial.changeDue, 0);

  const overpaid = allocatePayment(500, 'Cash', 600);
  assert.equal(overpaid.appliedToInvoice, 500);
  assert.equal(overpaid.changeDue, 100);
  assert.equal(overpaid.pendingBalance, 0);
});

test('computeProfitAndLoss keeps GST separate and subtracts COGS and operating expenses', () => {
  const pnl = computeProfitAndLoss({
    netSalesExclGst: 10000,
    refundsExclGst: 500,
    cogsSold: 6000,
    cogsReturned: 300,
    operatingExpenses: 1200,
  });

  // effectiveSales = 9500, effectiveCogs = 5700 -> grossProfit = 3800 -> netProfit = 2600
  assert.equal(pnl.effectiveSales, 9500);
  assert.equal(pnl.effectiveCogs, 5700);
  assert.equal(pnl.grossProfit, 3800);
  assert.equal(pnl.netProfit, 2600);
});

test('session duration and timeout helpers compute accurate server-time bounds', () => {
  const secs = computeSessionDurationSeconds('2026-11-17T09:00:00.000Z', '2026-11-17T10:35:15.000Z');
  assert.equal(secs, 5715);
  assert.equal(formatDurationSeconds(secs), '1h 35m');
  assert.equal(isSessionTimedOut('2026-11-17T09:00:00.000Z', '2026-11-17T09:31:00.000Z', 30), true);
  assert.equal(isSessionTimedOut('2026-11-17T09:00:00.000Z', '2026-11-17T09:15:00.000Z', 30), false);
});
