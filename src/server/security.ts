import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { getDb } from './db.ts';
import type { EmployeePermissions, UserRole } from '../types/smartstock.ts';

const SECRET_MATERIAL =
  process.env.SESSION_SECRET ||
  crypto
    .createHash('sha256')
    .update(process.cwd() + ':smartstock-v1-secret-key')
    .digest('hex');

const AES_KEY = crypto.createHash('sha256').update(SECRET_MATERIAL).digest();

export const SESSION_COOKIE_NAME = 'smartstock_session';
export const ADMIN_SESSION_COOKIE_NAME = 'smartstock_admin_session';
export const PLATFORM_ADMIN_EMAIL = 'dhananjaya.m258@gmail.com';

export interface AdminSessionPayload {
  email: string;
  name: string;
  role: 'platform_admin';
  authMethod: 'google' | 'password';
  exp: number;
}

export interface AdminAuthedRequest extends Request {
  adminAuth?: AdminSessionPayload;
}

export interface SessionTokenPayload {
  uid: string;
  role: UserRole;
  shopId: string;
  sessionId?: string;
  exp: number;
}

export interface AuthedRequest extends Request {
  auth?: SessionTokenPayload & {
    name: string;
    email: string | null;
    employeeCode?: string;
    permissions: EmployeePermissions;
  };
}

export const OWNER_PERMISSIONS: EmployeePermissions = {
  can_view_inventory: true,
  can_edit_inventory: true,
  can_bill: true,
  can_view_own_sales: true,
  can_manage_customers: true,
  can_record_payments: true,
  can_process_returns: true,
  can_view_reports: true,
};

