# Church Backend

Express 5 / TypeScript API for Firebase authentication, teaching and category management, events, testimonies, books, Chapa payments, donations, live status, and device tokens. MongoDB stores records; local cPanel disk stores uploads. No external media-storage account is needed.

## Deploy to cPanel

Follow [CPANEL_DEPLOYMENT.md](CPANEL_DEPLOYMENT.md). The upload package includes compiled `dist/` and a CommonJS Passenger entry point, `app.cjs`. It excludes credentials and node_modules. Install production dependencies on the server with `npm ci --omit=dev`, configure `.env`, upload the Firebase service-account file, run `npm run check:production`, then restart through cPanel.

## Local development

Use Node 22 or newer. Run `npm ci`, copy `.env.example` to `.env`, fill the actual values (use a local writable path for UPLOAD_DIR), and run `npm run dev`. For local HTTP development, set NODE_ENV=development and BASE_URL/UPLOAD_PUBLIC_URL accordingly. Never expose development settings publicly.

Run `npm test -- --runInBand` and `npm run build` before deployment. `npm start` loads the compiled server through `app.cjs`. The production check reports configuration/permission failures without printing secrets. The real server connects to MongoDB before listening. `/health` reports liveness; `/ready` returns 200 only while MongoDB is connected.

## Access and media

Registration requires a Firebase bearer token, takes identity from that token, and creates a normal user. Request bodies cannot assign admin or premium access. A trusted administrator can promote a verified existing account directly in MongoDB using both `role=admin` and `is_admin=true`.

Public images and audio are served from `/uploads`, backed by `UPLOAD_DIR/public`. Book PDFs use private file references, purchase checks, and expiring signed read links. New categories inherit their first teaching's cover if created through a teaching upload. Re-upload legacy externally stored book PDFs before using their read links. Back up upload data and MongoDB together.

`CORS_ORIGINS` restricts browser access to the configured website/dashboard origins. Native mobile clients do not need origin entries. A result-page query parameter never grants paid access; backend verification and entitlement checks determine access. Shared hosting may suspend idle processes, so the in-process housekeeping cron is best effort; subscription access also checks expiry dates at request time.

API contracts and form field names: [API_ENDPOINTS.md](API_ENDPOINTS.md).
