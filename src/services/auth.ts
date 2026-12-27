import { randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';
import { normalizeAllergens } from '../domain/allergens.js';
import { normalizeCity } from '../domain/cities.js';
import { DIETS, type Diet, type UserProfile } from '../domain/types.js';

export class AuthError extends Error {
  readonly statusCode: number;

  constructor(message: string, statusCode: number) {
    super(message);
    this.name = 'AuthError';
    this.statusCode = statusCode;
  }
}

interface StoredUser extends UserProfile {
  passwordHash?: string;
}

export interface SignupInput {
  readonly email: string;
  readonly password: string;
  readonly city: string;
  readonly address?: string;
  readonly lat?: number;
  readonly lng?: number;
  readonly diet: Diet;
  readonly allergens?: readonly string[];
  readonly defaultBudget?: number;
}

export interface LoginInput {
  readonly email: string;
  readonly password: string;
}

export interface EvalUserInput {
  readonly diet: Diet;
  readonly allergens?: readonly string[];
  readonly city: string;
  readonly budget?: number;
}

export interface ProfilePatch {
  readonly city?: string;
  readonly address?: string;
  readonly lat?: number;
  readonly lng?: number;
  readonly diet?: Diet;
  readonly allergens?: readonly string[];
  readonly defaultBudget?: number;
}

// Keep saved coordinates for unrelated edits, but never carry them to a new address.
export function updatedDelivery(existing: UserProfile, patch: ProfilePatch) {
  const city = patch.city !== undefined ? normalizeCity(patch.city) : existing.city;
  const address = patch.address?.trim() ?? existing.address;
  const moved = city !== existing.city || address !== existing.address;
  return {
    city, address,
    lat: patch.lat ?? (moved ? undefined : existing.lat),
    lng: patch.lng ?? (moved ? undefined : existing.lng),
  };
}

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString('hex');
  const derived = scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const [salt, keyHex] = storedHash.split(':');
  if (!salt || !keyHex) return false;
  const derived = scryptSync(password, salt, 64);
  const expected = Buffer.from(keyHex, 'hex');
  if (derived.length !== expected.length) return false;
  return timingSafeEqual(derived, expected);
}

export function assertValidDiet(diet: string): asserts diet is Diet {
  if (!DIETS.includes(diet as Diet)) {
    throw new AuthError(
      `Invalid diet "${diet}". Supported: ${DIETS.join(', ')}.`,
      400,
    );
  }
}

function toPublicProfile(user: StoredUser): UserProfile {
  const { passwordHash: _omitted, ...profile } = user;
  return profile;
}

export class AuthService {
  private readonly usersById = new Map<string, StoredUser>();
  private readonly userIdByEmail = new Map<string, string>();
  private readonly userIdByToken = new Map<string, string>();

  signup(input: SignupInput): { user: UserProfile; token: string } {
    const email = input.email.trim().toLowerCase();
    if (!email || !email.includes('@')) {
      throw new AuthError('Valid email is required.', 400);
    }
    if (!input.password || input.password.length < 15) {
      throw new AuthError('Password must be at least 15 characters.', 400);
    }
    if (this.userIdByEmail.has(email)) {
      throw new AuthError('An account with this email already exists.', 409);
    }

    assertValidDiet(input.diet);
    const city = normalizeCity(input.city);
    const allergens = normalizeAllergens(input.allergens ?? []);
    const defaultBudget = input.defaultBudget ?? 500;

    const user: StoredUser = {
      id: `U_${randomUUID()}`,
      email,
      passwordHash: hashPassword(input.password),
      isEval: false,
      city,
      address: input.address?.trim() || `${city} City Centre`,
      lat: input.lat,
      lng: input.lng,
      diet: input.diet,
      allergens,
      defaultBudget,
    };

    this.usersById.set(user.id, user);
    this.userIdByEmail.set(email, user.id);

    const token = this.issueToken(user.id);
    return { user: toPublicProfile(user), token };
  }

  login(input: LoginInput): { user: UserProfile; token: string } {
    const email = input.email.trim().toLowerCase();
    const userId = this.userIdByEmail.get(email);
    const user = userId ? this.usersById.get(userId) : undefined;

    if (!user || !user.passwordHash || !verifyPassword(input.password, user.passwordHash)) {
      throw new AuthError('Invalid email or password.', 401);
    }

    const token = this.issueToken(user.id);
    return { user: toPublicProfile(user), token };
  }

  /**
   * Provisions a fresh isolated eval user for POST /api/eval/token.
   */
  createEvalUser(input: EvalUserInput, guest = false): { user: UserProfile; token: string } {
    assertValidDiet(input.diet);
    const city = normalizeCity(input.city);
    const allergens = normalizeAllergens(input.allergens ?? []);
    const defaultBudget = input.budget ?? 500;

    const user: StoredUser = {
      id: `${guest ? 'GUEST' : 'EVAL'}_${randomUUID()}`,
      isEval: !guest,
      isGuest: guest,
      city,
      address: `${city} City Centre`,
      diet: input.diet,
      allergens,
      defaultBudget,
    };

    this.usersById.set(user.id, user);
    const token = this.issueToken(user.id);
    return { user: toPublicProfile(user), token };
  }

  revokeToken(token: string): void {
    this.userIdByToken.delete(token.trim());
  }

  authenticateToken(token: string | undefined): UserProfile | null {
    if (!token) return null;
    const trimmed = token.trim();
    if (!trimmed) return null;
    const userId = this.userIdByToken.get(trimmed);
    if (!userId) return null;
    const user = this.usersById.get(userId);
    return user ? toPublicProfile(user) : null;
  }

  getProfile(userId: string): UserProfile | null {
    const user = this.usersById.get(userId);
    return user ? toPublicProfile(user) : null;
  }

  updateProfile(userId: string, patch: ProfilePatch): UserProfile {
    const existing = this.usersById.get(userId);
    if (!existing) {
      throw new AuthError('User not found.', 404);
    }

    if (patch.diet !== undefined) {
      assertValidDiet(patch.diet);
    }

    const updated: StoredUser = {
      ...existing,
      ...updatedDelivery(existing, patch),
      diet: patch.diet ?? existing.diet,
      allergens:
        patch.allergens !== undefined
          ? normalizeAllergens(patch.allergens)
          : existing.allergens,
      defaultBudget: patch.defaultBudget ?? existing.defaultBudget,
    };

    this.usersById.set(userId, updated);
    return toPublicProfile(updated);
  }

  private issueToken(userId: string): string {
    const token = randomBytes(32).toString('hex');
    this.userIdByToken.set(token, userId);
    return token;
  }
}
