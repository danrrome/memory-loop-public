# Memory Loop statistics

Statistics show study consistency, answer volume, collection state and delayed-recall results. Answers, cards and notes are separate units: one note can have several card templates.

## Screen contents

| Section | Contents | Presentation |
|---|---|---|
| Today | Answers, cards, affected notes, new cards | Large counters |
| Activity | Answers by study day | Calendar |
| Work over the period | Learning, review and relearning | Stacked bars |
| Current collection | New, learning, young and mature cards | Ring chart |
| Upcoming reviews | Assigned dates and separate overdue count | Bars |
| Ratings | Forgot, Know and Remember frequency | Horizontal bars |
| Retention | First eligible answer to a card per study day | Percentage and sample size |
| Added and started | Imported material and first-rated cards | Separate series |

Study time, speed, hourly results, individual card history and Stability/Difficulty/Retrievability metrics are excluded. No statistics timers are added.

## Data rules

- Periods: 7, 30, 90, 365 days or all history.
- Selecting a parent deck includes its descendants.
- History follows a note's current location. Moving a note to another deck moves its past answers into that deck's statistics; overall activity dates remain unchanged. Historical deck membership is not stored separately.
- The calendar uses the app's study-day boundary and time zone.
- Historical charts are bounded by the selected period. Collection composition and future scheduled dates show the current state.
- Added means notes added to the app, including imports. Started means the first actual grading of a card.
- Young/mature status is determined by interval, with a 21-day boundary. A past answer uses its previous interval, not the newly assigned one.
- Retention counts the first eligible delayed answer to each card per day; minute-scale learning attempts are excluded. An empty sample is shown as a dash.
- An answer to a deleted card remains in whole-collection activity.
- A statistics event is written in the same transaction as its rating. Calculating statistics never changes due dates or scheduler parameters.

## Design and accessibility

The screen uses the main app's dark surfaces, rounded corners and blue/purple accents. Labels and numeric values supplement color so charts remain readable without distinguishing colors. On a phone, tap for details; with a keyboard, focus and activate. Empty data and loading errors have separate states. Switching filters must not display a stale result.

## Implementation sequence

1. Statistics scope and screen contract.
2. Study dates and periods with daylight-saving handling.
3. Statistics-event journal and migration of existing answers.
4. Transactional insertion of new events.
5. Activity and core counters.
6. Collection composition and added material.
7. Scheduled reviews and overdue cards.
8. Retention and rating distribution.
9. Verifiable statistics API.
10. Navigation, filters and main screen.
11. Accessible chart elements.
12. Calendar and answer-history bars.
13. Rings, retention and future workload.
14. Mobile interactions and error states.
15. Final validation, documentation and release.

Each stage is saved in a separate commit. The completed sequence is pushed to the remote repository together.

## Implementation and operation

`GET /api/stats?period=30` returns whole-collection aggregates. `deckId` restricts the query to the selected branch. Allowed periods are `7`, `30`, `90`, `365` and `all`. The response contains neither note content nor detailed individual-card history. An invalid period is rejected; an unknown deck returns 404.

At first startup, `statistics_events` is populated from the existing `review_log`. Migration is repeatable and verifies that the source tables are unchanged. New events are written in the same transaction as grading. The journal stores identifiers and the parameters needed for aggregates without cascading deletion. Answers deleted before this journal existed are not recreated automatically.

A new event stores the actual grading time. The timestamp used by the previous FSRS scheduler retains its existing meaning. Historical answers use their existing timestamps without invented durations or shifts of past dates. An unknown prior interval is not treated as mature.

Overdue cards are learned cards whose assigned date is before the current study day. A short learning step later today belongs to today's scheduled count but is not due yet. The forecast excludes technical `due` values on new cards and does not simulate future ratings.

Before deployment, create a consistent SQLite backup and preserve the sources being replaced, then verify the migration and API. When rolling back code, the added journal may remain in the database; do not overwrite new answers with an older SQLite database. Personal backups, databases and screenshots are not repository source files.

## Product API and mobile screen

Stage 10 brought the agreed metrics to React Native + Expo. `GET /api/v1/statistics` accepts `period=7|30|90|365|all`, optional `deck_id` and explicit `include_children=true|false`. Without `deck_id`, it returns the current owner's collection. Without `include_children`, only the selected deck is included. The mobile screen sends `include_children=true` by default. A foreign deck returns 404; ownership comes from the verified session and is also enforced with PostgreSQL row-level security.

Within a read-only transaction, PostgreSQL limits raw answers to the period's local boundaries using `AT TIME ZONE`. Separate all-time summaries retain the actual first saved answer date and the number of current notes whose study has started. Other rules use the same verified functions as the web client. Complete result parity was checked for all five periods, including Kyiv's 23-hour spring and 25-hour autumn days.

The mobile screen uses monthly calendars, stacked bars, collection/retention rings, horizontal rating bars and separate charts for added notes and first card answers. Tapping a day, bar group or legend opens or highlights exact values. Long periods are grouped into at most 24 consecutive buckets without losing totals. Assigned dates remain 30 separate days with horizontal scrolling. Colors and components follow Memory Loop rather than copying Anki's window.

A network error clears previous figures instead of presenting them as the new scope or zero. Changing a filter or account cancels the old request and rejects late responses. Empty retention remains null/a dash with a zero sample size. Neither the API nor the screen adds the four excluded sections.

The stage's recorded validation covered 242 server and 97 mobile tests, TypeScript/OpenAPI, Chromium at 320/390 pixels and both platform exports. The active SQLite installation was not switched by that stage; live Supabase and physical-device acceptance remained separate checks.
