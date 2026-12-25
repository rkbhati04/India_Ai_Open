import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { normalizeAllergens } from '../domain/allergens.js';
import { normalizeCity } from '../domain/cities.js';
import type { UserProfile } from '../domain/types.js';
import {
  AuthError,
  type EvalUserInput,
  type LoginInput,
  type ProfilePatch,
  type SignupInput,
  assertValidDiet,
  hashPassword,
  verifyPassword,
} from '../services/auth.js';
import type { Queryable } from './pool.js';

const TOKEN_TTL_DAYS = 30;

export function hashApiToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export class DbAuthService {
  private readonly pool: Queryable;

  constructor(pool: Queryable) {
    this.pool = pool;
  }

  async signup(input: SignupInput): Promise<{ user: UserProfile; token: string }> {
    const email = input.email.trim().toLowerCase();
    if (!email || !email.includes('@')) {
      throw new AuthError('Valid email is required.', 400);
    }
    if (!input.password || input.password.length < 15) {
      throw new AuthError('Password must be at least 15 characters.', 400);
    }

    assertValidDiet(input.diet);
    const city = normalizeCity(input.city);
    const allergens = normalizeAllergens(input.allergens ?? []);
    const defaultBudget = input.defaultBudget ?? 500;

    const existing = await this.pool.query<{ id: string }>(
      'select id from users where email = $1',
      [email],
    );
    if (existing.rows.length > 0) {
      throw new AuthError('An account with this email already exists.', 409);
    }

    const user: UserProfile = {
      id: `U_${randomUUID()}`,
      email,
      isEval: false,
      city,
      address: input.address?.trim() || `${city} City Centre`,
      lat: input.lat,
      lng: input.lng,
      diet: input.diet,
      allergens,
      defaultBudget,
    };

    const passwordHash = hashPassword(input.password);
    await this.pool.query(
      'insert into users (id, email, password_hash, profile) values ($1, $2, $3, $4::jsonb)',
      [user.id, email, passwordHash, JSON.stringify(user)],
    );

    const token = await this.issueToken(user.id);
    return { user, token };
  }

  async login(input: LoginInput): Promise<{ user: UserProfile; token: string }> {
    const email = input.email.trim().toLowerCase();
    const res = await this.pool.query<{
      id: string;
      password_hash: string | null;
      profile: UserProfile;
    }>('select id, password_hash, profile from users where email = $1', [email]);

    const row = res.rows[0];
    if (!row || !row.password_hash || !verifyPassword(input.password, row.password_hash)) {
      throw new AuthError('Invalid email or password.', 401);
    }

    const token = await this.issueToken(row.id);
    return { user: row.profile, token };
  }

  async createEvalUser(
    input: EvalUserInput, guest = false,
  ): Promise<{ user: UserProfile; token: string }> {
    assertValidDiet(input.diet);
    const city = normalizeCity(input.city);
    const allergens = normalizeAllergens(input.allergens ?? []);
    const defaultBudget = input.budget ?? 500;

    const user: UserProfile = {
      id: `${guest ? 'GUEST' : 'EVAL'}_${randomUUID()}`,
      isEval: !guest,
      isGuest: guest,
      city,
      address: `${city} City Centre`,
      diet: input.diet,
      allergens,
      defaultBudget,
    };

    await this.pool.query(
      'insert into users (id, email, password_hash, profile) values ($1, null, null, $2::jsonb)',
      [user.id, JSON.stringify(user)],
    );

    const token = await this.issueToken(user.id);
    return { user, token };
  }

  async revokeToken(token: string): Promise<void> {
    await this.pool.query('delete from api_tokens where token_hash = $1', [hashApiToken(token.trim())]);
  }

  async lookupToken(token: string | undefined): Promise<UserProfile | null> {
    if (!token) return null;
    const trimmed = token.trim();
    if (!trimmed) return null;

    const tokenHash = hashApiToken(trimmed);
    const res = await this.pool.query<{ profile: UserProfile }>(
      `select u.profile
       from api_tokens t
       join users u on u.id = t.user_id
       where t.token_hash = $1 and t.expires_at > now()`,
      [tokenHash],
    );
    return res.rows[0]?.profile ?? null;
  }

  async getProfile(userId: string): Promise<UserProfile | null> {
    const res = await this.pool.query<{ profile: UserProfile }>(
      'select profile from users where id = $1',
      [userId],
    );
    return res.rows[0]?.profile ?? null;
  }

  async updateProfile(userId: string, patch: ProfilePatch): Promise<UserProfile> {
    const existing = await this.getProfile(userId);
    if (!existing) {
      throw new AuthError('User not found.', 404);
    }

    if (patch.diet !== undefined) {
      assertValidDiet(patch.diet);
    }

    const updated: UserProfile = {
      ...existing,
      city: patch.city !== undefined ? normalizeCity(patch.city) : existing.city,
      address: patch.address !== undefined ? patch.address.trim() : existing.address,
      lat: patch.lat !== undefined ? patch.lat : existing.lat,
      lng: patch.lng !== undefined ? patch.lng : existing.lng,
      diet: patch.diet ?? existing.diet,
      allergens:
        patch.allergens !== undefined
          ? normalizeAllergens(patch.allergens)
          : existing.allergens,
      defaultBudget: patch.defaultBudget ?? existing.defaultBudget,
    };

    await this.pool.query(
      'update users set profile = $2::jsonb where id = $1',
      [userId, JSON.stringify(updated)],
    );
    return updated;
  }

  private async issueToken(userId: string): Promise<string> {
    const token = randomBytes(32).toString('hex');
    const tokenHash = hashApiToken(token);
    const expiresAt = new Date(
      Date.now() + TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000,
    ).toISOString();

    await this.pool.query(
      'insert into api_tokens (token_hash, user_id, expires_at) values ($1, $2, $3::timestamptz)',
      [tokenHash, userId, expiresAt],
    );
    return token;
  }
}
