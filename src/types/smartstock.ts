export type UserRole = 'owner' | 'employee';

export type StockStatus = 'In Stock' | 'Low Stock' | 'Out of Stock';

export type PaymentMethod = 'Cash' | 'UPI' | 'Card' | 'Split Payment' | 'Other';

export type ExpenseCategory =
  | 'Rent'
  | 'Electricity'
  | 'Water'
  | 'Employee Salary'
  | 'Transport'
  | 'Maintenance'
  | 'Packaging'
  | 'Internet'
  | 'Other';

export type TransactionType =
  | 'Sales'
  | 'Purchases'
  | 'Expenses'
  | 'Customer Payments'
  | 'Supplier Payments'
  | 'Refunds'
  | 'Returns'
  | 'Cash Adjustments';

export interface EmployeePermissions {
  can_view_inventory: boolean;
  can_edit_inventory: boolean;
  can_bill: boolean;
  can_view_own_sales: boolean;
  can_manage_customers: boolean;
  can_record_payments: boolean;
  can_process_returns: boolean;
  can_view_reports: boolean;
}

export interface ShopInfo {
  id: string;
  name: string;
  address: string;
  phone: string;
  gstin: string;
  logoUrl: string | null;
  joinCode?: string; // Only returned to owners!
  createdAt: string;
}

export interface ShopSettings {
  shopId: string;
  defaultGstRate: number;
  gstEnabled: boolean;
  invoicePrefix: string;
  invoiceFooter: string;
  upiId: string;
  acceptedMethods: PaymentMethod[];
  sessionInactivityMinutes: number;
  openingBalance: number;
}

export interface AuthUser {
  id: string;
  role: UserRole;
  name: string;
  email: string | null;
  employeeCode?: string;
  shopId: string;
  permissions: EmployeePermissions;
  sessionId?: string;
}

export interface AuthSessionResponse {
  user: AuthUser;
  shop: ShopInfo;
  settings: ShopSettings;
}

export interface Category {
  id: string;
  shopId: string;
  name: string;
  createdAt: string;
}

export interface Product {
  id: string;
  shopId: string;
  name: string;
  sku: string;
  barcode: string;
  category: string;
  imageUrl: string | null;
  purchasePrice: number;
  sellingPrice: number;
  gstRate: number;
  availableQuantity: number;
  minStockLevel: number;
  expiryDate: string | null;
  supplierId: string | null;
  supplierName: string | null;
  stockStatus: StockStatus;
  createdAt: string;
  updatedAt: string;
}

export interface StockMovement {
  id: string;
  shopId: string;
  productId: string;
  productName: string;
  sku: string;
  movementType: 'sale' | 'purchase' | 'adjustment' | 'return' | 'cancellation' | 'initial';
  quantityChange: number;
  previousQuantity: number;
  newQuantity: number;
  referenceId: string | null;
  reason: string;
  actorName: string;
  actorId: string;
  createdAt: string;
}

export interface Customer {
  id: string;
  shopId: string;
  name: string;
  phone: string;
  address: string;
  totalPurchases: number;
  amountPaid: number;
  pendingAmount: number;
  createdAt: string;
  updatedAt: string;
}

export interface Supplier {
  id: string;
  shopId: string;
  name: string;
  phone: string;
  email: string;
  address: string;
  totalPurchases: number;
  amountPaid: number;
  pendingAmount: number;
  createdAt: string;
}

export interface PurchaseItem {
  id: string;
  productId: string;
  productName: string;
  quantity: number;
  purchasePrice: number;
  lineTotal: number;
}

export interface Purchase {
  id: string;
  shopId: string;
  supplierId: string;
  supplierName: string;
  invoiceNumber: string;
  totalAmount: number;
  amountPaid: number;
  pendingAmount: number;
  paymentMethod: PaymentMethod;
  purchaseDate: string;
  notes: string;
  items: PurchaseItem[];
  createdAt: string;
}

export interface InvoiceItem {
  id: string;
  productId: string;
  productName: string;
  sku: string;
  quantity: number;
  returnedQuantity: number;
  unitPrice: number;
  costPrice: number;
  discountAmount: number;
  gstRate: number;
  gstAmount: number;
  lineTotal: number;
}

export interface PaymentPart {
  method: Exclude<PaymentMethod, 'Split Payment'>;
  amount: number;
  reference?: string;
}

export interface Invoice {
  id: string;
  shopId: string;
  invoiceNumber: string;
  customerId: string | null;
  customerName: string;
  customerPhone: string;
  employeeId: string | null;
  employeeCode: string;
  employeeName: string;
  subtotal: number;
  discountAmount: number;
  netSalesExclGst: number;
  gstAmount: number;
  grandTotal: number;
  amountReceived: number;
  pendingBalance: number;
  changeDue: number;
  paymentMethod: PaymentMethod;
  paymentParts: PaymentPart[];
  status: 'completed' | 'cancelled' | 'refunded' | 'partially_returned';
  cancellationReason: string | null;
  items: InvoiceItem[];
  createdAt: string;
}

