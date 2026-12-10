import { Router } from 'express';
import { getDb, runInTransaction } from '../db.ts';
import {
  decryptSharePin,
  encryptSharePin,
  generateId,
  generateJoinCode,
  generatePin4,
  hashSecret,
  requireAuth,
  requireOwner,
  type AuthedRequest,
} from '../security.ts';
import { logAudit, sweepTimedOutEmployeeSessions } from '../helpers.ts';
import { computeSessionDurationSeconds } from '../../utils/calculations.ts';
import type { EmployeePermissions, EmployeeRecord } from '../../types/smartstock.ts';

const router = Router();

function generateUniqueEmployeeCode(): string {
  const db = getDb();
  for (let i = 0; i < 15; i++) {
    const num = Math.floor(1000 + Math.random() * 9000);
    const code = `EMP-${num}`;
    const exists = db.prepare('SELECT id FROM employees WHERE employee_code = ?').get(code);
    if (!exists) return code;
  }
  return `EMP-${Date.now().toString().slice(-6)}`;
}

function mapEmployeeRow(r: Record<string, unknown>, perms: Record<string, unknown> | undefined): EmployeeRecord {
  const permissions: EmployeePermissions = {
    can_view_inventory: Boolean(perms?.can_view_inventory ?? 1),
    can_edit_inventory: Boolean(perms?.can_edit_inventory ?? 0),
    can_bill: Boolean(perms?.can_bill ?? 1),
    can_view_own_sales: Boolean(perms?.can_view_own_sales ?? 1),
    can_manage_customers: Boolean(perms?.can_manage_customers ?? 1),
    can_record_payments: Boolean(perms?.can_record_payments ?? 1),
    can_process_returns: Boolean(perms?.can_process_returns ?? 0),
    can_view_reports: Boolean(perms?.can_view_reports ?? 0),
  };

  return {
    id: String(r.id),
    shopId: String(r.shop_id),
    employeeCode: String(r.employee_code),
    name: String(r.name),
    phone: String(r.phone || ''),
    email: String(r.email || ''),
    roleTitle: String(r.role_title || 'Cashier'),
    status: String(r.status) as 'active' | 'inactive',
    joiningDate: String(r.joining_date),
    sharePin: decryptSharePin(String(r.share_pin_enc || '')),
    permissions,
    totalBills: Number(r.total_bills ?? 0),
    totalSales: Number(r.total_sales ?? 0),
    isOnline: Boolean(Number(r.active_sessions ?? 0) > 0),
    lastLoginAt: r.last_login_at ? String(r.last_login_at) : null,
    createdAt: String(r.created_at),
  };
}

// Employee self-view: own sales & own activity logs (never exposes other employees or joinCode)
router.get('/my-activity', requireAuth, (req: AuthedRequest, res) => {
  try {
    const auth = req.auth!;
    const db = getDb();
    sweepTimedOutEmployeeSessions(db, auth.shopId);

    const sessions = db
      .prepare(
        `SELECT s.*, e.employee_code, e.name as employee_name
         FROM employee_sessions s
         JOIN employees e ON s.employee_id = e.id
         WHERE s.shop_id = ? AND s.employee_id = ?
         ORDER BY s.login_at DESC
         LIMIT 100`
      )
      .all(auth.shopId, auth.uid) as Record<string, unknown>[];

    const activities = db
      .prepare(
        `SELECT a.*, e.employee_code, e.name as employee_name
         FROM employee_activity_logs a
         JOIN employees e ON a.employee_id = e.id
         WHERE a.shop_id = ? AND a.employee_id = ?
         ORDER BY a.created_at DESC
         LIMIT 100`
      )
      .all(auth.shopId, auth.uid) as Record<string, unknown>[];

    const nowIso = new Date().toISOString();
    res.json({
      sessions: sessions.map((s) => ({
        id: String(s.id),
        shopId: String(s.shop_id),
        employeeId: String(s.employee_id),
        employeeCode: String(s.employee_code),
        employeeName: String(s.employee_name),
        loginAt: String(s.login_at),
        logoutAt: s.logout_at ? String(s.logout_at) : null,
        lastActivityAt: String(s.last_activity_at),
        durationSeconds:
          s.status === 'active'
            ? computeSessionDurationSeconds(String(s.login_at), nowIso)
            : Number(s.duration_seconds ?? 0),
        billsGenerated: Number(s.bills_generated ?? 0),
        totalSales: Number(s.total_sales ?? 0),
        status: String(s.status),
      })),
      activities: activities.map((a) => ({
        id: String(a.id),
        shopId: String(a.shop_id),
        employeeId: String(a.employee_id),
        employeeCode: String(a.employee_code),
        employeeName: String(a.employee_name),
        action: String(a.action),
        description: String(a.description),
        createdAt: String(a.created_at),
      })),
    });
  } catch (err) {
    console.error('My activity error:', err);
    res.status(500).json({ error: 'Failed to load activity history.' });
  }
});

