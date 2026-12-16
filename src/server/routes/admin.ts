import { Router } from 'express';
import { getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import firebaseConfig from '../../../firebase-applet-config.json' with { type: 'json' };
import { getDb, runInTransaction } from '../db.ts';
import {
  ADMIN_SESSION_COOKIE_NAME,
  clearAdminSessionCookie,
  clearSessionCookie,
  generateId,
  generateJoinCode,
  hashSecret,
  OWNER_PERMISSIONS,
  parseCookies,
  PLATFORM_ADMIN_EMAIL,
  requirePlatformAdmin,
  SESSION_COOKIE_NAME,
  setAdminSessionCookie,
  setSessionCookie,
  signAdminSessionToken,
  signSessionToken,
  verifyAdminSessionToken,
  verifyPlaintextConstantTime,
  verifySecret,
  verifySessionToken,
  type AdminAuthedRequest,
} from '../security.ts';
import { logAudit, logAuthAuditEvent } from '../helpers.ts';
import type { AuthSessionResponse, ShopInfo, ShopSettings } from '../../types/smartstock.ts';

if (!getApps().length) {
  initializeApp({ projectId: firebaseConfig.projectId });
}

const router = Router();

function generateUniqueJoinCode(): string {
  const db = getDb();
  for (let i = 0; i < 10; i++) {
    const code = generateJoinCode();
    const existing = db.prepare('SELECT id FROM shops WHERE join_code = ?').get(code);
    if (!existing) return code;
  }
  return `SS-${Date.now().toString(36).toUpperCase().slice(-6)}`;
}

function buildShopAndSettings(shopId: string): { shop: ShopInfo; settings: ShopSettings } {
  const db = getDb();
  const s = db.prepare('SELECT * FROM shops WHERE id = ?').get(shopId) as Record<string, unknown>;
  const st = db.prepare('SELECT * FROM shop_settings WHERE shop_id = ?').get(shopId) as Record<string, unknown>;

  const shop: ShopInfo = {
    id: String(s.id),
    name: String(s.name),
    address: String(s.address || ''),
    phone: String(s.phone || ''),
    gstin: String(s.gstin || ''),
    logoUrl: s.logo_url ? String(s.logo_url) : null,
    joinCode: String(s.join_code),
    createdAt: String(s.created_at),
  };

  const settings: ShopSettings = {
    shopId,
    defaultGstRate: Number(st?.default_gst_rate ?? 5),
    gstEnabled: Boolean(st?.gst_enabled ?? 1),
    invoicePrefix: String(st?.invoice_prefix ?? 'INV'),
    invoiceFooter: String(st?.invoice_footer ?? 'Thank you for your business.'),
    upiId: String(st?.upi_id ?? ''),
    acceptedMethods: JSON.parse(
      String(st?.accepted_methods_json ?? '["Cash","UPI","Card","Split Payment","Other"]')
    ),
    sessionInactivityMinutes: Number(st?.session_inactivity_minutes ?? 30),
    openingBalance: Number(st?.opening_balance ?? 0),
  };

  return { shop, settings };
}

function isSameOriginAllowed(req: AdminAuthedRequest): boolean {
  const origin = req.headers.origin;
  const host = (req.headers['x-forwarded-host'] as string | undefined) || req.headers.host;
  if (!origin || !host) return true;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

// Public admin auth status (never leaks user/shop data when unauthenticated)
router.get('/auth/status', (req, res) => {
  const db = getDb();
  const envPasscode = (process.env.ADMIN_PASSCODE || '').trim();
  const credRow = db
    .prepare('SELECT email FROM platform_admin_credentials WHERE email = ?')
    .get(PLATFORM_ADMIN_EMAIL) as { email: string } | undefined;

  const cookies = parseCookies(req.headers.cookie);
  const rawToken = cookies[ADMIN_SESSION_COOKIE_NAME];
  const session = rawToken ? verifyAdminSessionToken(rawToken) : null;

  res.json({
    authenticated: Boolean(session),
    adminEmail: PLATFORM_ADMIN_EMAIL,
    hasConfiguredPassword: Boolean(envPasscode || credRow),
    envPasscodeActive: Boolean(envPasscode),
    admin: session
      ? {
          email: session.email,
          name: session.name,
          role: 'platform_admin',
          authMethod: session.authMethod,
        }
      : null,
  });
});

// First-run password claim if ADMIN_PASSCODE env is unset and no DB credential exists yet
router.post('/auth/claim', (req: AdminAuthedRequest, res) => {
  if (!isSameOriginAllowed(req)) {
    res.status(403).json({ error: 'Cross-origin request blocked.' });
    return;
  }

  try {
    const envPasscode = (process.env.ADMIN_PASSCODE || '').trim();
    if (envPasscode) {
      res.status(409).json({ error: 'Admin password is managed by server environment configuration.' });
      return;
    }

    const { email, name = 'Dhananjaya M', password } = req.body ?? {};
    const cleanEmail = String(email || '').trim().toLowerCase();

    if (cleanEmail !== PLATFORM_ADMIN_EMAIL) {
      res.status(403).json({ error: `Only ${PLATFORM_ADMIN_EMAIL} can claim Platform Admin access.` });
      return;
    }

    if (!password || String(password).length < 8) {
      res.status(400).json({ error: 'Admin password must be at least 8 characters.' });
      return;
    }

    const cleanName = String(name || 'Dhananjaya M').trim() || 'Dhananjaya M';
    const passwordHash = hashSecret(String(password));
    const now = new Date().toISOString();

    const conflict = runInTransaction((tx) => {
      const existing = tx
        .prepare('SELECT email FROM platform_admin_credentials WHERE email = ?')
        .get(PLATFORM_ADMIN_EMAIL);
      if (existing) {
        return true;
      }

      tx.prepare(
        `INSERT INTO platform_admin_credentials (email, name, password_hash, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?)`
      ).run(PLATFORM_ADMIN_EMAIL, cleanName, passwordHash, now, now);

      logAuthAuditEvent(tx, {
        eventType: 'register',
        actorRole: 'admin',
        actorId: PLATFORM_ADMIN_EMAIL,
        actorName: cleanName,
        actorEmail: PLATFORM_ADMIN_EMAIL,
        authMethod: 'admin_password',
        ipAddress: String(req.ip || ''),
        userAgent: String(req.headers['user-agent'] || '').slice(0, 240),
        createdAt: now,
      });
      return false;
    });

    if (conflict) {
      res.status(409).json({ error: 'Admin password is already set up. Please sign in.' });
      return;
    }

    const token = signAdminSessionToken({
      email: PLATFORM_ADMIN_EMAIL,
      name: cleanName,
      authMethod: 'password',
    });
    setAdminSessionCookie(res, token);

    res.status(201).json({
      admin: {
        email: PLATFORM_ADMIN_EMAIL,
        name: cleanName,
        role: 'platform_admin',
        authMethod: 'password',
      },
    });
  } catch (err) {
    console.error('Admin claim error:', err);
    res.status(500).json({ error: 'Failed to set up admin password.' });
  }
});

// Admin Email + Password login (restricted exclusively to dhananjaya.m258@gmail.com)
router.post('/auth/login', (req: AdminAuthedRequest, res) => {
  if (!isSameOriginAllowed(req)) {
    res.status(403).json({ error: 'Cross-origin request blocked.' });
    return;
  }

  try {
    const { email, password } = req.body ?? {};
    const cleanEmail = String(email || '').trim().toLowerCase();
    const rawPassword = String(password || '');
    const db = getDb();

    if (cleanEmail !== PLATFORM_ADMIN_EMAIL) {
      logAuthAuditEvent(db, {
        eventType: 'login_failed',
        actorRole: 'admin',
        actorName: cleanEmail || 'Unknown',
        actorEmail: cleanEmail || null,
        authMethod: 'admin_password',
        ipAddress: String(req.ip || ''),
        userAgent: String(req.headers['user-agent'] || '').slice(0, 240),
      });
      res.status(403).json({ error: `Access denied. Only ${PLATFORM_ADMIN_EMAIL} is authorized.` });
      return;
    }

    if (!rawPassword) {
      res.status(400).json({ error: 'Password is required.' });
      return;
    }

    const envPasscode = (process.env.ADMIN_PASSCODE || '').trim();
    const credRow = db
      .prepare('SELECT email, name, password_hash FROM platform_admin_credentials WHERE email = ?')
      .get(PLATFORM_ADMIN_EMAIL) as { email: string; name: string; password_hash: string } | undefined;

    let valid = false;
    let adminName = credRow?.name || 'Dhananjaya M';

    if (envPasscode) {
      valid = verifyPlaintextConstantTime(rawPassword, envPasscode);
    } else if (credRow) {
      valid = verifySecret(rawPassword, credRow.password_hash);
    } else {
      res.status(400).json({ error: 'Admin password has not been set up yet. Complete first-run setup or use Google Sign-In.' });
      return;
    }

    if (!valid) {
      logAuthAuditEvent(db, {
        eventType: 'login_failed',
        actorRole: 'admin',
        actorId: PLATFORM_ADMIN_EMAIL,
        actorName: adminName,
        actorEmail: PLATFORM_ADMIN_EMAIL,
        authMethod: 'admin_password',
        ipAddress: String(req.ip || ''),
        userAgent: String(req.headers['user-agent'] || '').slice(0, 240),
      });
      res.status(401).json({ error: 'Invalid admin password.' });
      return;
    }

    logAuthAuditEvent(db, {
      eventType: 'login',
      actorRole: 'admin',
      actorId: PLATFORM_ADMIN_EMAIL,
      actorName: adminName,
      actorEmail: PLATFORM_ADMIN_EMAIL,
      authMethod: 'admin_password',
      ipAddress: String(req.ip || ''),
      userAgent: String(req.headers['user-agent'] || '').slice(0, 240),
    });

    const token = signAdminSessionToken({
      email: PLATFORM_ADMIN_EMAIL,
      name: adminName,
      authMethod: 'password',
    });
    setAdminSessionCookie(res, token);

    res.json({
      admin: {
        email: PLATFORM_ADMIN_EMAIL,
        name: adminName,
        role: 'platform_admin',
        authMethod: 'password',
      },
    });
  } catch (err) {
    console.error('Admin password login error:', err);
    res.status(500).json({ error: 'Admin login failed.' });
  }
});

// Admin Google Sign-In via Firebase ID Token (strictly dhananjaya.m258@gmail.com)
router.post('/auth/google', async (req: AdminAuthedRequest, res) => {
  if (!isSameOriginAllowed(req)) {
    res.status(403).json({ error: 'Cross-origin request blocked.' });
    return;
  }

  try {
    const { idToken } = req.body ?? {};
    if (!idToken) {
      res.status(400).json({ error: 'Firebase ID token is required.' });
      return;
    }

    const decoded = await getAuth().verifyIdToken(String(idToken));
    const email = (decoded.email || '').trim().toLowerCase();
    const name = decoded.name || 'Dhananjaya M';
    const db = getDb();

    if (!decoded.email_verified || email !== PLATFORM_ADMIN_EMAIL) {
      logAuthAuditEvent(db, {
        eventType: 'login_failed',
        actorRole: 'admin',
        actorId: decoded.uid,
        actorName: name,
        actorEmail: email || null,
        authMethod: 'admin_google',
        ipAddress: String(req.ip || ''),
        userAgent: String(req.headers['user-agent'] || '').slice(0, 240),
      });
      res.status(403).json({
        error: `Access denied. Only verified ${PLATFORM_ADMIN_EMAIL} can sign into the Admin Dashboard.`,
      });
      return;
    }

    logAuthAuditEvent(db, {
      eventType: 'login',
      actorRole: 'admin',
      actorId: decoded.uid,
      actorName: name,
      actorEmail: email,
      authMethod: 'admin_google',
      ipAddress: String(req.ip || ''),
      userAgent: String(req.headers['user-agent'] || '').slice(0, 240),
    });

    const token = signAdminSessionToken({
      email,
      name,
      authMethod: 'google',
    });
    setAdminSessionCookie(res, token);

    res.json({
      admin: {
        email,
        name,
        role: 'platform_admin',
        authMethod: 'google',
      },
    });
  } catch (err) {
    console.error('Admin Google auth error:', err);
    res.status(401).json({ error: 'Unable to verify Google Sign-In for Admin.' });
  }
});

// Admin Logout
router.post('/auth/logout', (req: AdminAuthedRequest, res) => {
  try {
    const cookies = parseCookies(req.headers.cookie);
    const rawToken = cookies[ADMIN_SESSION_COOKIE_NAME];
    const session = rawToken ? verifyAdminSessionToken(rawToken) : null;
    if (session) {
      const db = getDb();
      logAuthAuditEvent(db, {
        eventType: 'logout',
        actorRole: 'admin',
        actorId: session.email,
        actorName: session.name,
        actorEmail: session.email,
        authMethod: session.authMethod === 'google' ? 'admin_google' : 'admin_password',
        ipAddress: String(req.ip || ''),
        userAgent: String(req.headers['user-agent'] || '').slice(0, 240),
      });
    }
  } catch (err) {
    console.error('Admin logout error:', err);
  } finally {
    clearAdminSessionCookie(res);
    res.json({ ok: true });
  }
});

// Admin Overview: platform summary + all shops + recent auth events
router.get('/overview', requirePlatformAdmin, (_req, res) => {
  const db = getDb();

  const shopsRows = db
    .prepare(
      `SELECT
        s.id, s.owner_id, s.name, s.address, s.phone, s.gstin, s.join_code, s.created_at,
        u.name AS owner_name, u.email AS owner_email,
        (SELECT COUNT(*) FROM products p WHERE p.shop_id = s.id) AS product_count,
        (SELECT COUNT(*) FROM employees e WHERE e.shop_id = s.id) AS employee_count,
        (SELECT COUNT(*) FROM invoices i WHERE i.shop_id = s.id AND i.status != 'cancelled') AS invoice_count,
        (SELECT COALESCE(SUM(i.grand_total), 0) FROM invoices i WHERE i.shop_id = s.id AND i.status != 'cancelled') AS total_sales,
        (SELECT COUNT(*) FROM employee_sessions es WHERE es.shop_id = s.id AND es.status = 'active') AS active_sessions
       FROM shops s
       JOIN users u ON u.id = s.owner_id
       ORDER BY s.created_at DESC`
    )
    .all() as Record<string, unknown>[];

  const shops = shopsRows.map((r) => ({
    id: String(r.id),
    ownerId: String(r.owner_id),
    name: String(r.name),
    address: String(r.address || ''),
    phone: String(r.phone || ''),
    gstin: String(r.gstin || ''),
    joinCode: String(r.join_code),
    ownerName: String(r.owner_name),
    ownerEmail: String(r.owner_email),
    isMyShop: String(r.owner_email).toLowerCase() === PLATFORM_ADMIN_EMAIL,
    productCount: Number(r.product_count ?? 0),
    employeeCount: Number(r.employee_count ?? 0),
    invoiceCount: Number(r.invoice_count ?? 0),
    totalSales: Number(r.total_sales ?? 0),
    activeSessions: Number(r.active_sessions ?? 0),
    createdAt: String(r.created_at),
  }));

  const statsRow = db
    .prepare(
      `SELECT
        (SELECT COUNT(*) FROM users) AS total_owners,
        (SELECT COUNT(*) FROM employees) AS total_employees,
        (SELECT COUNT(*) FROM employee_sessions WHERE status = 'active') AS active_staff_shifts,
        (SELECT COUNT(*) FROM auth_audit_events WHERE event_type IN ('login', 'register')) AS total_logins,
        (SELECT COUNT(*) FROM auth_audit_events WHERE event_type IN ('logout', 'auto_logout')) AS total_logouts,
        (SELECT COUNT(*) FROM auth_audit_events) AS total_auth_events`
    )
    .get() as Record<string, unknown>;

  res.json({
    stats: {
      totalShops: shops.length,
      myOwnShops: shops.filter((s) => s.isMyShop).length,
      totalOwners: Number(statsRow.total_owners ?? 0),
      totalEmployees: Number(statsRow.total_employees ?? 0),
      activeStaffShifts: Number(statsRow.active_staff_shifts ?? 0),
      totalLogins: Number(statsRow.total_logins ?? 0),
      totalLogouts: Number(statsRow.total_logouts ?? 0),
      totalAuthEvents: Number(statsRow.total_auth_events ?? 0),
    },
    shops,
  });
});

// Admin-only Global Login & Logout Activity Feed
router.get('/auth-events', requirePlatformAdmin, (req, res) => {
  const db = getDb();
  const { eventType, actorRole, shopId, startDate, endDate, search, limit = '200' } = req.query as Record<
    string,
    string | undefined
  >;

  const where: string[] = [];
  const params: (string | number)[] = [];

  if (eventType && eventType !== 'all') {
    where.push('event_type = ?');
    params.push(eventType);
  }
  if (actorRole && actorRole !== 'all') {
    where.push('actor_role = ?');
    params.push(actorRole);
  }
  if (shopId && shopId !== 'all') {
    where.push('shop_id = ?');
    params.push(shopId);
  }
  if (startDate) {
    where.push('substr(created_at, 1, 10) >= ?');
    params.push(startDate);
  }
  if (endDate) {
    where.push('substr(created_at, 1, 10) <= ?');
    params.push(endDate);
  }
  if (search?.trim()) {
    const q = `%${search.trim().toLowerCase()}%`;
    where.push(
      `(LOWER(actor_name) LIKE ? OR LOWER(COALESCE(actor_email, '')) LIKE ? OR LOWER(COALESCE(employee_code, '')) LIKE ? OR LOWER(COALESCE(shop_name, '')) LIKE ?)`
    );
    params.push(q, q, q, q);
  }

  const maxLimit = Math.min(500, Math.max(10, Number(limit) || 200));
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

  const rows = db
    .prepare(
      `SELECT id, event_type, actor_role, actor_id, actor_name, actor_email, employee_code,
              shop_id, shop_name, auth_method, ip_address, user_agent, created_at
       FROM auth_audit_events
       ${whereSql}
       ORDER BY created_at DESC
       LIMIT ?`
    )
    .all(...params, maxLimit) as Record<string, unknown>[];

  const events = rows.map((r) => ({
    id: String(r.id),
    eventType: String(r.event_type),
    actorRole: String(r.actor_role),
    actorId: r.actor_id ? String(r.actor_id) : null,
    actorName: String(r.actor_name),
    actorEmail: r.actor_email ? String(r.actor_email) : null,
    employeeCode: r.employee_code ? String(r.employee_code) : null,
    shopId: r.shop_id ? String(r.shop_id) : null,
    shopName: r.shop_name ? String(r.shop_name) : null,
    authMethod: String(r.auth_method),
    ipAddress: String(r.ip_address || ''),
    createdAt: String(r.created_at),
  }));

  res.json({ events });
});

// Admin creates a new shop (defaults to Admin's own email dhananjaya.m258@gmail.com)
router.post('/shops', requirePlatformAdmin, (req: AdminAuthedRequest, res) => {
  try {
    const {
      shopName,
      phone = '',
      address = '',
      gstin = '',
      ownerName,
      ownerEmail,
      ownerPassword,
    } = req.body ?? {};

    const cleanShopName = String(shopName || '').trim();
    if (!cleanShopName) {
      res.status(400).json({ error: 'Shop name is required.' });
      return;
    }

    const cleanOwnerEmail = String(ownerEmail || PLATFORM_ADMIN_EMAIL).trim().toLowerCase();
    if (!cleanOwnerEmail.includes('@')) {
      res.status(400).json({ error: 'Valid owner email is required.' });
      return;
    }

    const cleanOwnerName =
      String(ownerName || '').trim() ||
      (cleanOwnerEmail === PLATFORM_ADMIN_EMAIL ? req.adminAuth?.name || 'Dhananjaya M' : cleanOwnerEmail.split('@')[0]);

    if (ownerPassword && String(ownerPassword).length < 6) {
      res.status(400).json({ error: 'Owner password must be at least 6 characters.' });
      return;
    }

    const shopId = generateId('shp');
    const joinCode = generateUniqueJoinCode();
    const now = new Date().toISOString();

    const created = runInTransaction((tx) => {
      let ownerUser = tx
        .prepare('SELECT id, name, email FROM users WHERE email = ?')
        .get(cleanOwnerEmail) as { id: string; name: string; email: string } | undefined;

      if (!ownerUser) {
        const userId = generateId('usr');
        const passwordHash = ownerPassword ? hashSecret(String(ownerPassword)) : null;
        tx.prepare(
          `INSERT INTO users (id, name, email, password_hash, phone, role, created_at)
           VALUES (?, ?, ?, ?, ?, 'owner', ?)`
        ).run(userId, cleanOwnerName, cleanOwnerEmail, passwordHash, String(phone).trim(), now);
        ownerUser = { id: userId, name: cleanOwnerName, email: cleanOwnerEmail };
      } else if (ownerPassword) {
        tx.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(
          hashSecret(String(ownerPassword)),
          ownerUser.id
        );
      }

      tx.prepare(
        `INSERT INTO shops (id, owner_id, name, address, phone, gstin, join_code, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        shopId,
        ownerUser.id,
        cleanShopName,
        String(address).trim(),
        String(phone).trim(),
        String(gstin).trim(),
        joinCode,
        now
      );

      tx.prepare(`INSERT INTO shop_settings (shop_id, updated_at) VALUES (?, ?)`).run(shopId, now);

      logAudit(tx, {
        shopId,
        actorId: PLATFORM_ADMIN_EMAIL,
        actorRole: 'admin',
        actorName: req.adminAuth?.name || 'Platform Admin',
        action: 'ADMIN_CREATED_SHOP',
        entityType: 'shop',
        entityId: shopId,
        details: { shopName: cleanShopName, ownerEmail: cleanOwnerEmail },
      });

      return { shopId, joinCode, ownerUser };
    });

    res.status(201).json({
      shop: {
        id: created.shopId,
        ownerId: created.ownerUser.id,
        name: cleanShopName,
        address: String(address).trim(),
        phone: String(phone).trim(),
        gstin: String(gstin).trim(),
        joinCode: created.joinCode,
        ownerName: created.ownerUser.name,
        ownerEmail: created.ownerUser.email,
        isMyShop: created.ownerUser.email.toLowerCase() === PLATFORM_ADMIN_EMAIL,
        productCount: 0,
        employeeCount: 0,
        invoiceCount: 0,
        totalSales: 0,
        activeSessions: 0,
        createdAt: now,
      },
    });
  } catch (err) {
    console.error('Admin create shop error:', err);
    res.status(500).json({ error: 'Failed to create shop.' });
  }
});

// Admin enters one of their own shops directly as owner
router.post('/shops/:shopId/enter', requirePlatformAdmin, (req: AdminAuthedRequest, res) => {
  const { shopId } = req.params;
  const db = getDb();

  const row = db
    .prepare(
      `SELECT s.id, s.name, s.owner_id, u.name AS owner_name, u.email AS owner_email
       FROM shops s
       JOIN users u ON u.id = s.owner_id
       WHERE s.id = ?`
    )
    .get(shopId) as
    | { id: string; name: string; owner_id: string; owner_name: string; owner_email: string }
    | undefined;

  if (!row) {
    res.status(404).json({ error: 'Shop not found.' });
    return;
  }

  if (row.owner_email.toLowerCase() !== PLATFORM_ADMIN_EMAIL) {
    res.status(403).json({
      error: `Only shops owned by ${PLATFORM_ADMIN_EMAIL} can be opened directly from the Admin Dashboard.`,
    });
    return;
  }

  logAuthAuditEvent(db, {
    eventType: 'login',
    actorRole: 'owner',
    actorId: row.owner_id,
    actorName: row.owner_name,
    actorEmail: row.owner_email,
    shopId: row.id,
    shopName: row.name,
    authMethod: 'admin_enter_shop',
    ipAddress: String(req.ip || ''),
    userAgent: String(req.headers['user-agent'] || '').slice(0, 240),
  });

  const token = signSessionToken({ uid: row.owner_id, role: 'owner', shopId: row.id });
  setSessionCookie(res, token);

  const { shop, settings } = buildShopAndSettings(row.id);
  res.json({
    user: {
      id: row.owner_id,
      role: 'owner',
      name: row.owner_name,
      email: row.owner_email,
      shopId: row.id,
      permissions: OWNER_PERMISSIONS,
    },
    shop,
    settings,
  } satisfies AuthSessionResponse);
});

// Admin deletes any shop completely in foreign-key-safe transaction order
router.delete('/shops/:shopId', requirePlatformAdmin, (req: AdminAuthedRequest, res) => {
  try {
    const { shopId } = req.params;
    const db = getDb();

    const target = db
      .prepare(
        `SELECT s.id, s.name, s.owner_id, u.email AS owner_email
         FROM shops s
         JOIN users u ON u.id = s.owner_id
         WHERE s.id = ?`
      )
      .get(shopId) as { id: string; name: string; owner_id: string; owner_email: string } | undefined;

    if (!target) {
      res.status(404).json({ error: 'Shop not found.' });
      return;
    }

    runInTransaction((tx) => {
      tx.prepare('DELETE FROM refunds WHERE shop_id = ?').run(shopId);
      tx.prepare('DELETE FROM returns WHERE shop_id = ?').run(shopId);
      tx.prepare('DELETE FROM invoice_items WHERE invoice_id IN (SELECT id FROM invoices WHERE shop_id = ?)').run(shopId);
      tx.prepare('DELETE FROM purchase_items WHERE purchase_id IN (SELECT id FROM purchases WHERE shop_id = ?)').run(shopId);
      tx.prepare('DELETE FROM supplier_payments WHERE shop_id = ?').run(shopId);
      tx.prepare('DELETE FROM payments WHERE shop_id = ?').run(shopId);
      tx.prepare('DELETE FROM purchases WHERE shop_id = ?').run(shopId);
      tx.prepare('DELETE FROM invoices WHERE shop_id = ?').run(shopId);
      tx.prepare('DELETE FROM stock_movements WHERE shop_id = ?').run(shopId);
      tx.prepare('DELETE FROM transactions WHERE shop_id = ?').run(shopId);
      tx.prepare('DELETE FROM expenses WHERE shop_id = ?').run(shopId);
      tx.prepare('DELETE FROM products WHERE shop_id = ?').run(shopId);
      tx.prepare('DELETE FROM categories WHERE shop_id = ?').run(shopId);
      tx.prepare('DELETE FROM suppliers WHERE shop_id = ?').run(shopId);
      tx.prepare('DELETE FROM customers WHERE shop_id = ?').run(shopId);
      tx.prepare('DELETE FROM employee_activity_logs WHERE shop_id = ?').run(shopId);
      tx.prepare('DELETE FROM employee_sessions WHERE shop_id = ?').run(shopId);
      tx.prepare('DELETE FROM employee_permissions WHERE employee_id IN (SELECT id FROM employees WHERE shop_id = ?)').run(shopId);
      tx.prepare('DELETE FROM employees WHERE shop_id = ?').run(shopId);
      tx.prepare('DELETE FROM notifications WHERE shop_id = ?').run(shopId);
      tx.prepare('DELETE FROM audit_logs WHERE shop_id = ?').run(shopId);
      tx.prepare('DELETE FROM shop_settings WHERE shop_id = ?').run(shopId);
      tx.prepare('DELETE FROM shops WHERE id = ?').run(shopId);

      // Remove owner user record if they have no remaining shops and are not the platform admin email
      const remainingShops = tx
        .prepare('SELECT COUNT(*) as cnt FROM shops WHERE owner_id = ?')
        .get(target.owner_id) as { cnt: number };
      if (remainingShops.cnt === 0 && target.owner_email.toLowerCase() !== PLATFORM_ADMIN_EMAIL) {
        tx.prepare('DELETE FROM users WHERE id = ?').run(target.owner_id);
      }
    });

    // Clear shop session cookie if it happened to point to the deleted shop
    const cookies = parseCookies(req.headers.cookie);
    const shopToken = cookies[SESSION_COOKIE_NAME];
    const parsedShopSession = shopToken ? verifySessionToken(shopToken) : null;
    if (parsedShopSession && parsedShopSession.shopId === shopId) {
      clearSessionCookie(res);
    }

    res.json({ ok: true, deletedShopId: shopId, deletedShopName: target.name });
  } catch (err) {
    console.error('Admin delete shop error:', err);
    res.status(500).json({ error: 'Failed to delete shop cleanly.' });
  }
});

export default router;
