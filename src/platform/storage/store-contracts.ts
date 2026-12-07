/** Behaviour contracts of the platform's stores, run against every implementation. */

import { beforeEach, describe, expect, test } from "bun:test";
import type { ActivityLog } from "../activity/activity-log.ts";
import type { AccountStore } from "../auth/accounts.ts";
import type { CatalogEntry, KeyStore } from "../keys/key-store.ts";

const HOUR = 60 * 60 * 1000;

export function describeAccountStore(name: string, makeStore: () => Promise<AccountStore>) {
  describe(name, () => {
    let store: AccountStore;
    beforeEach(async () => {
      store = await makeStore();
    });

    test("a user is created once and found again by name", async () => {
      const created = await store.ensureUser("gary", "admin");
      const again = await store.ensureUser("gary", "admin");

      expect(created).toEqual({ id: created.id, username: "gary", role: "admin" });
      expect(again).toEqual(created);
    });

    test("a session is found by its token hash, with its user", async () => {
      const user = await store.ensureUser("gary", "admin");
      const expiresAt = new Date("2026-12-21T12:00:00.000Z");
      await store.createSession({ tokenHash: "hash-1", userId: user.id, credential: "fingerprint", expiresAt });

      expect(await store.findSession("hash-1")).toEqual({ tokenHash: "hash-1", user, credential: "fingerprint", expiresAt });
      expect(await store.findSession("hash-2")).toBeNull();
    });

    test("a deleted session is no longer found", async () => {
      const user = await store.ensureUser("gary", "admin");
      await store.createSession({ tokenHash: "hash-1", userId: user.id, credential: "c", expiresAt: new Date(Date.now() + HOUR) });

      await store.deleteSession("hash-1");

      expect(await store.findSession("hash-1")).toBeNull();
    });

    test("a remembered device is known afterwards; any other is not", async () => {
      const user = await store.ensureUser("gary", "admin");

      const at = new Date("2026-12-07T12:00:00.000Z");
      await store.rememberDevice("device-hash-1", user.id, "fingerprint-1", at);
      await store.rememberDevice("device-hash-1", user.id, "fingerprint-1", at);

      expect(await store.isKnownDevice("device-hash-1", "fingerprint-1")).toBe(true);
      expect(await store.isKnownDevice("device-hash-2", "fingerprint-1")).toBe(false);
      // Remembered under another password: not known any more.
      expect(await store.isKnownDevice("device-hash-1", "fingerprint-2")).toBe(false);
    });

    test("only the devices remembered before the instant are forgotten", async () => {
      const user = await store.ensureUser("gary", "admin");
      const instant = new Date("2026-12-07T12:00:00.000Z");
      await store.rememberDevice("old", user.id, "c", new Date(instant.getTime() - HOUR));
      await store.rememberDevice("recent", user.id, "c", new Date(instant.getTime() + HOUR));

      expect(await store.forgetDevicesRememberedBefore(instant)).toBe(1);

      expect(await store.isKnownDevice("old", "c")).toBe(false);
      expect(await store.isKnownDevice("recent", "c")).toBe(true);
    });

    test("only the sessions that expired before the instant are removed", async () => {
      const user = await store.ensureUser("gary", "admin");
      const instant = new Date("2026-12-07T12:00:00.000Z");
      await store.createSession({ tokenHash: "old", userId: user.id, credential: "c", expiresAt: new Date(instant.getTime() - HOUR) });
      await store.createSession({ tokenHash: "live", userId: user.id, credential: "c", expiresAt: new Date(instant.getTime() + HOUR) });

      expect(await store.deleteSessionsExpiredBefore(instant)).toBe(1);

      expect(await store.findSession("old")).toBeNull();
      expect(await store.findSession("live")).not.toBeNull();
    });
  });
}

