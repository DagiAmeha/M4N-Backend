export function androidAppAssociation(env: NodeJS.ProcessEnv) {
  const packageName = env.ANDROID_APP_PACKAGE?.trim();
  const fingerprints = (env.ANDROID_APP_SHA256_FINGERPRINTS ?? "")
    .split(",")
    .map((value) => value.trim().toUpperCase())
    .filter(Boolean);

  if (!packageName || !/^[A-Za-z][\w]*(?:\.[A-Za-z][\w]*)+$/.test(packageName) ||
      fingerprints.length === 0 ||
      fingerprints.some((value) => !/^(?:[0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(value))) {
    return null;
  }

  return [{
    relation: ["delegate_permission/common.handle_all_urls"],
    target: {
      namespace: "android_app",
      package_name: packageName,
      sha256_cert_fingerprints: fingerprints,
    },
  }];
}

export function appleAppAssociation(env: NodeJS.ProcessEnv) {
  const appId = env.IOS_ASSOCIATED_APP_ID?.trim();
  if (!appId || !/^[A-Z0-9]{10}\.[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/.test(appId)) {
    return null;
  }
  return {
    applinks: {
      details: [{ appIDs: [appId], components: [{ "/": "/payment-complete" }] }],
    },
  };
}

export function paymentAppFallbackHtml(type: unknown): string {
  const isBook = type === "book";
  const route = type === "subscription" ? "/subscriptions"
    : isBook || type === "donation" ? "/payment-history" : "/home";
  const title = isBook ? "Read in the mobile app" : "Continue on the website";
  const message = isBook
    ? "Open the Mission For Nation mobile app and sign in with the account you used to pay. You’ll find your purchased book in My Library."
    : "If the app did not open, you can still sign in and access your account on the website.";
  const link = isBook || type === "donation" ? "View payment history" : "Open my account on the website";
  const portal = new URL("https://mfni.church/portal/");
  portal.hash = route;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <title>${title} · Mission For Nation</title>
    <style>
    body{font:16px/1.6 system-ui,sans-serif;margin:0;padding:24px;background:#fbf8f2;color:#1f1b14}
    main{max-width:520px;margin:12vh auto 0;padding:24px;border-radius:20px;background:#fff}
    h1{font:600 28px/1.2 Georgia,serif}a{color:#624600;font-weight:700}
    </style></head><body><main><h1>${title}</h1>
    <p>${message}</p>
    <a href="${portal.href}">${link}</a>
    </main></body></html>`;
}
