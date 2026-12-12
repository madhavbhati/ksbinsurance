# THE KSB INSURANCE HUB™ — Policy Header App

Simple web app to attach **The KSB Insurance Hub™** renewal branding onto any insurance policy PDF:
- **Page 1:** Print-safe top detachable renewal header (`For Renewal Contact: 9811157973`)
- **Page 2 onwards:** Matching print-safe bottom renewal footer
- **100% Private:** PDF processing runs directly inside your browser (no policy file touches any external server)
- **Optional Auto-Mail:** Automatically email every stamped PDF to your inbox using a free Google Apps Script Gmail webhook (see `google-apps-script/Code.gs`).

## Live App (GitHub Pages)
Once GitHub Pages is enabled for `main` (`/ (root)`):
- **https://madhavbhati.github.io/ksbinsurance/**

## 30-Second Auto-Mail Setup (Free with Gmail)
1. Open https://script.google.com → **New project**.
2. Paste `google-apps-script/Code.gs` and click **Save**.
3. Click **Deploy → New deployment → Web app** (`Execute as: Me`, `Who has access: Anyone`) and authorize Gmail.
4. Copy the `/exec` URL, open **Auto-Mail Settings** at the bottom of the app, paste the URL + your email ID, and click **Save & Send Test Mail**.
