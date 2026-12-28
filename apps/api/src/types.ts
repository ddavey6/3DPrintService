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
