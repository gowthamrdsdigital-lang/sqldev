# Put Media Store online with your domain (Cloudflare Tunnel)

Result: `https://media.yourdomain.com` works from anywhere (phone on mobile data, other offices),
with free HTTPS, and **no ports opened on the router**.

```
Phone / laptop anywhere ──HTTPS──► Cloudflare ──secure tunnel──► cloudflared (this PC) ──► http://localhost:8080
```

Time: ~30 minutes. Most of it is waiting for the domain to become "Active".

## Before you start — have these ready
- [ ] Login for the website where you bought the domain (GoDaddy, Hostinger, BigRock, Namecheap…)
- [ ] An email for a free Cloudflare account
- [ ] The Media Store app running on this PC (auto-start task "MediaStore")

---

## Step 1 — Create a Cloudflare account (2 min)
1. Go to **https://dash.cloudflare.com/sign-up** and sign up (free).
2. Verify your email.

## Step 2 — Add your domain to Cloudflare (5 min)
1. In the dashboard click **Add a domain** (or "Add site").
2. Type your domain, e.g. `yourdomain.com` (without www) → **Continue**.
3. Choose the **Free** plan → Continue.
4. Cloudflare scans your existing DNS records → check the list looks right (your website, email "MX" records) → **Continue**.
   - ⚠️ If your domain already has a website or email, these records must be there, or they will stop working.
5. Cloudflare shows **two nameservers**, like:
   ```
   ada.ns.cloudflare.com
   rick.ns.cloudflare.com
   ```
   Keep this page open.

## Step 3 — Change nameservers at your domain provider (5 min + waiting)
1. Log in where you bought the domain.
2. Find **DNS / Nameservers** for the domain → choose **Custom nameservers**.
3. Replace the existing ones with the **two Cloudflare nameservers** → Save.
4. Back in Cloudflare click **Check nameservers**.
5. Wait until Cloudflare emails you that the domain is **Active** (usually 10 min – 2 hours, can be up to 24 h).

## Step 4 — Create the tunnel (5 min)
1. Cloudflare dashboard → **Zero Trust** (left menu). First time: pick a team name, choose the **Free** plan (may ask for a card; Free is $0).
2. **Networks → Tunnels → Create a tunnel**.
3. Type: **Cloudflared** → Name: `media-store` → **Save tunnel**.
4. Environment: **Windows**. Cloudflare shows a command that contains a long **token**. Copy it.

## Step 5 — Install cloudflared on this PC (3 min)
Open **PowerShell as Administrator** (right-click → Run as administrator) and run:
```powershell
winget install --id Cloudflare.cloudflared
```
Close and reopen the Administrator PowerShell, then run (paste your token):
```powershell
cloudflared.exe service install <PASTE-THE-LONG-TOKEN-HERE>
```
In the Cloudflare page the tunnel should turn **HEALTHY / Connected** within a minute. It now starts with Windows by itself.

## Step 6 — Point a web address to the app (2 min)
1. Next screen (or tunnel → **Public Hostname** → **Add a public hostname**):
   | Field | Value |
   |---|---|
   | Subdomain | `media` |
   | Domain | `yourdomain.com` |
   | Path | (empty) |
   | Service Type | **HTTP** |
   | URL | `localhost:8080` |
2. **Save**.

## Step 7 — Tell the app it is behind Cloudflare (2 min)
Edit `media-store\.env`:
```
TRUST_PROXY=1
```
(Keep `HOST=0.0.0.0` if you still want phones on the office Wi-Fi to use `http://192.168.0.192:8080`.
Set `HOST=127.0.0.1` if it should **only** be reachable through Cloudflare.)

Restart the app (Administrator PowerShell):
```powershell
Stop-ScheduledTask MediaStore; Start-ScheduledTask MediaStore
```

## Step 8 — Test
1. On your phone, **turn Wi-Fi off** (use mobile data).
2. Open **https://media.yourdomain.com** → the login page should appear with a 🔒 padlock.
3. Log in, upload a photo, play a video.

## Step 9 — Extra lock: Cloudflare Access (recommended, 5 min)
Only people you allow can even see the login page.
1. Zero Trust → **Access → Applications → Add an application → Self-hosted**.
2. Application domain: `media.yourdomain.com`.
3. Add a policy: Action **Allow**, Include → **Emails** → add the email addresses of your team.
4. Save. Now visitors must enter their email and a one-time code from Cloudflare **before** they reach the app login.

---

## Good to know
| Topic | Detail |
|---|---|
| Cost | Cloudflare account, tunnel, HTTPS, Access (up to 50 users): **free**. You only pay for the domain. |
| Upload size | Cloudflare allows 100 MB per request — fine, the app sends 8 MB pieces, so any file size works. |
| Speed from outside | Limited by this office's **internet upload speed**. Inside the office use `http://192.168.0.192:8080` — faster. |
| Video streaming | Cloudflare's free plan is not meant for heavy video streaming. Fine for a few admins; for many viewers, plan a different setup. |
| PC must stay on | If the PC is off, the site is down. Use a UPS. |

## If something goes wrong
| Problem | Fix |
|---|---|
| Domain stays "Pending" | Nameservers not changed yet, or typed wrong. Check at your domain provider. Wait longer. |
| Tunnel shows "Down" | Run `Get-Service cloudflared` (should be Running). Re-run the `service install` command with the token. |
| Error 502 / "Bad gateway" | The app is not running. `Start-ScheduledTask MediaStore`, check http://localhost:8080 on the PC. |
| "Too many failed attempts" for everyone after a few wrong logins | `TRUST_PROXY=1` is missing in `.env`, so the app sees every visitor as the same address. Add it and restart the app. |
