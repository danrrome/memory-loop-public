# Memory Loop Personal source

This directory contains the Personal Android application. The user-facing overview, download and own-key OpenAI setup are in the repository README.

For source development, install Node.js 22.13 or later, Java 17 and an Android development environment. Run `npm ci` in the repository root and here, then `npx expo run:android`. Personal is the only selected edition; no hosted authentication or backend settings are required. Development builds use a development identity. Signing a production build requires your own local signing configuration, which must not be committed.

Run `npm run typecheck` and `npm test` here to check the Personal source. The retained checks cover local collections, recovery and own-key assistance. Original source modules outside this directory are required; keep the repository layout intact.
