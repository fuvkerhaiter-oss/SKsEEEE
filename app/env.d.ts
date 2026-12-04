declare namespace Cloudflare {
  interface Env {
    SUPABASE_URL: string;
    SUPABASE_SERVICE_ROLE_KEY?: string;
    SUPABASE_SECRET_KEY?: string;
    ADMIN_PASSWORD?: string;
    SESSION_SECRET?: string;
    STRIPE_SECRET_KEY?: string;
    STRIPE_WEBHOOK_SECRET?: string;
    RESEND_API_KEY?: string;
    EMAIL_FROM?: string;
    TURNSTILE_SECRET_KEY?: string;
    YOUTUBE_CHANNEL?: string;
  }
}