// Owner-only: List all employees + owner-only Shop Join Code
router.get('/', requireAuth, requireOwner, (req: AuthedRequest, res) => {
  try {
    const auth = req.auth!;
    const db = getDb();
    sweepTimedOutEmployeeSessions(db, auth.shopId);

    const shopRow = db.prepare('SELECT join_code FROM shops WHERE id = ?').get(auth.shopId) as { join_code: string };

    const rows = db
      .prepare(
        `SELECT e.*,
          (SELECT COUNT(*) FROM invoices i WHERE i.employee_id = e.id AND i.status != 'cancelled') as total_bills,
          (SELECT COALESCE(SUM(i.grand_total), 0) FROM invoices i WHERE i.employee_id = e.id AND i.status != 'cancelled') as total_sales,
          (SELECT COUNT(*) FROM employee_sessions s WHERE s.employee_id = e.id AND s.status = 'active') as active_sessions,
          (SELECT MAX(login_at) FROM employee_sessions s WHERE s.employee_id = e.id) as last_login_at
         FROM employees e
         WHERE e.shop_id = ?
         ORDER BY e.created_at DESC`
      )
      .all(auth.shopId) as Record<string, unknown>[];

    const employees = rows.map((r) => {
      const perms = db
        .prepare('SELECT * FROM employee_permissions WHERE employee_id = ?')
        .get(String(r.id)) as Record<string, unknown> | undefined;
      return mapEmployeeRow(r, perms);
    });

    res.json({
      joinCode: shopRow.join_code,
      employees,
    });
  } catch (err) {
    console.error('List employees error:', err);
    res.status(500).json({ error: 'Failed to load employees.' });
  }
});

// Owner-only: Regenerate Shop Join Code
router.post('/join-code/regenerate', requireAuth, requireOwner, (req: AuthedRequest, res) => {
  try {
    const auth = req.auth!;
    const db = getDb();
    let newCode = generateJoinCode();
    for (let i = 0; i < 10; i++) {
      const existing = db.prepare('SELECT id FROM shops WHERE join_code = ?').get(newCode);
      if (!existing) break;
      newCode = generateJoinCode();
    }

    db.prepare('UPDATE shops SET join_code = ? WHERE id = ?').run(newCode, auth.shopId);
    logAudit(db, {
      shopId: auth.shopId,
      actorId: auth.uid,
      actorRole: 'owner',
      actorName: auth.name,
      action: 'JOIN_CODE_REGENERATED',
      entityType: 'shop',
      entityId: auth.shopId,
    });
    res.json({ joinCode: newCode });
  } catch (err) {
    console.error('Regenerate join code error:', err);
    res.status(500).json({ error: 'Failed to regenerate join code.' });
  }
});

