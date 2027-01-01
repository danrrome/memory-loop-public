# Memory Loop Personal source

This directory contains the Personal Android application. The user-facing overview, download and own-key OpenAI setup are in the repository README.

For source development, install Node.js 22.13 or later, Java 17 and an Android development environment. Run `npm ci` in the repository root and here, then `npx expo run:android`. Personal is the only selected edition; no hosted authentication or backend settings are required. Development builds use a development identity. Signing a production build requires your own local signing configuration, which must not be committed.

Run `npm run typecheck` and `npm test` here to check the Personal source. The retained checks cover local collections, recovery and own-key assistance. Original source modules outside this directory are required; keep the repository layout intact.

## Personal 0.6.29 · Slowed pronunciation and checked readings in context

Word and phrase recordings now play at 70% of their original speed with pitch correction. This applies to saved cards and editor previews. Example sentence audio keeps its usual speed. Your files and review schedule stay unchanged.

When you create a card with your own key, the app checks the British pronunciation against the full expression, sentence, definition, translation and grammatical role before ordering audio. Common ambiguous readings have additional local checks. For example, the noun in “within the confines of” has first-syllable stress. The voice receives the reviewed reading and silent context and should say only the requested word or phrase.

These checks can catch incorrect transcriptions. They cannot guarantee that a voice pronounces every sound correctly, and installing the update does not regenerate old recordings.

## Study and imported card fixes

Opening a deck now loads the next question and the counts for its subdecks without sending thousands of unused card records to the screen. Personal also reads the collection journal in small batches and shares the first media lookup.

After a grade is safely recorded in the folder and the working database, the app can acknowledge it while it prepares the next recovery copy. Removing older journal files no longer holds up the following answer.

Fixed stray audio filenames, empty labels and detached list markers on imported cards. Typing now uses descriptive Russian clues for 480 reviewed word senses where a loanword gave away the answer. The full translation stays on the back and in the editor. Custom translations outside these rules remain unchanged.

## Illustrations for individual meanings

Typing now shows only the picture for the meaning you are practising. If the meaning has no picture, the card leaves it out. Recognition keeps the primary picture on the front and shows additional illustrations beside their translations and examples on the back.

Open a saved card and choose **Illustration for this meaning** under an additional meaning. You can generate, preview and replace its picture without changing the other meanings. Replacement flags are separate too. Installing the update does not generate paid images or change review schedules.

## Picture size

Personal now requests one 816 × 816 WebP illustration per generation or replacement. If the result exceeds 100,000 bytes, Android compresses the existing file locally. It never orders another illustration to meet the size limit. The same storage limit applies to uploaded pictures.

Smaller files keep their original bytes. Large pictures can lose detail and may be reduced in resolution. If local compression cannot meet the size and similarity checks, the app rejects the file. Previously saved pictures are not automatically rewritten by installing this update.

A server-side size test requested 101 different scenes using GPT Image 2.6 Flare with WebP compression 35. One request was rejected. All 100 distinct images returned were under the limit before local processing, averaging 50,199 bytes with a maximum of 65,880 bytes. This sample measures file sizes, not a provider guarantee or a visual quality rating. Local tests covered the exact limit, overflow, malformed output and a browser save and reopen using a WebP sample.

## Personal 0.6.25 · Added a shared card editor before saving

When generation reaches 100%, the editor opens with the picture, recording and editable text. Review the fields, change anything you need and tap **Save**. The green bar means the draft is ready. The selected cards enter your deck only when you save. Keep the editor open until then. Leaving without saving discards the draft. Editing the text does not regenerate paid media.

Tap a saved card to open the same editor. Recognition and Typing share one set of fields and keep separate schedules. Distinct meanings have their own translation, definition, example and any alternate transcription. **Actions** opens the tools for existing cards, including moving a word or replacing an image.

Install over your current Personal app and keep the same collection folder.

Checked a generated draft with previously recorded test data in a 390-pixel browser. Verified that the collection stayed empty before Save, then reopened both cards with the edited translation. Automated tests covered single and paired directions, separate meanings, unchanged schedules and safe save retries. No new paid generation was used.

## Personal 0.6.24 · Added a smooth progress bar for card creation

After you tap **Generate with AI**, the form shows the current step and a percentage. The bar advances as text, reference checks, audio and artwork finish. The percentage reflects completed steps, so it can pause while a request is running.

The bar stays blue until the local save succeeds. At 100% it turns green and briefly shows **Saved to your deck** before opening the note. An error or cancellation cannot trigger the success state. The app still checks the scene before requesting an image.

Install over your existing Personal app and keep the same collection folder.

Checked parallel completion, repeated events and delayed animation frames. A 390-pixel browser test using simulated progress events and an isolated collection recorded 97 progress values. The largest step was two percentage points. The test reused previously generated media and made no paid requests.

## Personal 0.6.23 · Added card creation from a word and an illustration style

Open **Create card**, choose a deck and select **Recognition**, **Typing** or **Both**. Enter an English word or phrase and an illustration style, then tap **Generate with AI**. You can reuse a recent style.

