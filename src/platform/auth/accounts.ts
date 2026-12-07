/** Users and their sessions: the storage boundary of sign-in. */

import type { SignedInUser } from "../http/routes.ts";

export type User = SignedInUser;

export interface NewSession {
  /** A hash of the session token. The token itself is only ever held by the browser. */
  tokenHash: string;
  userId: string;
  /** A fingerprint of the password the session was opened with; a changed password ends the session. */
  credential: string;
  expiresAt: Date;
}

export interface StoredSession {
  tokenHash: string;
  user: User;
  credential: string;
  expiresAt: Date;
}

export interface AccountStore {
  /** Returns the user with that name, creating it with the role when it does not exist. */
  ensureUser(username: string, role: User["role"]): Promise<User>;
  createSession(session: NewSession): Promise<void>;
  findSession(tokenHash: string): Promise<StoredSession | null>;
  deleteSession(tokenHash: string): Promise<void>;
  /** Removes the sessions that expired before the instant; returns how many. */
  deleteSessionsExpiredBefore(instant: Date): Promise<number>;
  /** Remembers a browser the user signed in from, by a hash of its device token. Remembering it twice changes nothing. */
  rememberDevice(tokenHash: string, userId: string, at: Date): Promise<void>;
  isKnownDevice(tokenHash: string): Promise<boolean>;
  /** Forgets the devices remembered before the instant; returns how many. */
  forgetDevicesRememberedBefore(instant: Date): Promise<number>;
}