export function hashSecret(raw: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(raw, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifySecret(raw: string, stored: string): boolean {
  const parts = stored.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  const actualBuf = crypto.scryptSync(raw, salt, 64);
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (actualBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

export function verifyPlaintextConstantTime(raw: string, expected: string): boolean {
  const a = crypto.createHash('sha256').update(raw).digest();
  const b = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

export function encryptSharePin(pin: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', AES_KEY, iv);
  const encrypted = Buffer.concat([cipher.update(pin, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptSharePin(encryptedPayload: string): string {
  try {
    const [ivHex, tagHex, dataHex] = encryptedPayload.split(':');
    if (!ivHex || !tagHex || !dataHex) return '****';
    const decipher = crypto.createDecipheriv('aes-256-gcm', AES_KEY, Buffer.from(ivHex, 'hex'));
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(dataHex, 'hex')),
      decipher.final(),
    ]);
    return decrypted.toString('utf8');
  } catch {
    return '****';
  }
}

export function signSessionToken(payload: Omit<SessionTokenPayload, 'exp'>): string {
  const full: SessionTokenPayload = {
    ...payload,
    exp: Date.now() + 7 * 24 * 60 * 60 * 1000,
  };
  const encoded = Buffer.from(JSON.stringify(full)).toString('base64url');
  const sig = crypto.createHmac('sha256', SECRET_MATERIAL).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifySessionToken(token: string): SessionTokenPayload | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [encoded, sig] = parts;
    const expected = crypto.createHmac('sha256', SECRET_MATERIAL).update(encoded).digest('base64url');
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SessionTokenPayload;
    if (!parsed.uid || !parsed.shopId || !parsed.role || parsed.exp < Date.now()) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function signAdminSessionToken(payload: Omit<AdminSessionPayload, 'exp' | 'role'>): string {
  const full: AdminSessionPayload = {
    ...payload,
    email: payload.email.trim().toLowerCase(),
    role: 'platform_admin',
    exp: Date.now() + 7 * 24 * 60 * 60 * 1000,
  };
  const encoded = Buffer.from(JSON.stringify(full)).toString('base64url');
  const sig = crypto
    .createHmac('sha256', SECRET_MATERIAL + ':platform_admin')
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyAdminSessionToken(token: string): AdminSessionPayload | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [encoded, sig] = parts;
    const expected = crypto
      .createHmac('sha256', SECRET_MATERIAL + ':platform_admin')
      .update(encoded)
      .digest('base64url');
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as AdminSessionPayload;
    if (
      parsed.role !== 'platform_admin' ||
      !parsed.email ||
      parsed.email.toLowerCase() !== PLATFORM_ADMIN_EMAIL ||
      parsed.exp < Date.now()
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  if (!cookieHeader) return {};
  const result: Record<string, string> = {};
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = decodeURIComponent(part.slice(idx + 1).trim());
    result[key] = val;
  }
  return result;
}

export function generateJoinCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let suffix = '';
  for (let i = 0; i < 6; i++) {
    suffix += chars[crypto.randomInt(0, chars.length)];
  }
  return `SS-${suffix}`;
}

export function generateId(prefix = 'id'): string {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
}

export function generatePin4(): string {
  return String(crypto.randomInt(1000, 10000));
}

export function setSessionCookie(res: Response, token: string): void {
  res.cookie(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    maxAge: 7 * 24 * 60 * 60 * 1000,
  });
}

export function clearSessionCookie(res: Response): void {
  res.clearCookie(SESSION_COOKIE_NAME, { path: '/' });
}

export function setAdminSessionCookie(res: Response, token: string): void {
  res.cookie(ADMIN_SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    maxAge: 7 * 24 * 60 * 60 * 1000,
  });
}

export function clearAdminSessionCookie(res: Response): void {
  res.clearCookie(ADMIN_SESSION_COOKIE_NAME, { path: '/' });
}

export function requirePlatformAdmin(req: AdminAuthedRequest, res: Response, next: NextFunction): void {
  const cookies = parseCookies(req.headers.cookie);
  const bearer = req.headers.authorization?.startsWith('Bearer ')
    ? req.headers.authorization.slice('Bearer '.length)
    : undefined;
  const rawToken = cookies[ADMIN_SESSION_COOKIE_NAME] || bearer;

  if (!rawToken) {
    res.status(401).json({ error: 'Platform admin sign-in required.' });
    return;
  }

  const payload = verifyAdminSessionToken(rawToken);
  if (!payload || payload.email.toLowerCase() !== PLATFORM_ADMIN_EMAIL) {
    res.status(403).json({ error: 'Access restricted to dhananjaya.m258@gmail.com only.' });
    return;
  }

  // Same-origin CSRF verification for cookie-authenticated mutating admin requests
  if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method.toUpperCase())) {
    const origin = req.headers.origin;
    const host = (req.headers['x-forwarded-host'] as string | undefined) || req.headers.host;
    if (origin && host) {
      try {
        const originHost = new URL(origin).host;
        if (originHost !== host) {
          res.status(403).json({ error: 'Cross-origin admin mutation blocked.' });
          return;
        }
      } catch {
        res.status(403).json({ error: 'Invalid request origin.' });
        return;
      }
    }
  }

  req.adminAuth = payload;
  next();
}

export function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const cookies = parseCookies(req.headers.cookie);
  const bearer = req.headers.authorization?.startsWith('Bearer ')
    ? req.headers.authorization.slice('Bearer '.length)
    : undefined;
  const rawToken = cookies[SESSION_COOKIE_NAME] || bearer;

  if (!rawToken) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }

  const payload = verifySessionToken(rawToken);
  if (!payload) {
    res.status(401).json({ error: 'Session expired or invalid' });
    return;
  }

  const db = getDb();

  if (payload.role === 'owner') {
    const user = db
      .prepare('SELECT id, name, email FROM users WHERE id = ?')
      .get(payload.uid) as { id: string; name: string; email: string } | undefined;
    const shop = db
      .prepare('SELECT id FROM shops WHERE id = ? AND owner_id = ?')
      .get(payload.shopId, payload.uid) as { id: string } | undefined;

    if (!user || !shop) {
      res.status(401).json({ error: 'Invalid owner session' });
      return;
    }

    req.auth = {
      ...payload,
      name: user.name,
      email: user.email,
      permissions: OWNER_PERMISSIONS,
    };
    next();
    return;
  }

  // Employee authentication check
  const emp = db
    .prepare('SELECT id, shop_id, employee_code, name, email, status FROM employees WHERE id = ? AND shop_id = ?')
    .get(payload.uid, payload.shopId) as
    | { id: string; shop_id: string; employee_code: string; name: string; email: string; status: string }
    | undefined;

  if (!emp || emp.status !== 'active') {
    res.status(403).json({ error: 'Employee account is inactive or no longer exists' });
    return;
  }

  // Verify session is still open and enforce inactivity auto-close
  if (payload.sessionId) {
    const sess = db
      .prepare('SELECT id, status, last_activity_at, login_at FROM employee_sessions WHERE id = ?')
      .get(payload.sessionId) as
      | { id: string; status: string; last_activity_at: string; login_at: string }
      | undefined;

    if (!sess || sess.status !== 'active') {
      res.status(401).json({ error: 'Employee shift session has ended. Please sign in again.' });
      return;
    }

    const settings = db
      .prepare('SELECT session_inactivity_minutes FROM shop_settings WHERE shop_id = ?')
      .get(payload.shopId) as { session_inactivity_minutes: number } | undefined;
    const timeoutMins = settings?.session_inactivity_minutes ?? 30;
    const nowIso = new Date().toISOString();
    const diffMs = Date.now() - Date.parse(sess.last_activity_at);

    if (timeoutMins > 0 && diffMs >= timeoutMins * 60 * 1000) {
      const durationSeconds = Math.max(0, Math.floor((Date.parse(sess.last_activity_at) - Date.parse(sess.login_at)) / 1000));
      db.prepare(
        `UPDATE employee_sessions SET status = 'auto_closed', logout_at = ?, duration_seconds = ? WHERE id = ?`
      ).run(sess.last_activity_at, durationSeconds, sess.id);
      const shopRow = db.prepare('SELECT name FROM shops WHERE id = ?').get(payload.shopId) as { name: string } | undefined;
      db.prepare(
        `INSERT INTO auth_audit_events (
          id, event_type, actor_role, actor_id, actor_name, actor_email, employee_code,
          shop_id, shop_name, auth_method, ip_address, user_agent, created_at
        ) VALUES (?, 'auto_logout', 'employee', ?, ?, ?, ?, ?, ?, 'inactivity_timeout', ?, ?, ?)`
      ).run(
        generateId('aut'),
        emp.id,
        emp.name,
        emp.email || null,
        emp.employee_code,
        payload.shopId,
        shopRow?.name ?? null,
        String(req.ip || ''),
        String(req.headers['user-agent'] || '').slice(0, 240),
        sess.last_activity_at
      );
      res.status(401).json({ error: 'Session closed due to inactivity. Please sign in again.' });
      return;
    }

    db.prepare('UPDATE employee_sessions SET last_activity_at = ? WHERE id = ?').run(nowIso, sess.id);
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

  req.auth = {
    ...payload,
    name: emp.name,
    email: emp.email || null,
    employeeCode: emp.employee_code,
    permissions,
  };
  next();
}

export function requireOwner(req: AuthedRequest, res: Response, next: NextFunction): void {
  if (!req.auth || req.auth.role !== 'owner') {
    res.status(403).json({ error: 'Owner authorization required for this operation' });
    return;
  }
  next();
}

export function requirePermission(perm: keyof EmployeePermissions) {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    if (!req.auth) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    if (req.auth.role === 'owner' || req.auth.permissions[perm]) {
      next();
      return;
    }
    res.status(403).json({ error: `Permission denied: ${perm} is required` });
  };
}