// Owner-only: Create Employee
router.post('/', requireAuth, requireOwner, (req: AuthedRequest, res) => {
  try {
    const auth = req.auth!;
    const {
      name,
      phone = '',
      email = '',
      roleTitle = 'Cashier',
      password,
      pin,
      joiningDate,
      permissions = {},
    } = req.body ?? {};

    if (!name?.trim() || !password) {
      res.status(400).json({ error: 'Employee name and temporary password are required.' });
      return;
    }
    if (String(password).length < 4) {
      res.status(400).json({ error: 'Password must be at least 4 characters.' });
      return;
    }

    const cleanPin = String(pin || generatePin4()).trim();
    if (!/^\d{4,6}$/.test(cleanPin)) {
      res.status(400).json({ error: 'Login PIN must be 4 to 6 digits.' });
      return;
    }

    const employeeId = generateId('emp');
    const employeeCode = generateUniqueEmployeeCode();
    const now = new Date().toISOString();
    const joinDt = joiningDate ? String(joiningDate) : now.slice(0, 10);

    const passwordHash = hashSecret(String(password));
    const pinHash = hashSecret(cleanPin);
    const sharePinEnc = encryptSharePin(cleanPin);

    const created = runInTransaction((tx) => {
      tx.prepare(
        `INSERT INTO employees (
          id, shop_id, employee_code, name, phone, email, role_title,
          password_hash, pin_hash, share_pin_enc, status, joining_date, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)`
      ).run(
        employeeId,
        auth.shopId,
        employeeCode,
        String(name).trim(),
        String(phone).trim(),
        String(email).trim(),
        String(roleTitle || 'Cashier').trim(),
        passwordHash,
        pinHash,
        sharePinEnc,
        joinDt,
        now,
        now
      );

      tx.prepare(
        `INSERT INTO employee_permissions (
          employee_id, can_view_inventory, can_edit_inventory, can_bill,
          can_view_own_sales, can_manage_customers, can_record_payments,
          can_process_returns, can_view_reports
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        employeeId,
        permissions.can_view_inventory !== false ? 1 : 0,
        permissions.can_edit_inventory ? 1 : 0,
        permissions.can_bill !== false ? 1 : 0,
        permissions.can_view_own_sales !== false ? 1 : 0,
        permissions.can_manage_customers !== false ? 1 : 0,
        permissions.can_record_payments !== false ? 1 : 0,
        permissions.can_process_returns ? 1 : 0,
        permissions.can_view_reports ? 1 : 0
      );

      logAudit(tx, {
        shopId: auth.shopId,
        actorId: auth.uid,
        actorRole: 'owner',
        actorName: auth.name,
        action: 'EMPLOYEE_CREATED',
        entityType: 'employee',
        entityId: employeeId,
        details: { employeeCode, name: String(name).trim() },
      });

      const empRow = tx.prepare('SELECT * FROM employees WHERE id = ?').get(employeeId) as Record<string, unknown>;
      const permRow = tx
        .prepare('SELECT * FROM employee_permissions WHERE employee_id = ?')
        .get(employeeId) as Record<string, unknown>;
      return mapEmployeeRow(empRow, permRow);
    });

    res.status(201).json({ employee: created });
  } catch (err) {
    console.error('Create employee error:', err);
    res.status(500).json({ error: 'Failed to create employee.' });
  }
});

// Owner-only: Update Employee & Permissions
router.put('/:id', requireAuth, requireOwner, (req: AuthedRequest, res) => {
  try {
    const auth = req.auth!;
    const employeeId = req.params.id;
    const { name, phone = '', email = '', roleTitle = 'Cashier', status = 'active', permissions } = req.body ?? {};

    if (!name?.trim()) {
      res.status(400).json({ error: 'Employee name is required.' });
      return;
    }

    const updated = runInTransaction((tx) => {
      const existing = tx
        .prepare('SELECT * FROM employees WHERE id = ? AND shop_id = ?')
        .get(employeeId, auth.shopId);
      if (!existing) throw new Error('NOT_FOUND');

      const now = new Date().toISOString();
      const nextStatus = status === 'inactive' ? 'inactive' : 'active';

      tx.prepare(
        `UPDATE employees SET name = ?, phone = ?, email = ?, role_title = ?, status = ?, updated_at = ?
         WHERE id = ? AND shop_id = ?`
      ).run(
        String(name).trim(),
        String(phone).trim(),
        String(email).trim(),
        String(roleTitle || 'Cashier').trim(),
        nextStatus,
        now,
        employeeId,
        auth.shopId
      );

      if (nextStatus === 'inactive') {
        // Immediately close active sessions if deactivated
        const actives = tx
          .prepare(`SELECT id, login_at FROM employee_sessions WHERE employee_id = ? AND status = 'active'`)
          .all(employeeId) as { id: string; login_at: string }[];
        for (const s of actives) {
          const dur = computeSessionDurationSeconds(s.login_at, now);
          tx.prepare(
            `UPDATE employee_sessions SET status = 'closed', logout_at = ?, duration_seconds = ? WHERE id = ?`
          ).run(now, dur, s.id);
        }
      }

      if (permissions && typeof permissions === 'object') {
        tx.prepare(
          `UPDATE employee_permissions SET
            can_view_inventory = ?, can_edit_inventory = ?, can_bill = ?,
            can_view_own_sales = ?, can_manage_customers = ?, can_record_payments = ?,
            can_process_returns = ?, can_view_reports = ?
           WHERE employee_id = ?`
        ).run(
          permissions.can_view_inventory ? 1 : 0,
          permissions.can_edit_inventory ? 1 : 0,
          permissions.can_bill ? 1 : 0,
          permissions.can_view_own_sales ? 1 : 0,
          permissions.can_manage_customers ? 1 : 0,
          permissions.can_record_payments ? 1 : 0,
          permissions.can_process_returns ? 1 : 0,
          permissions.can_view_reports ? 1 : 0,
          employeeId
        );
      }

      const empRow = tx.prepare('SELECT * FROM employees WHERE id = ?').get(employeeId) as Record<string, unknown>;
      const permRow = tx
        .prepare('SELECT * FROM employee_permissions WHERE employee_id = ?')
        .get(employeeId) as Record<string, unknown>;
      return mapEmployeeRow(empRow, permRow);
    });

    res.json({ employee: updated });
  } catch (err) {
    if (err instanceof Error && err.message === 'NOT_FOUND') {
      res.status(404).json({ error: 'Employee not found.' });
      return;
    }
    console.error('Update employee error:', err);
    res.status(500).json({ error: 'Failed to update employee.' });
  }
});

// Owner-only: Reset Password and/or PIN
router.post('/:id/reset-credentials', requireAuth, requireOwner, (req: AuthedRequest, res) => {
  try {
    const auth = req.auth!;
    const employeeId = req.params.id;
    const { password, pin } = req.body ?? {};
    const db = getDb();

    const emp = db.prepare('SELECT * FROM employees WHERE id = ? AND shop_id = ?').get(employeeId, auth.shopId);
    if (!emp) {
      res.status(404).json({ error: 'Employee not found.' });
      return;
    }

    const now = new Date().toISOString();
    if (password) {
      if (String(password).length < 4) {
        res.status(400).json({ error: 'Password must be at least 4 characters.' });
        return;
      }
      db.prepare('UPDATE employees SET password_hash = ?, updated_at = ? WHERE id = ?').run(
        hashSecret(String(password)),
        now,
        employeeId
      );
    }

    if (pin) {
      const cleanPin = String(pin).trim();
      if (!/^\d{4,6}$/.test(cleanPin)) {
        res.status(400).json({ error: 'PIN must be 4 to 6 digits.' });
        return;
      }
      db.prepare('UPDATE employees SET pin_hash = ?, share_pin_enc = ?, updated_at = ? WHERE id = ?').run(
        hashSecret(cleanPin),
        encryptSharePin(cleanPin),
        now,
        employeeId
      );
    }

    const empRow = db.prepare('SELECT * FROM employees WHERE id = ?').get(employeeId) as Record<string, unknown>;
    const permRow = db
      .prepare('SELECT * FROM employee_permissions WHERE employee_id = ?')
      .get(employeeId) as Record<string, unknown>;

    res.json({ employee: mapEmployeeRow(empRow, permRow) });
  } catch (err) {
    console.error('Reset credentials error:', err);
    res.status(500).json({ error: 'Failed to reset credentials.' });
  }
});

// Owner-only: Complete Employee Time Logs, Sessions & Activity
router.get('/time-logs', requireAuth, requireOwner, (req: AuthedRequest, res) => {
  try {
    const auth = req.auth!;
    const db = getDb();
    sweepTimedOutEmployeeSessions(db, auth.shopId);

    const employeeId = String(req.query.employeeId || '').trim();
    const params: string[] = [auth.shopId];
    let filterSql = 's.shop_id = ?';
    if (employeeId) {
      filterSql += ' AND s.employee_id = ?';
      params.push(employeeId);
    }

    const sessions = db
      .prepare(
        `SELECT s.*, e.employee_code, e.name as employee_name
         FROM employee_sessions s
         JOIN employees e ON s.employee_id = e.id
         WHERE ${filterSql}
         ORDER BY s.login_at DESC
         LIMIT 250`
      )
      .all(...params) as Record<string, unknown>[];

    const actParams: string[] = [auth.shopId];
    let actFilter = 'a.shop_id = ?';
    if (employeeId) {
      actFilter += ' AND a.employee_id = ?';
      actParams.push(employeeId);
    }

    const activities = db
      .prepare(
        `SELECT a.*, e.employee_code, e.name as employee_name
         FROM employee_activity_logs a
         JOIN employees e ON a.employee_id = e.id
         WHERE ${actFilter}
         ORDER BY a.created_at DESC
         LIMIT 200`
      )
      .all(...actParams) as Record<string, unknown>[];

    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const todayStr = nowIso.slice(0, 10);
    const weekAgoMs = nowMs - 7 * 24 * 60 * 60 * 1000;
    const monthAgoMs = nowMs - 30 * 24 * 60 * 60 * 1000;

    const summaryMap = new Map<
      string,
      {
        employeeId: string;
        employeeCode: string;
        employeeName: string;
        dailySeconds: number;
        weeklySeconds: number;
        monthlySeconds: number;
        billsGenerated: number;
        totalSales: number;
        isOnline: boolean;
      }
    >();

    const mappedSessions = sessions.map((s) => {
      const empId = String(s.employee_id);
      const dur =
        s.status === 'active'
          ? computeSessionDurationSeconds(String(s.login_at), nowIso)
          : Number(s.duration_seconds ?? 0);

      if (!summaryMap.has(empId)) {
        summaryMap.set(empId, {
          employeeId: empId,
          employeeCode: String(s.employee_code),
          employeeName: String(s.employee_name),
          dailySeconds: 0,
          weeklySeconds: 0,
          monthlySeconds: 0,
          billsGenerated: 0,
          totalSales: 0,
          isOnline: false,
        });
      }
      const agg = summaryMap.get(empId)!;
      const loginMs = Date.parse(String(s.login_at));
      if (String(s.login_at).slice(0, 10) === todayStr) agg.dailySeconds += dur;
      if (loginMs >= weekAgoMs) agg.weeklySeconds += dur;
      if (loginMs >= monthAgoMs) agg.monthlySeconds += dur;
      agg.billsGenerated += Number(s.bills_generated ?? 0);
      agg.totalSales += Number(s.total_sales ?? 0);
      if (s.status === 'active') agg.isOnline = true;

      return {
        id: String(s.id),
        shopId: String(s.shop_id),
        employeeId: empId,
        employeeCode: String(s.employee_code),
        employeeName: String(s.employee_name),
        loginAt: String(s.login_at),
        logoutAt: s.logout_at ? String(s.logout_at) : null,
        lastActivityAt: String(s.last_activity_at),
        durationSeconds: dur,
        billsGenerated: Number(s.bills_generated ?? 0),
        totalSales: Number(s.total_sales ?? 0),
        status: String(s.status),
      };
    });

    res.json({
      sessions: mappedSessions,
      summaries: Array.from(summaryMap.values()),
      activities: activities.map((a) => ({
        id: String(a.id),
        shopId: String(a.shop_id),
        employeeId: String(a.employee_id),
        employeeCode: String(a.employee_code),
        employeeName: String(a.employee_name),
        action: String(a.action),
        description: String(a.description),
        createdAt: String(a.created_at),
      })),
    });
  } catch (err) {
    console.error('Time logs error:', err);
    res.status(500).json({ error: 'Failed to load employee time logs.' });
  }
});

export default router;