export function describeActivityLog(name: string, makeLog: () => Promise<{ log: ActivityLog; userId: string }>) {
  describe(name, () => {
    test("what was done is stored with who, what, where and from which address, newest first", async () => {
      const { log, userId } = await makeLog();
      const user = { id: userId, username: "gary" };

      await log.record({ user: null, action: "session.sign_in_failed", section: null, target: null, details: { username: "root" }, address: "10.0.0.9" });
      await log.record({
        user,
        action: "transcription.recording_uploaded",
        section: "transcription",
        target: "rec-1",
        details: { filename: "reunión.mp4", durationMs: 9_000, nested: { engine: "assemblyai" } },
        address: null,
      });

      const [latest, earlier, ...rest] = await log.recent(10);
      expect(rest).toEqual([]);
      expect(latest).toMatchObject({
        user,
        action: "transcription.recording_uploaded",
        section: "transcription",
        target: "rec-1",
        details: { filename: "reunión.mp4", durationMs: 9_000, nested: { engine: "assemblyai" } },
        address: null,
      });
      expect(latest!.at).toBeInstanceOf(Date);
      expect(earlier).toMatchObject({ user: null, action: "session.sign_in_failed", details: { username: "root" }, address: "10.0.0.9" });
      expect(await log.recent(1)).toHaveLength(1);
      expect(await log.recent(0)).toEqual([]);
    });
  });
}

export function describeKeyStore(name: string, makeStore: () => Promise<KeyStore>) {
  const TRANSCRIPTION = { id: "transcription", label: "Transcription" };
  const catalog: CatalogEntry[] = [
    { service: "assemblyai", name: "AssemblyAI", sections: [TRANSCRIPTION], position: 0 },
    { service: "soniox", name: "Soniox", sections: [TRANSCRIPTION], position: 1 },
  ];
  const AT = new Date("2026-12-07T12:00:00.000Z");

  describe(name, () => {
    let store: KeyStore;
    beforeEach(async () => {
      store = await makeStore();
    });

    test("the catalog's services are stored in order, without keys", async () => {
      await store.syncCatalog(catalog);

      expect(await store.list()).toEqual([
        { service: "assemblyai", name: "AssemblyAI", sections: [TRANSCRIPTION], secret: null, updatedAt: null, updatedBy: null },
        { service: "soniox", name: "Soniox", sections: [TRANSCRIPTION], secret: null, updatedAt: null, updatedBy: null },
      ]);
    });

    test("a key is set and removed, recording who and when", async () => {
      await store.syncCatalog(catalog);

      const set = await store.setSecret("soniox", "sealed-text", "gary", AT);
      expect(set).toEqual({ service: "soniox", name: "Soniox", sections: [TRANSCRIPTION], secret: "sealed-text", updatedAt: AT, updatedBy: "gary" });

      const later = new Date(AT.getTime() + HOUR);
      const removed = await store.setSecret("soniox", null, "gary", later);
      expect(removed).toMatchObject({ service: "soniox", secret: null, updatedAt: later });
      expect((await store.list())[1]).toEqual(removed!);
    });

    test("a key can be set on the condition that none was ever set or removed", async () => {
      await store.syncCatalog(catalog);

      const first = await store.setSecret("soniox", "first", "environment", AT, { onlyIfNeverSet: true });
      const second = await store.setSecret("soniox", "second", "environment", AT, { onlyIfNeverSet: true });
      await store.setSecret("assemblyai", "typed", "gary", AT);
      await store.setSecret("assemblyai", null, "gary", AT);
      const afterRemoval = await store.setSecret("assemblyai", "again", "environment", AT, { onlyIfNeverSet: true });

      expect(first).toMatchObject({ service: "soniox", secret: "first" });
      expect(second).toBeNull();
      expect(afterRemoval).toBeNull();
      expect((await store.list()).map(row => row.secret)).toEqual([null, "first"]);
    });

    test("a service that is not stored cannot get a key", async () => {
      await store.syncCatalog(catalog);

      expect(await store.setSecret("openai", "sealed-text", "gary", AT)).toBeNull();
      expect(await store.list()).toHaveLength(2);
    });

    test("syncing again refreshes names, tags and order and leaves the keys alone", async () => {
      await store.syncCatalog(catalog);
      await store.setSecret("assemblyai", "sealed-text", "gary", AT);
      const NOTES = { id: "notes", label: "Notes" };

      await store.syncCatalog([
        { service: "gemini", name: "Gemini", sections: [NOTES], position: 0 },
        { service: "assemblyai", name: "AssemblyAI (Universal)", sections: [TRANSCRIPTION, NOTES], position: 1 },
      ]);

      const listed = await store.list();
      expect(listed.map(row => row.service)).toEqual(["gemini", "assemblyai", "soniox"]);
      expect(listed[1]).toEqual({
        service: "assemblyai",
        name: "AssemblyAI (Universal)",
        sections: [TRANSCRIPTION, NOTES],
        secret: "sealed-text",
        updatedAt: AT,
        updatedBy: "gary",
      });
    });
  });
}
