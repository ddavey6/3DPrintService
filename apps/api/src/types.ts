export interface Env {
  DB: D1Database;
  ASSETS?: Fetcher;
  ENVIRONMENT?: string;
  PUBLIC_BASE_URL?: string;
  TURNSTILE_SITE_KEY?: string;
  TURNSTILE_SECRET_KEY?: string;
  TURNSTILE_BYPASS_LOCAL?: string;
  SESSION_SECRET?: string;
  ADMIN_BOOTSTRAP_EMAIL?: string;
  ADMIN_BOOTSTRAP_PASSWORD?: string;
  GOOGLE_DRIVE_CLIENT_ID?: string;
  GOOGLE_DRIVE_CLIENT_SECRET?: string;
  GOOGLE_DRIVE_REFRESH_TOKEN?: string;
  GOOGLE_DRIVE_FOLDER_ID?: string;
}

export interface AdminUserContext {
  id: number;
  email: string;
  displayName: string;
  role: string;
}

export interface AppVariables {
  adminUser?: AdminUserContext;
  sessionTokenHash?: string;
}

export type HonoEnv = {
  Bindings: Env;
  Variables: AppVariables;
};
