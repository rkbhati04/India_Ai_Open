import { describe, expect, it } from 'vitest';
import { UnknownAllergenError } from '../src/domain/allergens.js';
import { CITY_CENTERS, UnsupportedCityError, resolveCoordinates } from '../src/domain/cities.js';
import { AuthError, AuthService } from '../src/services/auth.js';

describe('AuthService', () => {
  it('supports signup, login, and password verification', () => {
    const auth = new AuthService();
    const { user, token } = auth.signup({
      email: 'Test@Example.com',
      password: 'test passphrase 123',
      city: 'bengaluru',
      diet: 'veg',
      allergens: ['Peanuts'],
      defaultBudget: 600,
    });

    expect(user.email).toBe('test@example.com');
    expect(user.city).toBe('Bengaluru');
    expect(user.allergens).toEqual(['peanut']);
    expect(auth.authenticateToken(token)?.id).toBe(user.id);

    const loggedIn = auth.login({ email: 'test@example.com', password: 'test passphrase 123' });
    expect(loggedIn.user.id).toBe(user.id);
    auth.revokeToken(token);
    expect(auth.authenticateToken(token)).toBeNull();
    expect(auth.authenticateToken(loggedIn.token)?.id).toBe(user.id);
    expect(() => auth.signup({ email: 'short@example.com', password: 'secret123', city: 'Delhi', diet: 'veg' })).toThrow(/15 characters/);

    expect(() =>
      auth.login({ email: 'test@example.com', password: 'wrong' }),
    ).toThrow(AuthError);
  });

  it('rejects duplicate email signup', () => {
    const auth = new AuthService();
    auth.signup({
      email: 'dup@example.com',
      password: 'test passphrase 123',
      city: 'Mumbai',
      diet: 'nonveg',
    });

    expect(() =>
      auth.signup({
        email: 'dup@example.com',
        password: 'test passphrase 123',
        city: 'Mumbai',
        diet: 'nonveg',
      }),
    ).toThrow(AuthError);
  });

  it('creates isolated eval users and normalizes/validates profile fields', () => {
    const auth = new AuthService();
    const a = auth.createEvalUser({
      diet: 'jain',
      allergens: ['peanuts', 'milk'],
      city: 'Delhi',
      budget: 400,
    });
    const b = auth.createEvalUser({
      diet: 'nonveg',
      allergens: [],
      city: 'Pune',
      budget: 1000,
    });

    expect(a.user.id).not.toBe(b.user.id);
    expect(a.token).not.toBe(b.token);
    expect(a.user.allergens).toEqual(['peanut', 'dairy']);
    expect(auth.authenticateToken(a.token)?.id).toBe(a.user.id);
    expect(auth.authenticateToken(b.token)?.id).toBe(b.user.id);
    expect(auth.authenticateToken('invalid-token')).toBeNull();
  });

  it('rejects unknown allergens and unsupported cities', () => {
    const auth = new AuthService();
    expect(() =>
      auth.createEvalUser({
        diet: 'veg',
        allergens: ['sesame'],
        city: 'Bengaluru',
      }),
    ).toThrow(UnknownAllergenError);

    expect(() =>
      auth.createEvalUser({
        diet: 'veg',
        allergens: [],
        city: 'Kolkata',
      }),
    ).toThrow(UnsupportedCityError);
  });

  it('updates profile and resolves city-center fallback coordinates', () => {
    const auth = new AuthService();
    const { user } = auth.createEvalUser({
      diet: 'veg',
      allergens: [],
      city: 'Chennai',
    });

    const updated = auth.updateProfile(user.id, {
      allergens: ['Tree Nuts'],
      defaultBudget: 800,
    });
    expect(updated.allergens).toEqual(['tree_nut']);
    expect(updated.defaultBudget).toBe(800);

    expect(resolveCoordinates('Chennai')).toEqual(CITY_CENTERS.Chennai);
    expect(resolveCoordinates('Chennai', 13.1, 80.2)).toEqual({
      lat: 13.1,
      lng: 80.2,
    });
  });
});
