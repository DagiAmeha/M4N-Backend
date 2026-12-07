# Deploy the church backend to Yegara cPanel

This package contains the compiled backend. Install its dependencies on the Linux server; do not upload Windows node_modules. The backend stores new media on the cPanel server and PDFs privately. MongoDB stores records and file references.

## 1. Confirm the hosting supports Node.js

Look for **Setup Node.js App**, **Application Manager**, or **Web Apps** in cPanel. The domain purchase alone does not establish Node.js support. Ask Yegara to enable Node.js if no such feature exists. Use Node.js **22 or 24**. The project requires at least Node 22.

These steps use CloudLinux's Setup Node.js App. If your account only has Application Manager, register the same root/domain and ask Yegara to set PassengerStartupFile to `app.cjs`. If it has Web Apps with a startup command instead, use `npm start`.

## 2. Choose the API domain

Use a dedicated subdomain, such as `app.mfni.church`, if it is already the API domain configured in Flutter. If that domain hosts your website, choose a separate API subdomain instead and update Flutter's API_BASE_URL. Do not replace an existing website unintentionally.

Create/confirm the subdomain in cPanel Domains and enable its SSL certificate using SSL/TLS Status / AutoSSL. DNS must point to this hosting account. The Node application must be mounted at `/` on its API subdomain so `/api`, `/uploads`, `/payment-result`, `/health`, and `/ready` reach the same app.

## 3. Upload and extract

Create `/home/YOUR_CPANEL_USERNAME/church-backend` outside `public_html`. Upload `cpanel-backend.zip` in File Manager and extract there. `app.cjs`, `package.json`, `package-lock.json`, and `dist/` must sit directly inside `church-backend`, not inside an extra nested folder. Enable Show Hidden Files to see `.env.example`.

Do not upload `.git`, local `.env`, Windows node_modules, or your entire Desktop directory. The archive excludes these.

## 4. Register the Node application

In Setup Node.js App → Create Application:

| Field | Value |
| --- | --- |
| Node.js version | 22.x or 24.x |
| Application mode | Production |
| Application root | `church-backend` |
| Application URL | Your API subdomain, path `/` |
| Application startup file | `app.cjs` |

Save. The CommonJS wrapper loads the compiled ES module server. No PM2 or separate background `npm start` process is needed when Passenger manages the app.

## 5. Configure environment and Firebase

Copy `.env.example` to `.env` inside `church-backend`, then replace every placeholder. Keep the file private (permissions 600 if supported).

- `BASE_URL`: exact HTTPS API origin, no `/api` and no trailing slash.
- `PAYMENT_RETURN_URL`: use `https://mfni.church/portal/#/payment-result` once the Flutter web build is live at `/portal/`. Chapa's callback and browser return go through the API verifier before the browser reaches this page.
- `CORS_ORIGINS`: exact website and dashboard origins, separated by commas, without trailing slashes. Include both www and non-www origins only if both are used. Native mobile requests need no origin entry.
- `MONGODB_URI`: actual MongoDB database URI, including the database name. URL-encode special characters in its username/password. A cPanel MySQL database cannot replace MongoDB.
- `JWT_SECRET`: generate a new random secret locally using `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`. Paste its output here. Keep the same secret across restarts; rotating it invalidates dashboard JWTs and book links. Any dashboard service that signs backend JWTs must use the same secret.
- `CHAPA_SECRET`: a valid Chapa secret; use a test key first. Live status is optional.
- `UPLOAD_DIR`: `/home/YOUR_CPANEL_USERNAME/church-data/uploads`. Create `church-data` outside `public_html`; the app creates its upload folders. The Node process must own or be able to write there. Never use permissions 777.
- `UPLOAD_PUBLIC_URL`: `https://YOUR_API_DOMAIN/uploads`. This is an Express route, not a directory you must create in public_html.
- `SERMON_OFFLINE_DAYS` controls how often the mobile app needs to renew a premium offline license. Defaults to 7 and accepts 1–30 days. Membership expiry always takes precedence.

In Firebase Console → Project Settings → Service accounts, generate/download the Admin SDK key for the same Firebase project as Flutter. Upload it as `serviceAccountKey.json` beside `app.cjs` (permissions 600 if supported). Leave `FIREBASE_SERVICE_ACCOUNT_JSON` empty when using this file. Alternatively set that variable to the complete JSON on one line, preserving escaped `\n` in its private key.

cPanel's environment-variable UI can also set these values. Values set there take precedence over `.env`, so avoid contradictory duplicates. Do not manually set PORT unless Yegara instructs you to.

## 6. Allow database access and install dependencies

If using MongoDB Atlas, add this server's outbound IP to Atlas Network Access and give its database user access to the chosen database. Ask Yegara for the outbound IP and confirm outbound MongoDB/DNS, Firebase HTTPS, and Chapa HTTPS are permitted.

Copy the environment activation command shown by Setup Node.js App into cPanel Terminal, then:

```sh
cd /home/YOUR_CPANEL_USERNAME/church-backend
npm ci --omit=dev
npm run check:production
```

Do not type a guessed activation path. If no Terminal is available, use Run NPM Install in the application manager and ask Yegara to run the production check. The ZIP already includes `dist/`, so no server TypeScript build is required. The check validates settings, credential loading, and upload directory permissions without printing secrets; it does not make a payment or connect to MongoDB.

## 7. Start and verify

Click Restart in Setup Node.js App. Application Manager users can create/touch `tmp/restart.txt` under the application root to trigger Passenger restart. Read Passenger/application logs if startup fails; the app stops with an explicit configuration error if required settings are missing.

Open these URLs on your API domain:

1. `/health` → status `ok`.
2. `/ready` → status `ready` (database connected).
3. `/api/live` → offline by default, with a data object.
4. `/payment-result?status=pending` → the standalone branded result screen. Opening it manually only previews the UI and never changes access.

