<img src="apps/mobile/src/assets/launcher.png" width="96" height="96" alt="The Memory Loop application icon">

# Memory Loop

A vocabulary study app for keeping words in context. Build your collection, practise recognition and typing and let the review schedule follow your answers.

**Android Personal 0.6.29 · Under active development**

## Screenshots from Personal 0.6.2

| Decks | Study | Add a word |
| --- | --- | --- |
| <img src="art/mobile-decks.png" width="230" alt="Real Memory Loop Personal Android screen showing English decks and daily study counts"> | <img src="art/mobile-study-photo.png" width="230" alt="Real Memory Loop Personal Android study screen showing a cloze card with an original photorealistic puddle illustration and the Show answer button"> | <img src="art/mobile-add-word.png" width="230" alt="Real Memory Loop Personal Android form for adding a word with optional own-key AI assistance"> |

The cloze example shows a retired card type. Unedited captures from Memory Loop Personal 0.6.2 in an Android emulator, using the English interface and a separate sample collection. No personal collection or provider key is shown.

## What you can do

- Keep decks, notes, images and review history in a local collection folder on your Android device.
- Study offline, with separate daily limits for each deck and a schedule based on your answers.
- Recognise an English word in context or type it from a specific meaning.
- Browse, add and edit notes while retaining their study history.
- Generate a complete English study note with an illustration and pronunciation using your OpenAI key.
- Reopen the same collection folder after reinstalling to restore the saved material and progress.
- View local study statistics by day, period, deck or branch.
- Preview a replacement illustration for an existing word and decide whether to keep it.

## Install Personal

