import { Router } from 'express';
import { getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import firebaseConfig from '../../../firebase-applet-config.json' with { type: 'json' };
import { getDb, runInTransaction } from '../db.ts';
import {
  clearSessionCookie,
  encryptSharePin,
  generateId,
  generateJoinCode,
  hashSecret,
  OWNER_PERMISSIONS,
  parseCookies,
  requireAuth,
  SESSION_COOKIE_NAME,
  setSessionCookie,
  signSessionToken,
  verifySecret,
  verifySessionToken,
  type AuthedRequest,
} from '../security.ts';
import { createNotification, logAudit, logAuthAuditEvent, logEmployeeActivity } from '../helpers.ts';
import { computeSessionDurationSeconds } from '../../utils/calculations.ts';
import type { AuthSessionResponse, EmployeePermissions, ShopInfo, ShopSettings } from '../../types/smartstock.ts';

if (!getApps().length) {
  initializeApp({ projectId: firebaseConfig.projectId });
}

const router = Router();

function buildShopAndSettings(shopId: string, includeJoinCode: boolean): { shop: ShopInfo; settings: ShopSettings } {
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
    createdAt: String(s.created_at),
    ...(includeJoinCode ? { joinCode: String(s.join_code) } : {}),
  };

  const settings: ShopSettings = {
    shopId,
    defaultGstRate: Number(st?.default_gst_rate ?? 5),
    gstEnabled: Boolean(st?.gst_enabled ?? 1),
    invoicePrefix: String(st?.invoice_prefix ?? 'INV'),
    invoiceFooter: String(st?.invoice_footer ?? 'Thank you for your business.'),
    upiId: String(st?.upi_id ?? ''),
    acceptedMethods: JSON.parse(String(st?.accepted_methods_json ?? '["Cash","UPI","Card","Split Payment","Other"]')),
    sessionInactivityMinutes: Number(st?.session_inactivity_minutes ?? 30),
    openingBalance: Number(st?.opening_balance ?? 0),
  };

  return { shop, settings };
}

function generateUniqueJoinCode(): string {
  const db = getDb();
  for (let i = 0; i < 10; i++) {
    const code = generateJoinCode();
    const existing = db.prepare('SELECT id FROM shops WHERE join_code = ?').get(code);
    if (!existing) return code;
  }
  return `SS-${Date.now().toString(36).toUpperCase().slice(-6)}`;
}

