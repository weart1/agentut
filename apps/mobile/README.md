# Agentut for iPhone, iPad and Android

One Expo app, version 1.0.0. Screens P-01 to P-08 of the specification and the main screens of the buyer, a small part for the company and the supplier. Big settings open on the site, already signed in.

## Look at it without a phone

```bash
pnpm --filter @agentut/mobile web
```

```bash
node apps/mobile/scripts/preview.mjs
```

This opens a browser build next to a local API on http://localhost:3010. Photos, contacts and apps are made up there. It exists for tests and pictures and is never published.

## Build for the stores

`eas.json` has three profiles: `development`, `preview`, `production`. A build needs accounts of the company:

| What | Where it is used |
|---|---|
| Apple Developer Program, App Store Connect | signing, push messages, purchases |
| Google Play Console, `google-services.json` in `GOOGLE_SERVICES_JSON` | signing, push messages, purchases |
| Products `agentut.sub.<16 hex>` | one for every paid plan; the API gives the name of the product |
| `apple-app-site-association` and `assetlinks.json` | the site serves them from the settings `APPLE_APP_ID` (team.bundle), `ANDROID_PACKAGE` and `ANDROID_CERT_SHA256` |

`app.config.ts` is the only source of the native projects: `ios/` and `android/` are generated and are not in the repository.

## Rules that a build checks

`node scripts/check-stores.mjs` stops a build when the app mentions a crypto payment, asks for an access outside the list, lets the system copy its data or allows an open connection.

## Where things are

- `src/app` screens, one file for each address
- `src/lib` data, queue for the time without a connection, keys, encrypted storage
- `src/ui` components with the shared colors and sizes
- `modules/phone-care` a small native module: sizes and prints of photos, list of apps on Android. It never deletes by itself
- `app-intents` Siri and Shortcuts on iOS

Nothing on the phone is kept open: the data is encrypted with a key from the Keychain or the Keystore, and signing out removes the key.
