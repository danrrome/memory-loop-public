<img src="apps/mobile/src/assets/launcher.png" width="96" height="96" alt="The Memory Loop application icon">

# Memory Loop

A vocabulary study app for keeping words in context. Build your collection, practise several kinds of recall and let the review schedule follow your answers.

**Android Personal 0.6.2 · Under active development**

## Screenshots

| Decks | Study | Add a word |
| --- | --- | --- |
| <img src="art/mobile-decks.png" width="230" alt="Real Memory Loop Personal Android screen showing English decks and daily study counts"> | <img src="art/mobile-study-photo.png" width="230" alt="Real Memory Loop Personal Android study screen showing a cloze card with an original photorealistic puddle illustration and the Show answer button"> | <img src="art/mobile-add-word.png" width="230" alt="Real Memory Loop Personal Android form for adding a word with optional own-key AI assistance"> |

Unedited captures from Memory Loop Personal 0.6.2 in an Android emulator, using the English interface and a separate sample collection. No personal collection or provider key is shown.

## What you can do

- Keep decks, notes, images and review history in a local collection folder on your Android device.
- Study offline, with separate daily limits for each deck and a schedule based on your answers.
- Practise contextual, recognition, reverse and typed-answer cards. The source also includes Japanese and kana presentations.
- Browse, add and edit notes while retaining their study history.
- Use your own OpenAI key to analyse an English word or phrase, review the suggested fields and approve them before saving.
- Reopen the same collection folder after reinstalling to restore the saved material and progress.

## Install Personal

Download [Memory Loop Personal 0.6.2](https://github.com/danrrome/memory-loop-public/releases/download/personal-v0.6.2/MemoryLoop-0.6.2-personal.apk) from [Releases](https://github.com/danrrome/memory-loop-public/releases/tag/personal-v0.6.2) and install it on Android 7 or later.

Choose a local collection folder when first opening the app. Create a deck, add a note and start studying. Personal does not require a REImproved server account. Keep an independent backup of the complete collection folder, including its media; deleting the folder deletes that collection.

Install a compatible signed update over an earlier Personal version to keep your settings and collection access.

## Use your own OpenAI key

1. Open **Profile**, choose **OpenAI key**, enter your key and save it.
2. Open the English note form and enter a word or phrase. Add context or an image when useful.
3. Request AI assistance. Read the suggested fields, apply the reviewed result and save the note.

The key is stored in the device's secure store, outside the collection, exports and packaged application. Reenter it after reinstalling. Remove it through the same settings screen when you no longer want to use it.

Requests go directly to OpenAI, require internet access and are billed to your OpenAI account. The application supplies its model, instructions and independent quality review; you do not need to configure a server address or write prompts. No provider key is distributed with this repository. Manual entry and local study remain available without a key or internet connection.

## Current scope

Personal 0.6.2 includes local collections, folder recovery, offline study and own-key English note assistance. New image and speech generation, extension capture import and local Personal statistics are not included in this version. The optional server WordNet database is not bundled with Personal.

This repository contains the installable Personal application and the shared modules it uses. No REImproved server, hosted account or server configuration is required. Features and compatibility continue to evolve during active development.

## Part of REImproved

Part of REImproved, an ecosystem of focused apps connected through one REI account, shared settings and integrations. We rethink familiar tools, remove clutter and refine the everyday features that matter.

## Source and third-party notices

Public availability does not grant an additional open-source license for the original application code or branding. All rights are reserved while public licensing is being decided. Third-party components retain their own licenses; notices are included with the relevant resources.