Personal prepares a Russian translation, an English definition, an example, a hint, usage notes, a British transcription, a recording and an illustration. Recognition shows the complete example. Typing hides every target part and keeps the audio and transcription for the answer. Both directions share the media and keep separate review histories.

The app checks the text, pronunciation file, scene and finished picture before saving. If a check fails, the form stays open. Retry a local save without paying for another generation. Requests already sent to OpenAI can still incur charges.

Generation uses your own OpenAI key and requires internet access. **Fill in manually** remains available offline. Movies keeps original frames. Install over your current Personal app and keep the same collection folder. Existing recordings and review schedules are unchanged.

A live test generated both directions for “waterfall” through the Personal form at phone width. The browser test took 9.716 seconds from the button press to the local database save. The test used a server-side runner for OpenAI calls and an isolated collection. We reopened the collection, verified both files and played the recording on all three intended sides. This timing is one result. Network conditions, provider load and scene corrections can make other requests slower. No physical Android device was tested for this release.

Personal uses the shared vocabulary review and scene planner. New word-only examples use the dictionary form and keep the particles of separated expressions. The style guides the example after the meaning has been chosen.

The app requests one utterance from `gpt-realtime-2.1-mini` with the `marin` voice, checks the transcript against the headword and adds about half a second of silence. It uses `gpt-image-2.6-flare` for the picture. The gallery and the word-only form use the same image checks. The app commits the selected cards, local media references and a retry receipt together. Prepared work stays in memory while the form is open.

## Personal 0.6.22 · Highlighted example words and made undo immediate

Recognition cards and answer sides now show the target in bold, in the same green as the transcription. In “We rely entirely on evidence”, only **rely** and **on** turn green. Typing still hides both parts until you answer.

Tap the undo arrow to return to the previous card without a spinner. You can choose a replacement grade while the app saves the undo. The app checks that the same card and note were restored before applying the correction. If storage fails, it asks you to retry.

Install the update over your current Personal app and keep the same collection folder. Grading rules and review intervals are unchanged.

The local controller keeps one previous card for undo. After reopening the session it can rebuild the preview from the saved undo point. The folder journal remains authoritative and the app still validates the study date and card version.

## Personal 0.6.21 · Widened the audio button and enlarged card illustrations

Doubled the width of the headphone button and kept it centred under the transcription. During playback the button turns mint green, the headphones turn dark and the play triangle becomes a stop square. Tap again to stop.

Increased the displayed width and height of square illustrations by 20%. Removed the empty bands above and below wide images in every deck. The app still shows the entire picture and keeps your original files.

Install this update over Personal 0.6.20 and keep your current collection folder. Review intervals and study progress are unchanged.

The native and web players share a 104 by 48 button in layout units. The player reports when playback starts and stops. The card uses the dimensions reported by the image loader to fit wide shots. A square occupies up to 80% of the available width.

## Personal 0.6.20 · Simplified pronunciation playback

Tap the headphones below a word to hear the recording. The triangle changes to a square during playback. Tap again to stop.

Moved the transcription closer to the word and centred the small voice caption under the button. Removed the duplicate pronunciation heading. The controls still have accessible names for play, stop and retry.

Review intervals and saved progress are unchanged. Install this update over your current Personal app and keep the same collection folder.

The native and web audio players use the same headphone button. The media metadata still supplies the existing voice caption. This release does not include personal decks, recordings or a speech model.

## Personal 0.6.19 · Added pronunciation by meaning

Recognition now groups meanings by pronunciation. Tap the word audio on the front. Turn the card over to hear a different reading beside its meaning. For example, “row” as a line or a rowing action uses /rəʊ/, while “row” as an argument uses /raʊ/.

Typing keeps the sound and transcription hidden until the answer. The answer and the study editor select the reading for that meaning. Notes without alternate readings keep using their original recording.

The update reads pronunciation data stored in your collection. It includes no voice model or private recordings and does not generate speech automatically. Install it over your existing Personal app and keep the same folder.

An alternate entry in a stored sense can include a reading with a matching headword, International Phonetic Alphabet (IPA) transcription and local audio asset ID. The attachment must belong to that note. Senses with the same pronunciation can reuse the main recording. Playback is manual. The app never needs a cloud speech provider to play a stored clip.

## Personal 0.6.18 · Added meaning-specific typing and adjustable hints

Personal now uses two study modes. Recognition shows the word, example and available media, with selected meanings on the back. Typing asks for the full headword or phrase from a Russian meaning and a sentence gap. Each additional meaning you add gets its own review history. Use **Add meaning** on the note to include a distinct sense with its own example.

Faded initials are visual hints. Type them yourself. Answers with 1 to 3 letters show no hints, 4 to 6 show one, 7 to 9 show two and longer answers show three. Spaces and punctuation do not count. Turn hints off in the profile for all decks, or choose a setting for a deck and its children. In separated expressions, the intervening words stay visible.