export interface Expense {
  id: string;
  shopId: string;
  expenseDate: string;
  category: ExpenseCategory;
  amount: number;
  paymentMethod: PaymentMethod;
  description: string;
  receiptUrl: string | null;
  actorName: string;
  createdAt: string;
  updatedAt: string;
}

export interface TransactionRecord {
  id: string;
  shopId: string;
  transactionDate: string;
  transactionTime: string;
  type: TransactionType;
  invoiceNumber: string | null;
  partyName: string;
  employeeId: string | null;
  employeeCode: string | null;
  paymentMethod: PaymentMethod;
  amount: number;
  status: 'completed' | 'pending' | 'cancelled' | 'corrected' | 'refunded';
  description: string;
  referenceId: string | null;
  correctionReason: string | null;
  createdAt: string;
}

export interface EmployeeRecord {
  id: string;
  shopId: string;
  employeeCode: string;
  name: string;
  phone: string;
  email: string;
  roleTitle: string;
  status: 'active' | 'inactive';
  joiningDate: string;
  sharePin: string; // Only returned to owners for sharing with Join Code!
  permissions: EmployeePermissions;
  totalBills: number;
  totalSales: number;
  isOnline: boolean;
  lastLoginAt: string | null;
  createdAt: string;
}

export interface EmployeeSessionRecord {
  id: string;
  shopId: string;
  employeeId: string;
  employeeCode: string;
  employeeName: string;
  loginAt: string;
  logoutAt: string | null;
  lastActivityAt: string;
  durationSeconds: number;
  billsGenerated: number;
  totalSales: number;
  status: 'active' | 'closed' | 'auto_closed' | 'abandoned';
}

export interface EmployeeActivityLog {
  id: string;
  shopId: string;
  employeeId: string;
  employeeCode: string;
  employeeName: string;
  action: string;
  description: string;
  createdAt: string;
}

export interface NotificationItem {
  id: string;
  shopId: string;
  eventType:
    | 'Low Stock'
    | 'Out of Stock'
    | 'Product Expiry'
    | 'Pending Customer Payments'
    | 'Pending Supplier Payments'
    | 'Employee Login'
    | 'Employee Logout'
    | 'Unusual Stock Adjustments'
    | 'Important Financial Changes';
  title: string;
  message: string;
  severity: 'info' | 'warning' | 'critical';
  isRead: boolean;
  createdAt: string;
}

export interface DashboardSummary {
  totalProducts: number;
  totalStockQuantity: number;
  totalStockValue: number;
  todaysSales: number;
  totalRevenue: number;
  totalExpenses: number;
  grossProfit: number;
  netProfit: number;
  cashReceived: number;
  upiReceived: number;
  cardReceived: number;
  otherReceived: number;
  pendingCustomerPayments: number;
  lowStockProductsCount: number;
  outOfStockProductsCount: number;
  dailySeries: { label: string; sales: number; expenses: number; profit: number }[];
  weeklySeries: { label: string; sales: number; bills: number }[];
  monthlySeries: { label: string; revenue: number; expenses: number; netProfit: number }[];
  recentTransactions: TransactionRecord[];
  bestSellingProducts: { productId: string; name: string; sku: string; qtySold: number; revenue: number }[];
  employeeSalesSummary: { employeeCode: string; name: string; bills: number; totalSales: number }[];
  lowStockAlerts: Product[];
  pendingCustomers: Customer[];
}

export interface FinanceSummary {
  totalSalesGross: number;
  totalDiscounts: number;
  netSalesExclGst: number;
  gstCollected: number;
  cogs: number;
  grossProfit: number;
  operatingExpenses: number;
  customerRefunds: number;
  netProfit: number;
  cashReceived: number;
  upiReceived: number;
  cardReceived: number;
  splitPaymentsTotal: number;
  otherReceived: number;
  totalMoneyReceived: number;
  pendingCustomerPayments: number;
  totalPurchases: number;
  supplierPayments: number;
  pendingSupplierPayments: number;
  openingBalance: number;
  cashAdjustments: number;
  closingBalance: number;
}

export interface PlatformAdminUser {
  email: string;
  name: string;
  role: 'platform_admin';
  authMethod: 'google' | 'password';
}

export interface AdminOverviewStats {
  totalShops: number;
  myOwnShops: number;
  totalOwners: number;
  totalEmployees: number;
  activeStaffShifts: number;
  totalLogins: number;
  totalLogouts: number;
  totalAuthEvents: number;
}

export interface AdminShopSummary {
  id: string;
  ownerId: string;
  name: string;
  address: string;
  phone: string;
  gstin: string;
  joinCode: string;
  ownerName: string;
  ownerEmail: string;
  isMyShop: boolean;
  productCount: number;
  employeeCount: number;
  invoiceCount: number;
  totalSales: number;
  activeSessions: number;
  createdAt: string;
}

export interface AuthAuditEventRecord {
  id: string;
  eventType: 'login' | 'logout' | 'register' | 'login_failed' | 'auto_logout';
  actorRole: 'owner' | 'employee' | 'admin';
  actorId: string | null;
  actorName: string;
  actorEmail: string | null;
  employeeCode: string | null;
  shopId: string | null;
  shopName: string | null;
  authMethod: string;
  ipAddress: string;
  createdAt: string;
}

