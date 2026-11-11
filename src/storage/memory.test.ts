import { MemoryRecordingStore } from "./memory.ts";
import { describeRecordingStore } from "./store-contract.ts";

describeRecordingStore("MemoryRecordingStore", async () => new MemoryRecordingStore());
