import { MemoryActivityLog } from "../activity/activity-log.ts";
import { MemoryAccountStore } from "../auth/memory-accounts.ts";
import { MemoryKeyStore } from "../keys/memory-key-store.ts";
import { describeAccountStore, describeActivityLog, describeKeyStore } from "./store-contracts.ts";

describeAccountStore("MemoryAccountStore", async () => new MemoryAccountStore());
describeActivityLog("MemoryActivityLog", async () => ({ log: new MemoryActivityLog(), userId: crypto.randomUUID() }));
describeKeyStore("MemoryKeyStore", async () => new MemoryKeyStore());
