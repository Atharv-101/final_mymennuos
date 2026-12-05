import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import { db } from '../db/database.ts';

export type UserRole = 'super_admin' | 'owner' | 'manager' | 'cashier' | 'captain' | 'kitchen';

export interface AuthUser {
  id: string;
  restaurant_id: string | null;
  branch_id: string | null;
  name: string;
  email: string;
  role: UserRole;
  permissions: Record<string, boolean>;
}

export interface AuthedRequest extends Request {
  user?: AuthUser;
  authToken?: string;
}

export function hashSecret(secret: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(secret, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifySecret(secret: string, storedHash: string | null | undefined): boolean {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, expectedHex] = storedHash.split(':');
  const derived = crypto.scryptSync(secret, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export function createSession(userId: string): string {
  const token = crypto.randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + 1000 * 60 * 60 * 24 * 7).toISOString();
  db.prepare(`INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)`).run(
    token,
    userId,
    expiresAt
  );
  return token;
}

export function revokeSession(token: string): void {
  db.prepare(`DELETE FROM sessions WHERE token = ?`).run(token);
}

export function getUserByToken(token: string): AuthUser | null {
  const row = db
    .prepare(
      `SELECT u.id, u.restaurant_id, u.branch_id, u.name, u.email, u.role, u.permissions_json, s.expires_at
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token = ? AND u.is_active = 1`
    )
    .get(token) as
    | {
        id: string;
        restaurant_id: string | null;
        branch_id: string | null;
        name: string;
        email: string;
        role: UserRole;
        permissions_json: string;
        expires_at: string;
      }
    | undefined;

  if (!row) return null;
  if (new Date(row.expires_at).getTime() < Date.now()) {
    revokeSession(token);
    return null;
  }

  let permissions: Record<string, boolean> = {};
  try {
    permissions = JSON.parse(row.permissions_json || '{}');
  } catch {
    permissions = {};
  }

  return {
    id: row.id,
    restaurant_id: row.restaurant_id,
    branch_id: row.branch_id,
    name: row.name,
    email: row.email,
    role: row.role,
    permissions,
  };
}

export function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  const token = header.slice('Bearer '.length).trim();
  const user = getUserByToken(token);
  if (!user) {
    res.status(401).json({ error: 'Invalid or expired session' });
    return;
  }
  req.user = user;
  req.authToken = token;
  next();
}

export function requireRole(allowed: UserRole[]) {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    if (!allowed.includes(req.user.role)) {
      res.status(403).json({ error: `Requires role: ${allowed.join(', ')}` });
      return;
    }
    next();
  };
}

export function verifyManagerPin(restaurantId: string, pin: string): { valid: boolean; approverName?: string } {
  if (!pin || pin.length < 4) return { valid: false };
  const managers = db
    .prepare(
      `SELECT name, pin_hash FROM users
       WHERE restaurant_id = ? AND role IN ('owner','manager') AND is_active = 1 AND pin_hash IS NOT NULL`
    )
    .all(restaurantId) as { name: string; pin_hash: string }[];

  for (const mgr of managers) {
    if (verifySecret(pin, mgr.pin_hash)) {
      return { valid: true, approverName: mgr.name };
    }
  }
  return { valid: false };
}

export function writeAuditLog(params: {
  restaurantId?: string | null;
  branchId?: string | null;
  userId?: string | null;
  userName?: string;
  action: string;
  entityType: string;
  entityId?: string;
  details?: Record<string, unknown>;
}): void {
  const id = `aud_${crypto.randomUUID().slice(0, 12)}`;
  db.prepare(
    `INSERT INTO audit_logs (id, restaurant_id, branch_id, user_id, user_name, action, entity_type, entity_id, details_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    params.restaurantId ?? null,
    params.branchId ?? null,
    params.userId ?? null,
    params.userName ?? 'System',
    params.action,
    params.entityType,
    params.entityId ?? '',
    JSON.stringify(params.details ?? {})
  );
}