If SSL/HTTPS returns a directory listing, a static 404, or another site, the subdomain is not mapped to the Node application correctly. Do not add random Apache rules over the block generated by the Node manager; ask Yegara to correct the application mapping.

## 8. Connect dashboard, mobile, and checkout

Set the dashboard's `VITE_API_BASE_URL` to `https://YOUR_API_DOMAIN`. Rebuild Flutter web/mobile using `--dart-define=API_BASE_URL=https://YOUR_API_DOMAIN/api`. Publish the Flutter web build with its `/#/donations` and `/#/payment-result` routes before distributing the updated app. Set `PAYMENT_RETURN_URL=https://mfni.church/portal/#/payment-result` for Mission For Nation.

For Mission For Nation, build Flutter web with `--base-href /portal/` and upload the build into the `mfni.church/portal/` directory. The receipt's **Open in app** button links to `https://app.mfni.church/payment-complete`. If the browser handles that link, the API serves a page with a link back to the web portal.

Set `ANDROID_APP_PACKAGE` to the installed app's package name and `ANDROID_APP_SHA256_FINGERPRINTS` to the colon-delimited signing-certificate SHA-256 fingerprint from the distributed app. For Play builds use the Play app-signing certificate. Separate multiple fingerprints with commas. Set `IOS_ASSOCIATED_APP_ID` to the App ID prefix and bundle identifier from the signed iOS app. Verify that `https://app.mfni.church/.well-known/assetlinks.json` and `https://app.mfni.church/.well-known/apple-app-site-association` serve JSON directly over HTTPS. If the hosting layer intercepts either path, serve the matching JSON directly from the API subdomain's document root with no redirects.

Register a normal user, verify the email, sign in, and check profile loading. Promote a trusted existing account in MongoDB by setting both `role: "admin"` and `is_admin: true`; public registration cannot assign admin or premium privileges.

Test creating/editing a category, teaching with cover/audio, event cover, testimony images, and book cover/PDF. Open returned image/audio URLs from a phone; test seeking within audio. Verify PDF access is refused before purchase. Create an active subscription plan with a valid price/currency/duration. Run test Chapa book, subscription, and donation checkouts, including pending/failed results and returning twice. Confirm access/history updates using the correct account before switching to a live secret.

## 9. Upload limits, backups, and existing files

Each uploaded file is limited to 100 MB. Ask Yegara to allow at least that request size (plus multipart overhead) and enough request time for audio uploads; Apache/LiteSpeed/ModSecurity can enforce smaller limits. Native uploads are multipart, not PHP uploads, so changing PHP settings alone may not help.

Back up both MongoDB and `church-data/uploads`. Keep that data directory when replacing application code. The API now serves existing `public/sermons/audio` files through protected routes, so keep those files in place. New audio uploads go into `private/sermons/audio`. Open the dashboard after deployment and re-upload the source files for premium teachings marked **Re-upload required**. Remove old public copies from the external host if you control it.

Deploy the backend before releasing the mobile Downloads feature. Test downloading a free and a premium teaching, reopening the app in airplane mode, switching accounts, and renewing an expired offline license. Verify that the old direct `/uploads/sermons/audio/…` URL is private and the signed audio route supports playback and seeking. Private books from the removed provider still require a new upload.

Passenger can suspend an idle app, so subscription expiry and payment reconciliation run only while the Node process is active. Payment callbacks still verify transactions when Passenger starts the app to serve the callback. Paid-content access also checks subscription expiry dates during requests.

### Push notifications and subscription reminders

The backend uses the same Firebase project as the mobile app to send pushes. Enable the Firebase Cloud Messaging API for that project and configure the iOS APNs key in Firebase if you publish for iPhone. Users receive pushes on registered devices that allow notifications, and can also fetch their saved inbox from the app.

Run the maintenance job from cPanel Cron Jobs every five minutes. The same job sends reminders and retries notification delivery and pending account deletions while Passenger is idle. Use the Node executable and application directory for your hosting account, with the same MongoDB and Firebase settings available to the command. For example:

```cron
*/5 * * * * cd /home/YOUR_CPANEL_USERNAME/church-backend && /absolute/path/to/node dist/send-notifications.js
```

The job queues one reminder when an account's teaching access ends within three days. Payment notices are saved after Chapa confirms payment.

For an existing deployment, extract the new archive into the current Node application root, replacing the startup file, dependency manifests, and compiled code. Preserve the server's `.env`, `serviceAccountKey.json`, and upload directory. Run `npm ci --omit=dev` if dependencies changed, then restart in cPanel and check `/health` and `/ready`. Event registrations, payment settlement, and account deletion use MongoDB transactions, which require a replica set or sharded cluster such as MongoDB Atlas.

For the Play release, deploy the updated Flutter web portal with `privacy.html` and `delete-account.html`, then test a deletion using a disposable account. The cleanup worker checks pending Firebase and file cleanup at startup and each minute while the Node application runs. Use the Play app-signing SHA-256 certificate and package name in `ANDROID_APP_SHA256_FINGERPRINTS` and `ANDROID_APP_PACKAGE` before testing links from a Play installation.

On startup, existing event schedules are converted to separate `date` and `time` strings. Existing text labels take precedence, and legacy timestamps are split using Africa/Addis_Ababa time. The conversion preserves creation/update timestamps and removes the old schedule fields once both strings are available.

References: [cPanel Node deployment](https://docs.cpanel.net/knowledge-base/web-services/how-to-install-a-node.js-application/), [CloudLinux Node Selector and ES module wrapper](https://docs.cloudlinux.com/cloudlinuxos/cloudlinux_os_components/#node-js-selector).