// Owner Registration — new shops start 100% empty!
router.post('/owner/register', (req, res) => {
  try {
    const { ownerName, email, password, shopName, address = '', phone = '', gstin = '' } = req.body ?? {};
    if (!ownerName?.trim() || !email?.trim() || !password || !shopName?.trim()) {
      res.status(400).json({ error: 'Owner name, email, password, and shop name are required.' });
      return;
    }
    if (String(password).length < 6) {
      res.status(400).json({ error: 'Password must be at least 6 characters.' });
      return;
    }

    const cleanEmail = String(email).trim().toLowerCase();
    const db = getDb();
    const exists = db.prepare('SELECT id FROM users WHERE email = ?').get(cleanEmail);
    if (exists) {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }

    const userId = generateId('usr');
    const shopId = generateId('shp');
    const joinCode = generateUniqueJoinCode();
    const now = new Date().toISOString();
    const passwordHash = hashSecret(String(password));

    runInTransaction((tx) => {
      tx.prepare(
        `INSERT INTO users (id, name, email, password_hash, phone, role, created_at)
         VALUES (?, ?, ?, ?, ?, 'owner', ?)`
      ).run(userId, String(ownerName).trim(), cleanEmail, passwordHash, String(phone).trim(), now);

      tx.prepare(
        `INSERT INTO shops (id, owner_id, name, address, phone, gstin, join_code, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        shopId,
        userId,
        String(shopName).trim(),
        String(address).trim(),
        String(phone).trim(),
        String(gstin).trim(),
        joinCode,
        now
      );

      tx.prepare(
        `INSERT INTO shop_settings (shop_id, updated_at) VALUES (?, ?)`
      ).run(shopId, now);

      logAudit(tx, {
        shopId,
        actorId: userId,
        actorRole: 'owner',
        actorName: String(ownerName).trim(),
        action: 'OWNER_REGISTERED',
        entityType: 'shop',
        entityId: shopId,
      });

      logAuthAuditEvent(tx, {
        eventType: 'register',
        actorRole: 'owner',
        actorId: userId,
        actorName: String(ownerName).trim(),
        actorEmail: cleanEmail,
        shopId,
        shopName: String(shopName).trim(),
        authMethod: 'password',
        ipAddress: String(req.ip || ''),
        userAgent: String(req.headers['user-agent'] || '').slice(0, 240),
        createdAt: now,
      });
    });

    const token = signSessionToken({ uid: userId, role: 'owner', shopId });
    setSessionCookie(res, token);

    const { shop, settings } = buildShopAndSettings(shopId, true);
    const payload: AuthSessionResponse = {
      user: {
        id: userId,
        role: 'owner',
        name: String(ownerName).trim(),
        email: cleanEmail,
        shopId,
        permissions: OWNER_PERMISSIONS,
      },
      shop,
      settings,
    };
    res.status(201).json(payload);
  } catch (err) {
    console.error('Owner register error:', err);
    res.status(500).json({ error: 'Failed to create owner account.' });
  }
});

// Owner Login
router.post('/owner/login', (req, res) => {
  try {
    const { email, password } = req.body ?? {};
    if (!email?.trim() || !password) {
      res.status(400).json({ error: 'Email and password are required.' });
      return;
    }

    const db = getDb();
    const cleanEmail = String(email).trim().toLowerCase();
    const user = db
      .prepare('SELECT id, name, email, password_hash FROM users WHERE email = ?')
      .get(cleanEmail) as { id: string; name: string; email: string; password_hash: string | null } | undefined;

    if (!user || !user.password_hash || !verifySecret(String(password), user.password_hash)) {
      logAuthAuditEvent(db, {
        eventType: 'login_failed',
        actorRole: 'owner',
        actorId: user?.id ?? null,
        actorName: user?.name ?? cleanEmail,
        actorEmail: cleanEmail,
        authMethod: 'password',
        ipAddress: String(req.ip || ''),
        userAgent: String(req.headers['user-agent'] || '').slice(0, 240),
      });
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    const shopRow = db
      .prepare('SELECT id, name FROM shops WHERE owner_id = ? ORDER BY created_at DESC LIMIT 1')
      .get(user.id) as { id: string; name: string } | undefined;
    if (!shopRow) {
      res.status(404).json({ error: 'No shop associated with this owner account.' });
      return;
    }

    logAuthAuditEvent(db, {
      eventType: 'login',
      actorRole: 'owner',
      actorId: user.id,
      actorName: user.name,
      actorEmail: user.email,
      shopId: shopRow.id,
      shopName: shopRow.name,
      authMethod: 'password',
      ipAddress: String(req.ip || ''),
      userAgent: String(req.headers['user-agent'] || '').slice(0, 240),
    });

    const token = signSessionToken({ uid: user.id, role: 'owner', shopId: shopRow.id });
    setSessionCookie(res, token);

    const { shop, settings } = buildShopAndSettings(shopRow.id, true);
    res.json({
      user: {
        id: user.id,
        role: 'owner',
        name: user.name,
        email: user.email,
        shopId: shopRow.id,
        permissions: OWNER_PERMISSIONS,
      },
      shop,
      settings,
    } satisfies AuthSessionResponse);
  } catch (err) {
    console.error('Owner login error:', err);
    res.status(500).json({ error: 'Login failed.' });
  }
});

// Owner Google Sign-In via Firebase ID Token
router.post('/owner/google', async (req, res) => {
  try {
    const { idToken, shopName } = req.body ?? {};
    if (!idToken) {
      res.status(400).json({ error: 'Firebase ID token is required.' });
      return;
    }

    const decoded = await getAuth().verifyIdToken(String(idToken));
    const email = (decoded.email || '').toLowerCase();
    const name = decoded.name || email.split('@')[0] || 'Shop Owner';
    if (!email) {
      res.status(400).json({ error: 'Google account did not return an email address.' });
      return;
    }

    const db = getDb();
    let user = db
      .prepare('SELECT id, name, email FROM users WHERE firebase_uid = ? OR email = ?')
      .get(decoded.uid, email) as { id: string; name: string; email: string } | undefined;

    let shopId = '';
    let shopNameResolved = '';

    if (!user) {
      const userId = generateId('usr');
      shopId = generateId('shp');
      const joinCode = generateUniqueJoinCode();
      const now = new Date().toISOString();
      const defaultShopName = String(shopName || `${name}'s Shop`).trim();
      shopNameResolved = defaultShopName;

      runInTransaction((tx) => {
        tx.prepare(
          `INSERT INTO users (id, firebase_uid, name, email, role, created_at)
           VALUES (?, ?, ?, ?, 'owner', ?)`
        ).run(userId, decoded.uid, name, email, now);

        tx.prepare(
          `INSERT INTO shops (id, owner_id, name, join_code, created_at)
           VALUES (?, ?, ?, ?, ?)`
        ).run(shopId, userId, defaultShopName, joinCode, now);

        tx.prepare(`INSERT INTO shop_settings (shop_id, updated_at) VALUES (?, ?)`).run(shopId, now);

        logAuthAuditEvent(tx, {
          eventType: 'register',
          actorRole: 'owner',
          actorId: userId,
          actorName: name,
          actorEmail: email,
          shopId,
          shopName: defaultShopName,
          authMethod: 'google',
          ipAddress: String(req.ip || ''),
          userAgent: String(req.headers['user-agent'] || '').slice(0, 240),
          createdAt: now,
        });
      });

      user = { id: userId, name, email };
    } else {
      db.prepare('UPDATE users SET firebase_uid = COALESCE(firebase_uid, ?) WHERE id = ?').run(decoded.uid, user.id);
      const shopRow = db
        .prepare('SELECT id, name FROM shops WHERE owner_id = ? ORDER BY created_at DESC LIMIT 1')
        .get(user.id) as { id: string; name: string } | undefined;
      if (!shopRow) {
        shopId = generateId('shp');
        const joinCode = generateUniqueJoinCode();
        const now = new Date().toISOString();
        const fallbackName = String(shopName || `${name}'s Shop`).trim();
        shopNameResolved = fallbackName;
        runInTransaction((tx) => {
          tx.prepare(
            `INSERT INTO shops (id, owner_id, name, join_code, created_at)
             VALUES (?, ?, ?, ?, ?)`
          ).run(shopId, user!.id, fallbackName, joinCode, now);
          tx.prepare(`INSERT INTO shop_settings (shop_id, updated_at) VALUES (?, ?)`).run(shopId, now);
        });
      } else {
        shopId = shopRow.id;
        shopNameResolved = shopRow.name;
      }

      logAuthAuditEvent(db, {
        eventType: 'login',
        actorRole: 'owner',
        actorId: user.id,
        actorName: user.name,
        actorEmail: user.email,
        shopId,
        shopName: shopNameResolved,
        authMethod: 'google',
        ipAddress: String(req.ip || ''),
        userAgent: String(req.headers['user-agent'] || '').slice(0, 240),
      });
    }

    const token = signSessionToken({ uid: user.id, role: 'owner', shopId });
    setSessionCookie(res, token);

    const { shop, settings } = buildShopAndSettings(shopId, true);
    res.json({
      user: {
        id: user.id,
        role: 'owner',
        name: user.name,
        email: user.email,
        shopId,
        permissions: OWNER_PERMISSIONS,
      },
      shop,
      settings,
    } satisfies AuthSessionResponse);
  } catch (err) {
    console.error('Google auth error:', err);
    res.status(401).json({ error: 'Unable to verify Google Sign-In.' });
  }
});

// Employee Login: supports BOTH (Join Code + Name + PIN) AND (Employee ID + Password)
router.post('/employee/login', (req, res) => {
  try {
    const { mode = 'pin', joinCode, employeeName, pin, employeeId, password } = req.body ?? {};
    const db = getDb();

    let emp:
      | {
          id: string;
          shop_id: string;
          employee_code: string;
          name: string;
          email: string;
          password_hash: string;
          pin_hash: string;
          status: string;
        }
      | undefined;

    if (mode === 'pin') {
      const cleanJoin = String(joinCode || '').trim().toUpperCase();
      const cleanName = String(employeeName || '').trim();
      const cleanPin = String(pin || '').trim();
      if (!cleanJoin || !cleanName || !cleanPin) {
        res.status(400).json({ error: 'Shop Join Code, Employee Name, and PIN are required.' });
        return;
      }

      const shopRow = db.prepare('SELECT id FROM shops WHERE UPPER(join_code) = ?').get(cleanJoin) as
        | { id: string }
        | undefined;
      if (!shopRow) {
        res.status(401).json({ error: 'Invalid Shop Join Code.' });
        return;
      }

      const candidates = db
        .prepare(
          `SELECT id, shop_id, employee_code, name, email, password_hash, pin_hash, status
           FROM employees
           WHERE shop_id = ? AND (LOWER(name) = LOWER(?) OR UPPER(employee_code) = UPPER(?))`
        )
        .all(shopRow.id, cleanName, cleanName) as typeof emp[];

      emp = candidates.find((c) => c && verifySecret(cleanPin, c.pin_hash));
      if (!emp) {
        res.status(401).json({ error: 'Invalid employee name or PIN for this shop.' });
        return;
      }
    } else {
      const cleanCode = String(employeeId || '').trim().toUpperCase();
      const rawPassword = String(password || '');
      if (!cleanCode || !rawPassword) {
        res.status(400).json({ error: 'Employee ID and Password are required.' });
        return;
      }

      emp = db
        .prepare(
          `SELECT id, shop_id, employee_code, name, email, password_hash, pin_hash, status
           FROM employees
           WHERE UPPER(employee_code) = ?`
        )
        .get(cleanCode) as typeof emp;

      if (!emp || !verifySecret(rawPassword, emp.password_hash)) {
        res.status(401).json({ error: 'Invalid Employee ID or Password.' });
        return;
      }
    }

    if (emp.status !== 'active') {
      res.status(403).json({ error: 'Your employee account is currently deactivated. Contact your shop owner.' });
      return;
    }

    const permsRow = db
      .prepare('SELECT * FROM employee_permissions WHERE employee_id = ?')
      .get(emp.id) as Record<string, number> | undefined;

    const permissions: EmployeePermissions = {
      can_view_inventory: Boolean(permsRow?.can_view_inventory),
      can_edit_inventory: Boolean(permsRow?.can_edit_inventory),
      can_bill: Boolean(permsRow?.can_bill),
      can_view_own_sales: Boolean(permsRow?.can_view_own_sales),
      can_manage_customers: Boolean(permsRow?.can_manage_customers),
      can_record_payments: Boolean(permsRow?.can_record_payments),
      can_process_returns: Boolean(permsRow?.can_process_returns),
      can_view_reports: Boolean(permsRow?.can_view_reports),
    };

    const now = new Date().toISOString();
    const sessionId = generateId('ses');

    runInTransaction((tx) => {
      // Auto-close any prior dangling active session for this employee as abandoned
      const prevSessions = tx
        .prepare(`SELECT id, login_at, last_activity_at FROM employee_sessions WHERE employee_id = ? AND status = 'active'`)
        .all(emp!.id) as { id: string; login_at: string; last_activity_at: string }[];
      for (const prev of prevSessions) {
        const dur = computeSessionDurationSeconds(prev.login_at, prev.last_activity_at);
        tx.prepare(
          `UPDATE employee_sessions SET status = 'abandoned', logout_at = ?, duration_seconds = ? WHERE id = ?`
        ).run(prev.last_activity_at, dur, prev.id);
      }

      tx.prepare(
        `INSERT INTO employee_sessions (id, shop_id, employee_id, login_at, last_activity_at, status)
         VALUES (?, ?, ?, ?, ?, 'active')`
      ).run(sessionId, emp!.shop_id, emp!.id, now, now);

      logEmployeeActivity(tx, {
        shopId: emp!.shop_id,
        employeeId: emp!.id,
        action: 'LOGIN',
        description: `${emp!.name} (${emp!.employee_code}) signed in via ${mode === 'pin' ? 'Join Code & PIN' : 'Employee ID & Password'}.`,
      });

      createNotification(tx, {
        shopId: emp!.shop_id,
        eventType: 'Employee Login',
        title: `Employee Signed In: ${emp!.name}`,
        message: `${emp!.name} (${emp!.employee_code}) started a shift session.`,
        severity: 'info',
      });

      const shopInfo = tx.prepare('SELECT name FROM shops WHERE id = ?').get(emp!.shop_id) as
        | { name: string }
        | undefined;
      logAuthAuditEvent(tx, {
        eventType: 'login',
        actorRole: 'employee',
        actorId: emp!.id,
        actorName: emp!.name,
        actorEmail: emp!.email || null,
        employeeCode: emp!.employee_code,
        shopId: emp!.shop_id,
        shopName: shopInfo?.name ?? null,
        authMethod: mode === 'pin' ? 'pin' : 'employee_id',
        ipAddress: String(req.ip || ''),
        userAgent: String(req.headers['user-agent'] || '').slice(0, 240),
        createdAt: now,
      });
    });

    const token = signSessionToken({
      uid: emp.id,
      role: 'employee',
      shopId: emp.shop_id,
      sessionId,
    });
    setSessionCookie(res, token);

    // IMPORTANT: Never expose shop.joinCode to employees!
    const { shop, settings } = buildShopAndSettings(emp.shop_id, false);
    res.json({
      user: {
        id: emp.id,
        role: 'employee',
        name: emp.name,
        email: emp.email || null,
        employeeCode: emp.employee_code,
        shopId: emp.shop_id,
        permissions,
        sessionId,
      },
      shop,
      settings,
    } satisfies AuthSessionResponse);
  } catch (err) {
    console.error('Employee login error:', err);
    res.status(500).json({ error: 'Employee login failed.' });
  }
});

router.post('/logout', (req: AuthedRequest, res) => {
  try {
    const cookies = parseCookies(req.headers.cookie);
    const bearer = req.headers.authorization?.startsWith('Bearer ')
      ? req.headers.authorization.slice('Bearer '.length)
      : undefined;
    const rawToken = cookies[SESSION_COOKIE_NAME] || bearer;
    const payload = rawToken ? verifySessionToken(rawToken) : null;

    if (payload && payload.role === 'owner') {
      const db = getDb();
      const userRow = db
        .prepare('SELECT id, name, email FROM users WHERE id = ?')
        .get(payload.uid) as { id: string; name: string; email: string } | undefined;
      const shopRow = db
        .prepare('SELECT id, name FROM shops WHERE id = ?')
        .get(payload.shopId) as { id: string; name: string } | undefined;

      if (userRow) {
        logAuthAuditEvent(db, {
          eventType: 'logout',
          actorRole: 'owner',
          actorId: userRow.id,
          actorName: userRow.name,
          actorEmail: userRow.email,
          shopId: payload.shopId,
          shopName: shopRow?.name ?? null,
          authMethod: 'session',
          ipAddress: String(req.ip || ''),
          userAgent: String(req.headers['user-agent'] || '').slice(0, 240),
        });
      }
    } else if (payload && payload.role === 'employee') {
      const now = new Date().toISOString();
      runInTransaction((tx) => {
        const emp = tx
          .prepare('SELECT name, employee_code, email FROM employees WHERE id = ?')
          .get(payload.uid) as { name: string; employee_code: string; email: string } | undefined;
        const shopRow = tx
          .prepare('SELECT name FROM shops WHERE id = ?')
          .get(payload.shopId) as { name: string } | undefined;

        if (payload.sessionId) {
          const sess = tx
            .prepare('SELECT id, login_at, status FROM employee_sessions WHERE id = ? AND employee_id = ?')
            .get(payload.sessionId, payload.uid) as
            | { id: string; login_at: string; status: string }
            | undefined;

          if (sess && sess.status === 'active' && emp) {
            const duration = computeSessionDurationSeconds(sess.login_at, now);
            tx.prepare(
              `UPDATE employee_sessions SET status = 'closed', logout_at = ?, last_activity_at = ?, duration_seconds = ? WHERE id = ?`
            ).run(now, now, duration, sess.id);

            logEmployeeActivity(tx, {
              shopId: payload.shopId,
              employeeId: payload.uid,
              action: 'LOGOUT',
              description: `${emp.name} (${emp.employee_code}) signed out.`,
            });

            createNotification(tx, {
              shopId: payload.shopId,
              eventType: 'Employee Logout',
              title: `Employee Signed Out: ${emp.name}`,
              message: `${emp.name} (${emp.employee_code}) ended their session.`,
              severity: 'info',
            });
          }
        }

        if (emp) {
          logAuthAuditEvent(tx, {
            eventType: 'logout',
            actorRole: 'employee',
            actorId: payload.uid,
            actorName: emp.name,
            actorEmail: emp.email || null,
            employeeCode: emp.employee_code,
            shopId: payload.shopId,
            shopName: shopRow?.name ?? null,
            authMethod: 'session',
            ipAddress: String(req.ip || ''),
            userAgent: String(req.headers['user-agent'] || '').slice(0, 240),
            createdAt: now,
          });
        }
      });
    }
  } catch (err) {
    console.error('Logout error:', err);
  } finally {
    clearSessionCookie(res);
    res.json({ ok: true });
  }
});

router.get('/me', requireAuth, (req: AuthedRequest, res) => {
  const auth = req.auth!;
  const includeJoinCode = auth.role === 'owner';
  const { shop, settings } = buildShopAndSettings(auth.shopId, includeJoinCode);
  res.json({
    user: {
      id: auth.uid,
      role: auth.role,
      name: auth.name,
      email: auth.email,
      employeeCode: auth.employeeCode,
      shopId: auth.shopId,
      permissions: auth.permissions,
      sessionId: auth.sessionId,
    },
    shop,
    settings,
  } satisfies AuthSessionResponse);
});

router.get('/session', (req: AuthedRequest, res) => {
  const cookies = parseCookies(req.headers.cookie);
  const rawToken = cookies[SESSION_COOKIE_NAME];
  if (!rawToken || !verifySessionToken(rawToken)) {
    res.json({ authenticated: false, user: null });
    return;
  }
  requireAuth(req, res, () => {
    const auth = req.auth!;
    const includeJoinCode = auth.role === 'owner';
    const { shop, settings } = buildShopAndSettings(auth.shopId, includeJoinCode);
    res.json({
      authenticated: true,
      user: {
        id: auth.uid,
        role: auth.role,
        name: auth.name,
        email: auth.email,
        employeeCode: auth.employeeCode,
        shopId: auth.shopId,
        permissions: auth.permissions,
        sessionId: auth.sessionId,
      },
      shop,
      settings,
    });
  });
});

export { encryptSharePin };
export default router;
