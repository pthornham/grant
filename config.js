// Keep in Touch – settings
//
// Paste your Supabase project's details here.
// In Supabase: Project Settings → API (or "Data API" / "API Keys").
//
// The anon (public) key is DESIGNED to be public. It is safe in a public
// GitHub repo because the database's Row Level Security rules
// (supabase-setup.sql) only let a signed-in user see their own contacts.
// Never paste the "service_role" or "secret" key here.

window.APP_CONFIG = {
  SUPABASE_URL: "https://eztsnomglrdixfsgggnx.supabase.co",
  SUPABASE_ANON_KEY: "sb_publishable_wqFY5pOpOpRCAOh_9C3Oeg_UkDFN0Rm",

  // Leave true until you've signed in once and your account exists.
  // Then set it to false (and turn off "Allow new users to sign up" in
  // Supabase → Authentication) so nobody else can make an account.
  ALLOW_NEW_ACCOUNTS: true
};