Download [Memory Loop Personal 0.6.29](https://github.com/danrrome/memory-loop-public/releases/download/personal-v0.6.29/MemoryLoop-0.6.29-personal.apk) from [Releases](https://github.com/danrrome/memory-loop-public/releases/tag/personal-v0.6.29) and install it on Android 7 or later.

Choose a local collection folder when first opening the app. Create a deck, add a note and start studying. Personal does not require a REImproved server account. Keep an independent backup of the complete collection folder, including its media; deleting the folder deletes that collection.

Install a compatible signed update over an earlier Personal version to keep your settings and collection access.

## Use your own OpenAI key

1. Open **Profile**, choose **OpenAI key**, enter your key and save it.
2. Select **Create card**, choose a deck and pick the study direction.
3. Enter a word and a style, then select **Generate with AI**. Review the result and tap **Save**. For an original quote or a screenshot, use **Fill in manually**.

The key is stored in the device's secure store, outside the collection, exports and packaged application. Reenter it after reinstalling. Remove it through the same settings screen when you no longer want to use it.

Requests go directly to OpenAI, require internet access and are billed to your OpenAI account. The application supplies its model, instructions and independent quality review; you do not need to configure a server address or write prompts. No provider key is distributed with this repository. Manual entry and local study remain available without a key or internet connection.

## Personal 0.6.29 · Slowed pronunciation and checked readings in context

Word and phrase recordings now play at 70% of their original speed with pitch correction. This applies to saved cards and editor previews. Example sentence audio keeps its usual speed. Your files and review schedule stay unchanged.

When you create a card with your own key, the app checks the British pronunciation against the full expression, sentence, definition, translation and grammatical role before ordering audio. Common ambiguous readings have additional local checks. For example, the noun in “within the confines of” has first-syllable stress. The voice receives the reviewed reading and silent context and should say only the requested word or phrase.

These checks can catch incorrect transcriptions. They cannot guarantee that a voice pronounces every sound correctly, and installing the update does not regenerate old recordings.

## Study and imported card fixes

Opening a deck now loads the next question and the counts for its subdecks without sending thousands of unused card records to the screen. Personal also reads the collection journal in small batches and shares the first media lookup.

After a grade is safely recorded in the folder and the working database, the app can acknowledge it while it prepares the next recovery copy. Removing older journal files no longer holds up the following answer.

Fixed stray audio filenames, empty labels and detached list markers on imported cards. Typing now uses descriptive Russian clues for 480 reviewed word senses where a loanword gave away the answer. The full translation stays on the back and in the editor. Custom translations outside these rules remain unchanged.

Install the update over the existing app and keep the same collection folder.

## Illustrations for individual meanings

Typing now shows only the picture for the meaning you are practising. If the meaning has no picture, the card leaves it out. Recognition keeps the primary picture on the front and shows additional illustrations beside their translations and examples on the back.

Open a saved card and choose **Illustration for this meaning** under an additional meaning. You can generate, preview and replace its picture without changing the other meanings. Replacement flags are separate too. Installing the update does not generate paid images or change review schedules.

## Picture size

Personal now requests one 816 × 816 WebP illustration per generation or replacement. If the result exceeds 100,000 bytes, Android compresses the existing file locally. It never orders another illustration to meet the size limit. The same storage limit applies to uploaded pictures.

Smaller files keep their original bytes. Large pictures can lose detail and may be reduced in resolution. If local compression cannot meet the size and similarity checks, the app rejects the file. Previously saved pictures are not automatically rewritten by installing this update.

A server-side size test requested 101 different scenes using GPT Image 2.6 Flare with WebP compression 35. One request was rejected. All 100 distinct images returned were under the limit before local processing, averaging 50,199 bytes with a maximum of 65,880 bytes. This sample measures file sizes, not a provider guarantee or a visual quality rating. Local tests covered the exact limit, overflow, malformed output and a browser save and reopen using a WebP sample.

## Reviewing and saving cards

When generation reaches 100%, the editor opens with the picture, recording and editable text. Review the fields, change anything you need and tap **Save**. The green bar means the draft is ready. The selected cards enter your deck only when you save. Keep the editor open until then. Leaving without saving discards the draft. Editing the text does not regenerate paid media.

Tap a saved card to open the same editor. Recognition and Typing share one set of fields and keep separate schedules. Distinct meanings have their own translation, definition, example and any alternate transcription. **Actions** opens the tools for existing cards, including moving a word or replacing an image.

Install over your current Personal app and keep the same collection folder.

## Creating cards from a word

Open **Create card**, choose a deck and select **Recognition**, **Typing** or **Both**. Enter an English word or phrase and an illustration style, then tap **Generate with AI**. You can reuse a recent style.

Personal prepares a Russian translation, an English definition, an example, a hint, usage notes, a British transcription, a recording and an illustration. Recognition shows the complete example. Typing hides every target part and keeps the audio and transcription for the answer. Both directions share the media and keep separate review histories.

The app checks the text, pronunciation file, scene and finished picture before saving. If a check fails, the form stays open. Retry a local save without paying for another generation. Requests already sent to OpenAI can still incur charges.

Generation uses your own OpenAI key and requires internet access. **Fill in manually** remains available offline. Movies keeps original frames. Install over your current Personal app and keep the same collection folder. Existing recordings and review schedules are unchanged.

## Example highlighting and undo

Recognition cards and answer sides now show the target in bold, in the same green as the transcription. In “We rely entirely on evidence”, only **rely** and **on** turn green. Typing still hides both parts until you answer.

Tap the undo arrow to return to the previous card without a spinner. You can choose a replacement grade while the app saves the undo. The app checks that the same card and note were restored before applying the correction. If storage fails, it asks you to retry.

## Pronunciation by meaning

The wide headphone button turns mint green during playback. Tap again to stop. Wide images fit their own proportions without empty bands above or below.

The small voice caption sits below the headphones. Screen readers announce play, stop and retry.

Recognition groups meanings by pronunciation. Tap the word audio on the front. Turn the card over to hear a different reading beside its meaning. For example, “row” as a line or a rowing action uses /rəʊ/, while “row” as an argument uses /raʊ/.

Typing keeps the sound and transcription hidden until the answer. The answer and the study editor select the reading for that meaning. Notes without alternate readings keep using their original recording.

## Study modes and typing hints

Recognition shows the word, example and available media, with selected meanings on the back. Typing asks for the full headword or phrase from a Russian meaning and a sentence gap. Each additional meaning you add gets its own review history. Use **Add meaning** under **Actions** to include a distinct sense with its own example.

Faded initials are visual hints. Type them yourself. Answers with 1 to 3 letters show no hints, 4 to 6 show one, 7 to 9 show two and longer answers show three. Spaces and punctuation do not count. Turn hints off in the profile for all decks, or choose a setting for a deck and its children. In separated expressions, the intervening words stay visible.

New cards start at 0/10. Existing active cards get a one-time estimate based on their scheduled review. Future answers adjust the score and limit interval growth. Recognition and each typing card are graded separately.

Cloze, reverse and Japanese cards remain stored with their history. Personal excludes them from study, counters and active statistics, so totals can decrease. Existing due dates stay intact. Dictionary entries without a usable example can remain on the back for reference.

## Review frequency by deck

Open the menu beside a deck and choose **Limit and reviews**. Select **Use profile** to follow your general setting, or choose a fixed target from 85% to 95%. You can also choose a target when creating a deck.

A card uses the setting of the deck it belongs to, including when you study a whole branch. An individual choice takes priority over the profile. Higher targets generally lead to more frequent reviews. The setting changes future grading decisions and leaves existing due dates and answer history intact.

## Schedule rollback

Open **Profile → Schedule rollback** before starting a session. Personal shows the first missed date and the current and proposed counts for each deck group. Confirm once to resume from that day across all decks.

Only full missed days count. The first study card of the day locks the option, even if you leave without grading it. Finish any pending save before trying again. Earlier versions did not record sessions that ended without an answer.

Personal verifies a local backup, then shifts due dates and the last review dates used to calculate intervals by the same number of days. Your actual answer dates, card content and daily limits stay intact. The backup references existing media files in the collection folder.

## Last-answer undo

Tap the arrow beside the pencil to undo your last answer. A regular card returns with its grading buttons, and a typing card returns with an empty input. You can also undo from the end of a session.

Personal restores the previous schedule and removes the mistaken answer from progress and statistics. Undo applies to one answer from the current study day, within the selected deck or branch. It works for answers saved with 0.6.15 or later.

## Daily study progress

Personal now shows one progress bar for the current stage. Reviews come first, followed by learning and relearning, then new cards. The deck screen still shows all three counts.

The first number counts saved answers in this stage today. The second includes those answers and the work scheduled through the end of your study day. Another learning step can increase the total. Progress follows the selected deck and its included subdecks, respects daily limits and survives a restart.

## Edit a card during study

Tap the small pencil in the top-right corner of the current card to edit it without leaving the session. **Basics** shows the most frequently edited fields. **More fields** opens the other text fields for that note type. Save to return to the same side of the card, or cancel to keep the original text.

Edits apply to all cards that share the note. They preserve the review schedule, history and media. The pencil is temporarily disabled while a previous answer is being saved.

## Background saves

Personal prepares one question ahead, including its front-side media. When you grade a card, the prepared question appears while the previous answer saves on your phone. You can reveal the next answer right away. Grading and typing unlock when the previous save is confirmed.

If the next question is still being prepared, the current card stays visible. A slow save can show a status message after three seconds. Correct typed answers advance without the old delay. Choosing **I don't know** still shows the solution until you tap **Continue**.

## Flag an illustration

During study, tap an English illustration and choose **Flag unsuitable image**. Open **Cards → To replace** to see the word, its example and deck. All cards for the same note share one flag. You can remove it or open the word to generate and preview a replacement. The current picture stays until you choose **Save illustration to word**.

Flags work offline, survive collection recovery and leave the review schedule unchanged. Generating a new image requires your OpenAI key and uses your balance. Movies keeps its original frames.

## Replace or add an illustration on an existing note

Memory Loop now checks who performs the action, what happens and which objects are involved. When a style refers to a fictional world, the planner looks for characters who hold the relevant roles and checks their relationships. If no established character fits, it can use an unnamed person in that role. Both the plan and the finished image must match the example. Existing cards keep their images until a replacement is saved.

Public references are checked before rendering. Source links appear beside the preview.

Planning allows one semantic correction. Provider failures do not trigger automatic retries. Planning, source searches and reviews add provider requests, time and cost. Live-provider generation through this version remains unverified.

Open a saved card and choose **Actions**. Enter a style in the Illustration panel, such as Naruto anime with expressive linework and warm colors. Choose Generate illustration, inspect the preview and confirm Save illustration to word. Requests go directly to OpenAI and use your provider balance. The app independently checks the image meaning and requested style before offering the preview.

Choose **Save style** to remember a description without generating an image. Tap a recently saved style to select it again. Personal keeps the last eight unique styles in the local collection, including the selected style between launches. Saving or choosing a style works offline and makes no provider request. Older collections keep their previous single-style preference.

The previous image stays attached until a replacement is saved. Confirmed images and their note links remain in your local collection folder. The last saved style is reused for the next word. Closing the screen before saving discards the pending preview. Movies decks keep their captured film frames.

## Study statistics

The Statistics tab works locally without a server connection. Select 7, 30, 90 or 365 days or all time, and choose a deck or its whole branch. View activity, answers, distinct studied cards and notes, first card answers, collection composition, retention, ratings and scheduled reviews. Dates use your study time zone.

Older Personal collections did not retain note creation dates. Those notes remain included in collection totals, and the added-notes chart explicitly reports unavailable dates. New notes retain their creation timestamp; missing historical dates and pre-answer intervals are not invented.

## Current scope

Personal 0.6.29 includes local collections, folder recovery, offline study, local statistics, own-key English note assistance and the illustration workflow with recently saved styles described above. Extension capture import is not included in this version. The optional server WordNet database is not bundled with Personal.

This repository contains the installable Personal application and the shared modules it uses. No REImproved server, hosted account or server configuration is required. Features and compatibility continue to evolve during active development.

## Part of REImproved

Part of REImproved, an ecosystem of focused apps connected through one REI account, shared settings and integrations. We rethink familiar tools, remove clutter and refine the everyday features that matter.

## Source and third-party notices

Public availability does not grant an additional open-source license for the original application code or branding. All rights are reserved while public licensing is being decided. Third-party components retain their own licenses; notices are included with the relevant resources.
