import { randomInt } from 'node:crypto';

export const SESSION_TOKEN_LENGTH = 15;
export const SESSION_TOKEN_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
export const SESSION_TOKEN_PATTERN = /^[A-Za-z0-9]{15}$/;

/**
 * Generate a cryptographically secure, 15-character alphanumeric session token,
 * checking `isTaken` to guarantee uniqueness before saving.
 */
export function generateUniqueSessionToken(isTaken = () => false, maxAttempts = 16) {
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    let token = '';
    for (let i = 0; i < SESSION_TOKEN_LENGTH; i++) {
      token += SESSION_TOKEN_ALPHABET[randomInt(0, SESSION_TOKEN_ALPHABET.length)];
    }
    if (!isTaken(token)) {
      return token;
    }
  }
  throw new Error('Could not generate a unique session token.');
}
