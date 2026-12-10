import type { PaymentMethod, PaymentPart, StockStatus } from '../types/smartstock';

export function round2(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function computeStockStatus(availableQuantity: number, minStockLevel: number): StockStatus {
  if (availableQuantity <= 0) return 'Out of Stock';
  if (availableQuantity <= minStockLevel) return 'Low Stock';
  return 'In Stock';
}

export interface BillLineInput {
  productId: string;
  quantity: number;
  unitPrice: number;
  costPrice: number;
  discountAmount?: number;
  gstRate?: number;
}

export interface ComputedBillLine {
  productId: string;
  quantity: number;
  unitPrice: number;
  costPrice: number;
  lineSubtotal: number;
  discountAmount: number;
  taxableAmount: number;
  gstRate: number;
  gstAmount: number;
  lineTotal: number;
}

export interface ComputedInvoiceTotals {
  items: ComputedBillLine[];
  subtotal: number;
  discountAmount: number;
  netSalesExclGst: number;
  gstAmount: number;
  grandTotal: number;
  cogs: number;
}

export function computeInvoiceTotals(
  lines: BillLineInput[],
  billDiscount = 0,
  gstEnabled = true
): ComputedInvoiceTotals {
  const safeBillDiscount = Math.max(0, round2(billDiscount));
  let subtotal = 0;
  let itemDiscounts = 0;
  let rawTaxableSum = 0;
  let cogs = 0;

  const preliminary = lines.map((line) => {
    const qty = Math.max(0, Number(line.quantity));
    const unitPrice = Math.max(0, Number(line.unitPrice));
    const costPrice = Math.max(0, Number(line.costPrice));
    const lineSubtotal = round2(qty * unitPrice);
    const lineDisc = Math.min(lineSubtotal, Math.max(0, round2(line.discountAmount ?? 0)));
    const preBillTaxable = round2(lineSubtotal - lineDisc);
    const gstRate = gstEnabled ? Math.max(0, Number(line.gstRate ?? 0)) : 0;

    subtotal = round2(subtotal + lineSubtotal);
    itemDiscounts = round2(itemDiscounts + lineDisc);
    rawTaxableSum = round2(rawTaxableSum + preBillTaxable);
    cogs = round2(cogs + qty * costPrice);

    return {
      productId: line.productId,
      quantity: qty,
      unitPrice,
      costPrice,
      lineSubtotal,
      discountAmount: lineDisc,
      preBillTaxable,
      gstRate,
    };
  });

  const appliedBillDiscount = Math.min(rawTaxableSum, safeBillDiscount);
  const billDiscountRatio = rawTaxableSum > 0 ? (rawTaxableSum - appliedBillDiscount) / rawTaxableSum : 1;

  let netSalesExclGst = 0;
  let gstAmount = 0;

  const items: ComputedBillLine[] = preliminary.map((item) => {
    const taxableAfterBillDisc = round2(item.preBillTaxable * billDiscountRatio);
    const itemGst = round2((taxableAfterBillDisc * item.gstRate) / 100);
    const lineTotal = round2(taxableAfterBillDisc + itemGst);

    netSalesExclGst = round2(netSalesExclGst + taxableAfterBillDisc);
    gstAmount = round2(gstAmount + itemGst);

    return {
      productId: item.productId,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
      costPrice: item.costPrice,
      lineSubtotal: item.lineSubtotal,
      discountAmount: item.discountAmount,
      taxableAmount: taxableAfterBillDisc,
      gstRate: item.gstRate,
      gstAmount: itemGst,
      lineTotal,
    };
  });

  const totalDiscount = round2(itemDiscounts + appliedBillDiscount);
  const grandTotal = round2(netSalesExclGst + gstAmount);

  return {
    items,
    subtotal,
    discountAmount: totalDiscount,
    netSalesExclGst,
    gstAmount,
    grandTotal,
    cogs,
  };
}

export interface PaymentAllocationResult {
  amountReceived: number;
  appliedToInvoice: number;
  pendingBalance: number;
  changeDue: number;
  appliedByMethod: Record<'Cash' | 'UPI' | 'Card' | 'Other', number>;
}

export function allocatePayment(
  grandTotal: number,
  paymentMethod: PaymentMethod,
  amountReceivedInput: number,
  splitParts: PaymentPart[] = []
): PaymentAllocationResult {
  const total = Math.max(0, round2(grandTotal));
  const appliedByMethod: Record<'Cash' | 'UPI' | 'Card' | 'Other', number> = {
    Cash: 0,
    UPI: 0,
    Card: 0,
    Other: 0,
  };

  if (paymentMethod === 'Split Payment') {
    const rawSum = round2(splitParts.reduce((acc, p) => acc + Math.max(0, round2(p.amount)), 0));
    const appliedToInvoice = Math.min(total, rawSum);
    const changeDue = round2(Math.max(0, rawSum - total));
    const pendingBalance = round2(Math.max(0, total - rawSum));

    // Allocate applied amount across split parts in order without double counting
    let remainingToApply = appliedToInvoice;
    for (const part of splitParts) {
      const partAmt = Math.max(0, round2(part.amount));
      const used = round2(Math.min(remainingToApply, partAmt));
      appliedByMethod[part.method] = round2(appliedByMethod[part.method] + used);
      remainingToApply = round2(remainingToApply - used);
    }

    return {
      amountReceived: rawSum,
      appliedToInvoice,
      pendingBalance,
      changeDue,
      appliedByMethod,
    };
  }

  const received = Math.max(0, round2(amountReceivedInput));
  const appliedToInvoice = Math.min(total, received);
  const changeDue = round2(Math.max(0, received - total));
  const pendingBalance = round2(Math.max(0, total - received));
  appliedByMethod[paymentMethod] = appliedToInvoice;

  return {
    amountReceived: received,
    appliedToInvoice,
    pendingBalance,
    changeDue,
    appliedByMethod,
  };
}

export function computeProfitAndLoss(params: {
  netSalesExclGst: number;
  refundsExclGst: number;
  cogsSold: number;
  cogsReturned: number;
  operatingExpenses: number;
}) {
  const effectiveSales = round2(Math.max(0, params.netSalesExclGst - params.refundsExclGst));
  const effectiveCogs = round2(Math.max(0, params.cogsSold - params.cogsReturned));
  const grossProfit = round2(effectiveSales - effectiveCogs);
  const netProfit = round2(grossProfit - Math.max(0, params.operatingExpenses));

  return {
    effectiveSales,
    effectiveCogs,
    grossProfit,
    netProfit,
  };
}

export function computeSessionDurationSeconds(loginAtIso: string, logoutAtIso: string): number {
  const startMs = Date.parse(loginAtIso);
  const endMs = Date.parse(logoutAtIso);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) return 0;
  return Math.max(0, Math.floor((endMs - startMs) / 1000));
}

export function formatDurationSeconds(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (hours > 0) return `${hours}h ${mins}m`;
  if (mins > 0) return `${mins}m ${secs}s`;
  return `${secs}s`;
}

export function isSessionTimedOut(
  lastActivityIso: string,
  nowIso: string,
  timeoutMinutes: number
): boolean {
  if (timeoutMinutes <= 0) return false;
  const lastMs = Date.parse(lastActivityIso);
  const nowMs = Date.parse(nowIso);
  if (!Number.isFinite(lastMs) || !Number.isFinite(nowMs)) return false;
  return nowMs - lastMs >= timeoutMinutes * 60 * 1000;
}

export function formatCurrency(amount: number, currencySymbol = '₹'): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  const formatted = Math.abs(safe).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return safe < 0 ? `-${currencySymbol}${formatted}` : `${currencySymbol}${formatted}`;
}
