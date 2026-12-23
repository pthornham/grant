# Keep in Touch

A small personal contact tracker for **contacts.grantthornham.com**.

- Business and friend contacts
- Last contact date, response status (waiting on them / your turn / replied) and check-in frequency
- Notes and a dated conversation log for each person
- Overdue and upcoming check-ins
- Import from an iPhone or iCloud contacts export (.vcf)
- Export to CSV for backups
- Works on desktop and phone (Share → Add to Home Screen on iPhone)

Hosted on GitHub Pages. Data is stored in Supabase behind a sign-in. **No contact data is ever stored in this repository.**

Try it with sample data anytime: `https://contacts.grantthornham.com/?demo`

## One-time setup

### 1. Create the database (Supabase)
1. Create a free account at supabase.com and click **New project**.
2. Open **SQL Editor → New query**, paste everything from `supabase-setup.sql`, and click **Run**.
3. Go to **Authentication → URL Configuration**:
   - **Site URL:** `https://contacts.grantthornham.com`
   - **Redirect URLs:** add `https://contacts.grantthornham.com`
4. Go to **Project Settings → API** (or **API Keys**) and copy the **Project URL** and the **anon / public** key.

### 2. Connect the app
Edit `config.js` and paste in the URL and anon key. Commit the change.

The anon key is meant to be public. The database rules only let a signed-in user see their own rows. **Never** put the `service_role` / secret key in this repo.

### 3. Add the sign-in code to the emails
So the app can be used from the iPhone home screen, the email must include a 6-digit code.
In Supabase → **Authentication → Emails** (Email Templates), edit both **Confirm signup** and **Magic Link**
and add this line to the message body, then save:

```html
<p>Your sign-in code: <strong>{{ .Token }}</strong></p>
```

### 4. Sign in and lock it down
1. Open the site, enter your email, and type the code from the email (or tap the link in Safari).
2. Once you're in, stop anyone else from making an account:
   - Supabase → **Authentication → Sign In / Providers** → turn off **Allow new users to sign up**.
   - In `config.js`, set `ALLOW_NEW_ACCOUNTS: false`.

## Files

| File | What it is |
|---|---|
| `index.html` | Page layout and dialogs |
| `styles.css` | Look and phone layout |
| `app.js` | App logic: list, details, logging, import, export |
| `vcard.js` | Reads .vcf contact files in the browser |
| `config.js` | Your Supabase URL and public key |
| `supabase-setup.sql` | Creates the tables and privacy rules |
| `CNAME` | Tells GitHub Pages to use contacts.grantthornham.com |

## Notes
- Free Supabase projects pause after a week with no activity. Your data isn't lost: sign in to supabase.com and click **Restore project**.
- Back up now and then with **⋯ → Export contacts (CSV)** and **Export conversations (CSV)**.
