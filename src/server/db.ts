import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const DATA_DIR = path.resolve(process.cwd(), 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });

const DB_PATH = path.join(DATA_DIR, 'smartstock.db');

declare global {
  var _smartstockDb: DatabaseSync | undefined;
}

function createDatabase(): DatabaseSync {
  const db = new DatabaseSync(DB_PATH);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');
  runMigrations(db);
  return db;
}

export function getDb(): DatabaseSync {
  if (!global._smartstockDb) {
    global._smartstockDb = createDatabase();
  }
  return global._smartstockDb;
}

export function runInTransaction<T>(fn: (db: DatabaseSync) => T): T {
  const db = getDb();
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn(db);
    db.exec('COMMIT');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // Ignore rollback error if transaction already closed
    }
    throw err;
  }
}

function runMigrations(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      firebase_uid TEXT UNIQUE,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT,
      phone TEXT NOT NULL DEFAULT '',
      role TEXT NOT NULL DEFAULT 'owner',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS shops (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      address TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL DEFAULT '',
      gstin TEXT NOT NULL DEFAULT '',
      logo_url TEXT,
      join_code TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS shop_settings (
      shop_id TEXT PRIMARY KEY REFERENCES shops(id) ON DELETE CASCADE,
      default_gst_rate REAL NOT NULL DEFAULT 5,
      gst_enabled INTEGER NOT NULL DEFAULT 1,
      invoice_prefix TEXT NOT NULL DEFAULT 'INV',
      invoice_footer TEXT NOT NULL DEFAULT 'Thank you for your business.',
      upi_id TEXT NOT NULL DEFAULT '',
      accepted_methods_json TEXT NOT NULL DEFAULT '["Cash","UPI","Card","Split Payment","Other"]',
      session_inactivity_minutes INTEGER NOT NULL DEFAULT 30,
      opening_balance REAL NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS employees (
      id TEXT PRIMARY KEY,
      shop_id TEXT NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
      employee_code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      phone TEXT NOT NULL DEFAULT '',
      email TEXT NOT NULL DEFAULT '',
      role_title TEXT NOT NULL DEFAULT 'Cashier',
      password_hash TEXT NOT NULL,
      pin_hash TEXT NOT NULL,
      share_pin_enc TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
      joining_date TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS employee_permissions (
      employee_id TEXT PRIMARY KEY REFERENCES employees(id) ON DELETE CASCADE,
      can_view_inventory INTEGER NOT NULL DEFAULT 1,
      can_edit_inventory INTEGER NOT NULL DEFAULT 0,
      can_bill INTEGER NOT NULL DEFAULT 1,
      can_view_own_sales INTEGER NOT NULL DEFAULT 1,
      can_manage_customers INTEGER NOT NULL DEFAULT 1,
      can_record_payments INTEGER NOT NULL DEFAULT 1,
      can_process_returns INTEGER NOT NULL DEFAULT 0,
      can_view_reports INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS employee_sessions (
      id TEXT PRIMARY KEY,
      shop_id TEXT NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
      employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
      login_at TEXT NOT NULL,
      logout_at TEXT,
      last_activity_at TEXT NOT NULL,
      duration_seconds INTEGER NOT NULL DEFAULT 0,
      bills_generated INTEGER NOT NULL DEFAULT 0,
      total_sales REAL NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'closed', 'auto_closed', 'abandoned'))
    );

    CREATE TABLE IF NOT EXISTS employee_activity_logs (
      id TEXT PRIMARY KEY,
      shop_id TEXT NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
      employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
      action TEXT NOT NULL,
      description TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS categories (
      id TEXT PRIMARY KEY,
      shop_id TEXT NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(shop_id, name)
    );

    CREATE TABLE IF NOT EXISTS suppliers (
      id TEXT PRIMARY KEY,
      shop_id TEXT NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      phone TEXT NOT NULL DEFAULT '',
      email TEXT NOT NULL DEFAULT '',
      address TEXT NOT NULL DEFAULT '',
      total_purchases REAL NOT NULL DEFAULT 0,
      amount_paid REAL NOT NULL DEFAULT 0,
      pending_amount REAL NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS products (
      id TEXT PRIMARY KEY,
      shop_id TEXT NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      sku TEXT NOT NULL,
      barcode TEXT NOT NULL DEFAULT '',
      category TEXT NOT NULL DEFAULT 'General',
      image_url TEXT,
      purchase_price REAL NOT NULL DEFAULT 0,
      selling_price REAL NOT NULL DEFAULT 0,
      gst_rate REAL NOT NULL DEFAULT 5,
      available_quantity REAL NOT NULL DEFAULT 0 CHECK (available_quantity >= 0),
      min_stock_level REAL NOT NULL DEFAULT 10,
      expiry_date TEXT,
      supplier_id TEXT REFERENCES suppliers(id) ON DELETE SET NULL,
      stock_status TEXT NOT NULL DEFAULT 'Out of Stock',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(shop_id, sku)
    );

    CREATE TABLE IF NOT EXISTS stock_movements (
      id TEXT PRIMARY KEY,
      shop_id TEXT NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
      product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
      movement_type TEXT NOT NULL CHECK (movement_type IN ('sale', 'purchase', 'adjustment', 'return', 'cancellation', 'initial')),
      quantity_change REAL NOT NULL,
      previous_quantity REAL NOT NULL,
      new_quantity REAL NOT NULL,
      reference_id TEXT,
      reason TEXT NOT NULL DEFAULT '',
      actor_name TEXT NOT NULL,
      actor_id TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS customers (
      id TEXT PRIMARY KEY,
      shop_id TEXT NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      phone TEXT NOT NULL DEFAULT '',
      address TEXT NOT NULL DEFAULT '',
      total_purchases REAL NOT NULL DEFAULT 0,
      amount_paid REAL NOT NULL DEFAULT 0,
      pending_amount REAL NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS purchases (
      id TEXT PRIMARY KEY,
      shop_id TEXT NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
      supplier_id TEXT NOT NULL REFERENCES suppliers(id) ON DELETE RESTRICT,
      invoice_number TEXT NOT NULL,
      total_amount REAL NOT NULL,
      amount_paid REAL NOT NULL,
      pending_amount REAL NOT NULL,
      payment_method TEXT NOT NULL,
      purchase_date TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS purchase_items (
      id TEXT PRIMARY KEY,
      purchase_id TEXT NOT NULL REFERENCES purchases(id) ON DELETE CASCADE,
      product_id TEXT NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
      product_name TEXT NOT NULL,
      quantity REAL NOT NULL,
      purchase_price REAL NOT NULL,
      line_total REAL NOT NULL
    );

    CREATE TABLE IF NOT EXISTS supplier_payments (
      id TEXT PRIMARY KEY,
      shop_id TEXT NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
      supplier_id TEXT NOT NULL REFERENCES suppliers(id) ON DELETE RESTRICT,
      purchase_id TEXT REFERENCES purchases(id) ON DELETE SET NULL,
      amount REAL NOT NULL,
      payment_method TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      payment_date TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS invoices (
      id TEXT PRIMARY KEY,
      shop_id TEXT NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
      invoice_number TEXT NOT NULL,
      customer_id TEXT REFERENCES customers(id) ON DELETE SET NULL,
      customer_name TEXT NOT NULL DEFAULT 'Walk-in Customer',
      customer_phone TEXT NOT NULL DEFAULT '',
      employee_id TEXT REFERENCES employees(id) ON DELETE SET NULL,
      employee_code TEXT NOT NULL DEFAULT 'OWNER',
      employee_name TEXT NOT NULL DEFAULT 'Owner',
      subtotal REAL NOT NULL,
      discount_amount REAL NOT NULL DEFAULT 0,
      net_sales_excl_gst REAL NOT NULL,
      gst_amount REAL NOT NULL DEFAULT 0,
      cogs REAL NOT NULL DEFAULT 0,
      grand_total REAL NOT NULL,
      amount_received REAL NOT NULL DEFAULT 0,
      pending_balance REAL NOT NULL DEFAULT 0,
      change_due REAL NOT NULL DEFAULT 0,
      payment_method TEXT NOT NULL,
      payment_parts_json TEXT NOT NULL DEFAULT '[]',
      status TEXT NOT NULL DEFAULT 'completed' CHECK (status IN ('completed', 'cancelled', 'refunded', 'partially_returned')),
      cancellation_reason TEXT,
      created_at TEXT NOT NULL,
      UNIQUE(shop_id, invoice_number)
    );

    CREATE TABLE IF NOT EXISTS invoice_items (
      id TEXT PRIMARY KEY,
      invoice_id TEXT NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
      product_id TEXT NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
      product_name TEXT NOT NULL,
      sku TEXT NOT NULL,
      quantity REAL NOT NULL,
      returned_quantity REAL NOT NULL DEFAULT 0,
      unit_price REAL NOT NULL,
      cost_price REAL NOT NULL,
      discount_amount REAL NOT NULL DEFAULT 0,
      gst_rate REAL NOT NULL DEFAULT 0,
      gst_amount REAL NOT NULL DEFAULT 0,
      line_total REAL NOT NULL
    );

    CREATE TABLE IF NOT EXISTS payments (
      id TEXT PRIMARY KEY,
      shop_id TEXT NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
      invoice_id TEXT REFERENCES invoices(id) ON DELETE SET NULL,
      customer_id TEXT REFERENCES customers(id) ON DELETE SET NULL,
      payment_method TEXT NOT NULL,
      amount REAL NOT NULL,
      reference TEXT NOT NULL DEFAULT '',
      actor_id TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS expenses (
      id TEXT PRIMARY KEY,
      shop_id TEXT NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
      expense_date TEXT NOT NULL,
      category TEXT NOT NULL,
      amount REAL NOT NULL,
      payment_method TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      receipt_url TEXT,
      actor_name TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS returns (
      id TEXT PRIMARY KEY,
      shop_id TEXT NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
      invoice_id TEXT NOT NULL REFERENCES invoices(id) ON DELETE RESTRICT,
      product_id TEXT NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
      quantity REAL NOT NULL,
      refund_amount REAL NOT NULL,
      excl_gst_amount REAL NOT NULL,
      gst_amount REAL NOT NULL,
      cost_amount REAL NOT NULL,
      reason TEXT NOT NULL DEFAULT '',
      actor_id TEXT NOT NULL,
      actor_name TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS refunds (
      id TEXT PRIMARY KEY,
      shop_id TEXT NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
      invoice_id TEXT NOT NULL REFERENCES invoices(id) ON DELETE RESTRICT,
      return_id TEXT REFERENCES returns(id) ON DELETE SET NULL,
      customer_id TEXT REFERENCES customers(id) ON DELETE SET NULL,
      amount REAL NOT NULL,
      payment_method TEXT NOT NULL,
      reason TEXT NOT NULL DEFAULT '',
      actor_id TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS transactions (
      id TEXT PRIMARY KEY,
      shop_id TEXT NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
      transaction_date TEXT NOT NULL,
      transaction_time TEXT NOT NULL,
      type TEXT NOT NULL CHECK (type IN ('Sales', 'Purchases', 'Expenses', 'Customer Payments', 'Supplier Payments', 'Refunds', 'Returns', 'Cash Adjustments')),
      invoice_number TEXT,
      party_name TEXT NOT NULL DEFAULT '',
      employee_id TEXT,
      employee_code TEXT,
      payment_method TEXT NOT NULL,
      amount REAL NOT NULL,
      status TEXT NOT NULL DEFAULT 'completed' CHECK (status IN ('completed', 'pending', 'cancelled', 'corrected', 'refunded')),
      description TEXT NOT NULL DEFAULT '',
      reference_id TEXT,
      correction_reason TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      shop_id TEXT NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
      event_type TEXT NOT NULL,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      severity TEXT NOT NULL DEFAULT 'info' CHECK (severity IN ('info', 'warning', 'critical')),
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      shop_id TEXT NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
      actor_id TEXT NOT NULL,
      actor_role TEXT NOT NULL,
      actor_name TEXT NOT NULL,
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      details_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS platform_admin_credentials (
      email TEXT PRIMARY KEY,
      name TEXT NOT NULL DEFAULT 'Platform Admin',
      password_hash TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS auth_audit_events (
      id TEXT PRIMARY KEY,
      event_type TEXT NOT NULL CHECK (event_type IN ('login', 'logout', 'register', 'login_failed', 'auto_logout')),
      actor_role TEXT NOT NULL CHECK (actor_role IN ('owner', 'employee', 'admin')),
      actor_id TEXT,
      actor_name TEXT NOT NULL,
      actor_email TEXT,
      employee_code TEXT,
      shop_id TEXT,
      shop_name TEXT,
      auth_method TEXT NOT NULL,
      ip_address TEXT NOT NULL DEFAULT '',
      user_agent TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_products_shop ON products(shop_id);
    CREATE INDEX IF NOT EXISTS idx_products_search ON products(shop_id, name, sku, barcode);
    CREATE INDEX IF NOT EXISTS idx_invoices_shop_date ON invoices(shop_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_transactions_shop_date ON transactions(shop_id, transaction_date, created_at);
    CREATE INDEX IF NOT EXISTS idx_employees_shop ON employees(shop_id);
    CREATE INDEX IF NOT EXISTS idx_employees_code ON employees(employee_code);
    CREATE INDEX IF NOT EXISTS idx_emp_sessions_shop ON employee_sessions(shop_id, employee_id, login_at);
    CREATE INDEX IF NOT EXISTS idx_stock_movements_prod ON stock_movements(shop_id, product_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_customers_shop ON customers(shop_id, name, phone);
    CREATE INDEX IF NOT EXISTS idx_suppliers_shop ON suppliers(shop_id, name);
    CREATE INDEX IF NOT EXISTS idx_expenses_shop_date ON expenses(shop_id, expense_date);
    CREATE INDEX IF NOT EXISTS idx_notifications_shop ON notifications(shop_id, is_read, created_at);
    CREATE INDEX IF NOT EXISTS idx_auth_audit_created ON auth_audit_events(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_auth_audit_role ON auth_audit_events(actor_role, event_type, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_auth_audit_shop ON auth_audit_events(shop_id, created_at DESC);
  `);
}
