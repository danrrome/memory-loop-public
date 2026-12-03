# Memory Loop Capture: Firefox 0.5.0

This source version uses the product server and a Memory Loop account. It does not use the earlier Basic login for the personal SQLite server. The separate private HDrezka build is unchanged.

For a temporary test installation, open `about:debugging#/runtime/this-firefox`, click Load Temporary Add-on and select `manifest.json` in this folder. That button is in `about:debugging`, not `about:addons`. Repeat the temporary installation after restarting Firefox. A permanent signed build belongs to the release stage.

Find the installed extension's Internal UUID in `about:debugging#/runtime/this-firefox`. Add the exact `moz-extension://UUID` origin to the server's `PRODUCT_EXTENSION_ORIGINS`. This UUID belongs to a particular installation and may change after reinstalling; the manifest's Gecko ID is not a substitute. Restart your product server after changing its environment. Real server addresses and private IDs are not embedded in the source.

Open the extension with Alt+Shift+S. Enter the root HTTPS server address and the email and password of an existing confirmed Memory Loop account. Click Sign in and grant access to that HTTPS host. HTTP is allowed only for localhost/127.0.0.1; the test product server defaults to port 8766. Create a deck beforehand in the web or mobile app.

Select your deck and enter a word. Save without photo creates a note; the original 0.5.0 release described three cards, while current English templates also include the fourth typing card. Select screenshot area starts region selection in the current web tab; releasing the mouse sends that area to your account. Keep the same tab active during capture. A screenshot may be up to 6 MiB.

Choose field completion separately: dictionary, AI or no automatic completion. AI mode sends the word and image to OpenAI through the server and requires its feature flag and key. Results fill only empty fields of an unchanged note. If the note has been edited, newer changes are preserved. Job status is available in the mobile app. Generation shares the account budget. If the budget is exhausted, the original note remains saved without a new job.

Recover a lost response with Retry submission, which reuses the original keys. Do not create a new capture to retry an old one. The extension retains one unresolved submission in `storage.session` and survives background-process suspension. Fully closing the browser clears this temporary storage; check the server for created cards before submitting again. This is not a durable offline queue.

The password is not saved. `storage.session` holds a restricted, revocable capability; `storage.local` retains only the selected server address. Signing out removes the capability, deck, word and unfinished screenshot. If the network is unavailable, local private data is cleared, but server revocation must be confirmed by retrying sign-out. Switching accounts also clears previous data. The extension session permits listing owned decks, uploading an image and creating captures; it grants no access to another collection or grading operations.

Official references: [Chrome storage.session](https://developer.chrome.com/docs/extensions/reference/api/storage), [Firefox storage.session](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/storage/session).

AI requires separate consent under Data and privacy in the app or at the website's `/account-data` page. Selecting the extension's AI mode does not grant that consent. Without it, the word is saved but AI is not run, and the extension explains why. Deleting the account invalidates the extension session on its next server request.
