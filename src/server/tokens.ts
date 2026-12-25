import { errors, jwtVerify, SignJWT } from 'jose';

const ALGORITHM = 'HS256';
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

const keyOf = (secret: string) => new TextEncoder().encode(secret);

/** Holds only the user id and the expiry. The role is never taken from a token. */
export const createToken = (userId: string, secret: string): Promise<string> =>
  new SignJWT()
    .setProtectedHeader({ alg: ALGORITHM })
    .setSubject(userId)
    .setExpirationTime('7 days')
    .sign(keyOf(secret));

/** The user id, or null if the token is changed, expired or not signed by this server. */
export async function readToken(token: string, secret: string): Promise<string | null> {
  try {
    const { payload } = await jwtVerify(token, keyOf(secret), {
      algorithms: [ALGORITHM],
      requiredClaims: ['sub', 'exp'],
    });
    return UUID.test(payload.sub!) ? payload.sub! : null;
  } catch (error) {
    if (error instanceof errors.JOSEError) return null;
    throw error;
  }
}
