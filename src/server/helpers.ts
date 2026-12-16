import { DatabaseSync } from 'node:sqlite';
import { generateId } from './security.ts';
import { computeStockStatus } from '../utils/calculations.ts';
import type { NotificationItem, TransactionType } from '../types/smartstock.ts';

export function formatDateTimeParts(iso: string): { date: string; time: string } {
  const d = new Date(iso);
  const date = d.toISOString().slice(0, 10);
  const time = d.toISOString().slice(11, 19);
  return { date, time };
}

export function createNotification(
  db: DatabaseSync,
  params: {
    shopId: string;
    eventType: NotificationItem['eventType'];
    title: string;
    message: string;
    severity?: NotificationItem['severity'];
  }
): void {
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO notifications (id, shop_id, event_type, title, message, severity, is_read, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 0, ?)`
  ).run(
    generateId('ntf'),
    params.shopId,
    params.eventType,
    params.title,
    params.message,
    params.severity || 'info',
    now
  );
}

export function checkAndNotifyProductStock(
  db: DatabaseSync,
  shopId: string,
  productName: string,
  qty: number,
  minStock: number,
  expiryDate?: string | null
): void {
  const status = computeStockStatus(qty, minStock);
  if (status === 'Out of Stock') {
    createNotification(db, {
      shopId,
      eventType: 'Out of Stock',
      title: `Out of Stock: ${productName}`,
      message: `${productName} has reached 0 units available. Restock immediately.`,
      severity: 'critical',
    });
  } else if (status === 'Low Stock') {
    createNotification(db, {
      shopId,
      eventType: 'Low Stock',
      title: `Low Stock Alert: ${productName}`,
      message: `${productName} is down to ${qty} units (minimum threshold: ${minStock}).`,
      severity: 'warning',
    });
  }

  if (expiryDate) {
    const expMs = Date.parse(expiryDate);
    const daysLeft = (expMs - Date.now()) / (1000 * 60 * 60 * 24);
    if (Number.isFinite(daysLeft) && daysLeft <= 14) {
      createNotification(db, {
        shopId,
        eventType: 'Product Expiry',
        title: daysLeft < 0 ? `Expired Product: ${productName}` : `Expiring Soon: ${productName}`,
        message:
          daysLeft < 0
            ? `${productName} expired on ${expiryDate}.`
            : `${productName} expires on ${expiryDate} (${Math.ceil(daysLeft)} days remaining).`,
        severity: daysLeft < 0 ? 'critical' : 'warning',
      });
    }
  }
}

export function logAudit(
  db: DatabaseSync,
  params: {
    shopId: string;
    actorId: string;
    actorRole: string;
    actorName: string;
    action: string;
    entityType: string;
    entityId: string;
    details?: Record<string, unknown>;
  }
): void {
  db.prepare(
    `INSERT INTO audit_logs (id, shop_id, actor_id, actor_role, actor_name, action, entity_type, entity_id, details_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    generateId('aud'),
    params.shopId,
    params.actorId,
    params.actorRole,
    params.actorName,
    params.action,
    params.entityType,
    params.entityId,
    JSON.stringify(params.details ?? {}),
    new Date().toISOString()
  );
}

