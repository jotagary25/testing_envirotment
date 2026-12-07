/**
 * A yes/no choice of the user that survives a reload. The browser may hand
 * out no storage, or one that throws on every call (site data blocked): the
 * choice then lasts for as long as the page stays open.
 */

import { useCallback, useState } from "react";

/** The part of the browser's storage a remembered choice needs. */
export interface FlagStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** The browser's storage, or null when the browser refuses to hand it out. */
export function browserStorage(): FlagStorage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

const ON = "1";
const OFF = "0";

function readFlag(storage: FlagStorage | null, key: string): boolean {
  try {
    return storage?.getItem(key) === ON;
  } catch {
    return false;
  }
}

/** The flag, off until the user turns it on, and the way to change it. */
export function useStoredFlag(key: string, storage: FlagStorage | null): [boolean, (on: boolean) => void] {
  const [flag, setFlag] = useState(() => readFlag(storage, key));

  const change = useCallback(
    (on: boolean) => {
      setFlag(on);
      try {
        storage?.setItem(key, on ? ON : OFF);
      } catch {
        // Not remembered; the page goes on with the choice in memory.
      }
    },
    [key, storage],
  );

  return [flag, change];
}
