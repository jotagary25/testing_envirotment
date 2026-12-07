import { describe, expect, test } from "bun:test";
import { ConfigError, readConfig } from "./config.ts";

const complete = {
  DATABASE_URL: "postgres://app:secret-db-pass@db.example.test:5432/lab",
  ADMIN_PASSWORD: "correct horse battery",
  APP_SECRET: "0123456789abcdef0123456789abcdef0123456789ab",
};

describe("reading the configuration from the environment", () => {
  test("the required variables are enough; the rest have defaults", () => {
    expect(readConfig(complete)).toEqual({
      databaseUrl: complete.DATABASE_URL,
      adminPassword: complete.ADMIN_PASSWORD,
      appSecret: complete.APP_SECRET,
      appUrl: null,
      port: 3000,
      mediaDir: "./data/media",
      demoEngine: false,
    });
  });

  test("the optional variables are read when present", () => {
    const config = readConfig({
      ...complete,
      APP_URL: "https://lab.example.test/",
      PORT: "8080",
      MEDIA_DIR: "/srv/media",
      ENABLE_DEMO_ENGINE: "1",
    });

    expect(config.appUrl?.origin).toBe("https://lab.example.test");
    expect(config).toMatchObject({ port: 8080, mediaDir: "/srv/media", demoEngine: true });
  });

  test("every missing or invalid variable is named at once, and no value is repeated back", () => {
    const read = () =>
      readConfig({
        DATABASE_URL: "mysql://app:secret-db-pass@db.example.test/lab",
        ADMIN_PASSWORD: "short-pass",
        APP_URL: "lab.example.test",
        PORT: "http",
      });

    expect(read).toThrow(ConfigError);
    const message = (() => {
      try {
        read();
        return "";
      } catch (error) {
        return (error as Error).message;
      }
    })();
    expect(message).toContain("DATABASE_URL");
    expect(message).toContain("ADMIN_PASSWORD");
    expect(message).toContain("at least 12 characters");
    expect(message).toContain("APP_SECRET");
    expect(message).toContain("APP_URL");
    expect(message).toContain("PORT");
    expect(message).not.toContain("secret-db-pass");
    expect(message).not.toContain("short-pass");
  });

  test("a blank required variable counts as missing", () => {
    expect(() => readConfig({ ...complete, APP_SECRET: "   " })).toThrow(/APP_SECRET/);
    expect(() => readConfig({ ...complete, DATABASE_URL: "" })).toThrow(/DATABASE_URL/);
  });
});