export function logEmployeeActivity(
  db: DatabaseSync,
  params: {
    shopId: string;
    employeeId: string;
    action: string;
    description: string;
  }
): void {
  db.prepare(
    `INSERT INTO employee_activity_logs (id, shop_id, employee_id, action, description, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(
    generateId('act'),
    params.shopId,
    params.employeeId,
    params.action,
    params.description,
    new Date().toISOString()
  );
}

export function insertTransaction(
  db: DatabaseSync,
  params: {
    shopId: string;
    isoTimestamp?: string;
    type: TransactionType;
    invoiceNumber?: string | null;
    partyName: string;
    employeeId?: string | null;
    employeeCode?: string | null;
    paymentMethod: string;
    amount: number;
    status: 'completed' | 'pending' | 'cancelled' | 'corrected' | 'refunded';
    description: string;
    referenceId?: string | null;
    correctionReason?: string | null;
  }
): string {
  const ts = params.isoTimestamp || new Date().toISOString();
  const { date, time } = formatDateTimeParts(ts);
  const id = generateId('txn');
  db.prepare(
    `INSERT INTO transactions (
      id, shop_id, transaction_date, transaction_time, type, invoice_number, party_name,
      employee_id, employee_code, payment_method, amount, status, description, reference_id, correction_reason, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    params.shopId,
    date,
    time,
    params.type,
    params.invoiceNumber ?? null,
    params.partyName,
    params.employeeId ?? null,
    params.employeeCode ?? null,
    params.paymentMethod,
    params.amount,
    params.status,
    params.description,
    params.referenceId ?? null,
    params.correctionReason ?? null,
    ts
  );
  return id;
}

export type AuthAuditEventType = 'login' | 'logout' | 'register' | 'login_failed' | 'auto_logout';

export function logAuthAuditEvent(
  db: DatabaseSync,
  params: {
    eventType: AuthAuditEventType;
    actorRole: 'owner' | 'employee' | 'admin';
    actorId?: string | null;
    actorName: string;
    actorEmail?: string | null;
    employeeCode?: string | null;
    shopId?: string | null;
    shopName?: string | null;
    authMethod: string;
    ipAddress?: string;
    userAgent?: string;
    createdAt?: string;
  }
): void {
  const ts = params.createdAt || new Date().toISOString();
  db.prepare(
    `INSERT INTO auth_audit_events (
      id, event_type, actor_role, actor_id, actor_name, actor_email, employee_code,
      shop_id, shop_name, auth_method, ip_address, user_agent, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    generateId('aut'),
    params.eventType,
    params.actorRole,
    params.actorId ?? null,
    params.actorName,
    params.actorEmail ?? null,
    params.employeeCode ?? null,
    params.shopId ?? null,
    params.shopName ?? null,
    params.authMethod,
    params.ipAddress ?? '',
    params.userAgent ?? '',
    ts
  );
}

export function sweepTimedOutEmployeeSessions(db: DatabaseSync, shopId: string): void {
  const settings = db
    .prepare('SELECT session_inactivity_minutes FROM shop_settings WHERE shop_id = ?')
    .get(shopId) as { session_inactivity_minutes: number } | undefined;
  const timeoutMinutes = settings?.session_inactivity_minutes ?? 30;
  if (timeoutMinutes <= 0) return;

  const activeRows = db
    .prepare(
      `SELECT es.id, es.employee_id, es.login_at, es.last_activity_at, e.name as emp_name, e.employee_code, e.email as emp_email, s.name as shop_name
       FROM employee_sessions es
       JOIN employees e ON e.id = es.employee_id
       JOIN shops s ON s.id = es.shop_id
       WHERE es.shop_id = ? AND es.status = 'active'`
    )
    .all(shopId) as {
    id: string;
    employee_id: string;
    login_at: string;
    last_activity_at: string;
    emp_name: string;
    employee_code: string;
    emp_email: string;
    shop_name: string;
  }[];

  const nowMs = Date.now();
  for (const row of activeRows) {
    const lastMs = Date.parse(row.last_activity_at);
    if (nowMs - lastMs >= timeoutMinutes * 60 * 1000) {
      const duration = Math.max(0, Math.floor((lastMs - Date.parse(row.login_at)) / 1000));
      const newStatus = nowMs - lastMs >= timeoutMinutes * 2 * 60 * 1000 ? 'abandoned' : 'auto_closed';
      db.prepare(
        `UPDATE employee_sessions SET status = ?, logout_at = ?, duration_seconds = ? WHERE id = ?`
      ).run(newStatus, row.last_activity_at, duration, row.id);

      logAuthAuditEvent(db, {
        eventType: 'auto_logout',
        actorRole: 'employee',
        actorId: row.employee_id,
        actorName: row.emp_name,
        actorEmail: row.emp_email || null,
        employeeCode: row.employee_code,
        shopId,
        shopName: row.shop_name,
        authMethod: 'inactivity_timeout',
        createdAt: row.last_activity_at,
      });
    }
  }
}