New cards start at 0/10. Existing active cards get a one-time estimate based on their scheduled review. Future answers adjust the score and limit interval growth. Recognition and each typing card are graded separately.

Cloze, reverse and Japanese cards remain stored with their history. Personal excludes them from study, counters and active statistics, so totals can decrease. Existing due dates stay intact. Dictionary entries without a usable example can remain on the back for reference.

## Personal 0.6.17 · Added review frequency settings for individual decks

Open the menu beside a deck and choose **Limit and reviews**. Select **Use profile** to follow your general setting, or choose a fixed target from 85% to 95%. You can also choose a target when creating a deck.

A card uses the setting of the deck it belongs to, including when you study a whole branch. An individual choice takes priority over the profile. Higher targets generally lead to more frequent reviews. The setting changes future grading decisions and leaves existing due dates and answer history intact.

## Personal 0.6.16 · Added schedule rollback for missed days

Open **Profile → Schedule rollback** before starting a session. Personal shows the first missed date and the current and proposed counts for each deck group. Confirm once to resume from that day across all decks.

Only full missed days count. The first study card of the day locks the option, even if you leave without grading it. Finish any pending save before trying again. Earlier versions did not record sessions that ended without an answer.

Personal verifies a local backup, then shifts due dates and the last review dates used to calculate intervals by the same number of days. Your actual answer dates, card content and daily limits stay intact. The backup references existing media files in the collection folder.

## Personal 0.6.15 · Added undo for the last study answer

Tap the arrow beside the pencil to undo your last answer. A regular card returns with its grading buttons, and a typing card returns with an empty input. You can also undo from the end of a session.

Personal restores the previous schedule and removes the mistaken answer from progress and statistics. Undo applies to one answer from the current study day, within the selected deck or branch. It works for answers saved with 0.6.15 or later.

## Personal 0.6.14 · Added daily progress for the current study stage

Personal now shows one progress bar for the current stage. Reviews come first, followed by learning and relearning, then new cards. The deck screen still shows all three counts.

The first number counts saved answers in this stage today. The second includes those answers and the work scheduled through the end of your study day. Another learning step can increase the total. Progress follows the selected deck and its included subdecks, respects daily limits and survives a restart.

## Personal 0.6.13 · Added a card editor to study sessions

Tap the small pencil in the top-right corner of the current card to edit it without leaving the session. **Basics** shows the most frequently edited fields. **More fields** opens the other text fields for that note type. Save to return to the same side of the card, or cancel to keep the original text.

Edits apply to all cards that share the note. They preserve the review schedule, history and media. The pencil is temporarily disabled while a previous answer is being saved.

## Personal 0.6.12 · Added study counts and prepared the next card in advance

See **New**, **Learn** and **Due** just below the study header. Personal prepares one question ahead, including its front-side media. When you grade a card, the prepared question appears while the previous answer saves on your phone. You can reveal the next answer right away. Grading and typing unlock when the previous save is confirmed.

If the next question is still being prepared, the current card stays visible. A slow save can show a status message after three seconds. Correct typed answers advance without the old delay. Choosing **I don't know** still shows the solution until you tap **Continue**.

## Personal 0.6.11 · Added a list of images to replace

During study, tap an English illustration and choose **Flag unsuitable image**. Open **Cards → To replace** to see the word, its example and deck. The four cards for a word share one flag. You can remove it or open the word to generate and preview a replacement. The current picture stays until you choose **Save illustration to word**.

Flags work offline, survive collection recovery and leave the review schedule unchanged. Generating a new image requires your OpenAI key and uses your balance. Movies keeps its original frames.

## Personal 0.6.10 · Updated illustration checks for the example sentence

Memory Loop now checks who performs the action, what happens and which objects are involved. When a style refers to a fictional world, the planner looks for characters who hold the relevant roles and checks their relationships. If no established character fits, it can use an unnamed person in that role. Both the plan and the finished image must match the example. Existing cards keep their images until a replacement is saved.

## Meaning-first illustrations in Personal 0.6.9

The shared planner compares scene choices, researches public references and independently reviews the selected subject, props and setting before rendering. A separate visual review checks the result against that plan. Source links are shown beside the preview. Additional requests use provider credit and time. A failed check keeps your previous image. Live generation through this version remains unverified.

## Personal 0.6.7

The current source includes local statistics, a branded automatic-startup screen, a private media-directory index and the illustration workflow. After saving an English note with its meaning, open its details, enter a style, generate a preview and confirm saving it. Live provider image generation was not verified for this release; see the release notes for completed checks and limitations.

New images and style preferences use the existing durable collection format. Prior media and schedules are retained. Repeating a local save does not issue another generation request. Device keys stay outside collection files and exports.

## Low-memory local builds

Run Android compilation, the full test suite and an emulator sequentially. Limit Gradle and Metro workers as well as native compile/link jobs; limiting Gradle workers alone does not cap Ninja. Use a process-group memory limit appropriate for the workstation. This release build used a 3 GiB group cap, one Gradle/Metro worker and one native compile/link job.
