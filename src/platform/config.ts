/**
 * Everything the app takes from the environment, read and checked once at start.
 * A message about a bad variable names the variable and never repeats its value.
 */

export class ConfigError extends Error {
  override name = "ConfigError";
}

export interface AppConfig {
  /** Connection string of the PostgreSQL database: server, port, user, password and database name. */
  databaseUrl: string;
  /** Password of the admin user. */
  adminPassword: string;
  /** Secret that encrypts the service keys stored in the database. */
  appSecret: string;
  /** The address the app is opened at once it is published; null while it is only used locally. */
  appUrl: URL | null;
  port: number;
  /** Folder where uploaded recordings are kept. */
  mediaDir: string;
  /** Adds an engine that returns a canned transcript and contacts no provider. */
  demoEngine: boolean;
}

export const MIN_ADMIN_PASSWORD_LENGTH = 12;
export const MIN_APP_SECRET_LENGTH = 32;

type Environment = Record<string, string | undefined>;

function parseUrl(text: string, protocols: readonly string[]): URL | null {
  try {
    const url = new URL(text);
    return protocols.includes(url.protocol) ? url : null;
  } catch {
    return null;
  }
}

export function readConfig(environment: Environment): AppConfig {
  const problems: string[] = [];
  const text = (name: string) => environment[name]?.trim() ?? "";

  const databaseUrl = text("DATABASE_URL");
  if (!databaseUrl) problems.push("DATABASE_URL is not set: the connection string of the PostgreSQL database.");
  else if (!parseUrl(databaseUrl, ["postgres:", "postgresql:"])) {
    problems.push("DATABASE_URL is not a PostgreSQL address like postgres://user:password@host:5432/database.");
  }

  const adminPassword = text("ADMIN_PASSWORD");
  if (!adminPassword) problems.push("ADMIN_PASSWORD is not set: the password of the admin user.");
  else if (adminPassword.length < MIN_ADMIN_PASSWORD_LENGTH) {
    problems.push(`ADMIN_PASSWORD needs at least ${MIN_ADMIN_PASSWORD_LENGTH} characters.`);
  }

  const appSecret = text("APP_SECRET");
  if (!appSecret) problems.push("APP_SECRET is not set: the secret that encrypts the stored service keys.");
  else if (appSecret.length < MIN_APP_SECRET_LENGTH) {
    problems.push(`APP_SECRET needs at least ${MIN_APP_SECRET_LENGTH} characters.`);
  }

  const appUrlText = text("APP_URL");
  const appUrl = appUrlText ? parseUrl(appUrlText, ["http:", "https:"]) : null;
  if (appUrlText && !appUrl) problems.push("APP_URL is not an address like https://lab.example.com.");

  const portText = text("PORT");
  const port = portText ? Number(portText) : 3000;
  if (!Number.isInteger(port) || port < 1 || port > 65_535) problems.push("PORT is not a port number between 1 and 65535.");

  if (problems.length > 0) throw new ConfigError(`The app cannot start:\n- ${problems.join("\n- ")}`);

  return {
    databaseUrl,
    adminPassword,
    appSecret,
    appUrl,
    port,
    mediaDir: text("MEDIA_DIR") || "./data/media",
    demoEngine: text("ENABLE_DEMO_ENGINE") === "1",
  };
}
