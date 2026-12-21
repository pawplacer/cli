# PawPlacer CLI changelog

## [3.3.0]

Send `"prescreen": true` in `people create --data` with an adopter, foster or volunteer name and email. Staff can send the full application from that pending profile.

Submit general adoption and foster applications with `people create`. Leave pet IDs blank or send `application.pet_ids` as an empty array. The CLI skips the pet prompt when pet selection is off.

## [3.2.0]

Read and update individual compatibility and house training answers, current shots and declaw status on enabled pet forms. Use `true`, `false` or `null`. The `good_with` and `bad_with` lists are deprecated for standard answers. They still work for shelter-specific choices. Writing either list replaces the entire list. The new temperament choices are `confident`, `foodMotivated` and `resilient`.

See [listing answers](README.md#listing-answers).

## [3.1.0] - 2026-12-12

Run `pawplacer pets update DOG-42` and choose **Status** to record an adoption, assign a foster or return a pet to its owner. You can search by name or email, paste an ID or add someone new.

- Choose **Assign a foster** if the pet is already in foster care.
- In a script, pass contact fields with `--set` or in JSON. Use `--dry-run` to check the dates and contact details before saving.
- If you change your mind about the status, the CLI clears the previous contact and date from your draft. Your other answers stay put.

See the [placement commands](README.md#record-a-placement).

## [3.0.0] - 2026-12-07

3.0.0 follows 1.x. Versions 2.0.0 through 2.3.1 were preview releases and are deprecated on npm. This entry lists every change from 1.x; it needs Node.js 22.12 or newer and is built on `pawplacer-sdk` 3.0.0.

### Upgrade from 1.x

| 1.x                                                                      | 3.0                                                                                                                                                                |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| JSON on stdout for every command                                         | Tables and labeled records in a terminal, JSON when piped; `-o json` for JSON anywhere                                                                             |
| `--json` on reads                                                        | `-o json`                                                                                                                                                          |
| `custom_field_data` in payloads                                          | Top-level keys: workspace fields are plain keys                                                                                                                    |
| `show_public`, `image_urls`, `age_birthday`                              | `visible_to_adopters`, `photos`, `birthday`                                                                                                                        |
| `image_url`, `global_adoption_fee`, `adopted_on`, `primary_veterinarian` | Gone: `photos[0]`, `adoption_fee` (the pet's own fee or the rules fee), `outcome_date`, and `primary_veterinarian_id` with the vet's name as its form option label |
| `breeds`, `colors`                                                       | `breed`, `color`                                                                                                                                                   |
| `microchip_id` on every read                                             | Internal-only: `pets get --include-internal`, with a key that can read internal pet fields                                                                         |
| `age_years`, `age_months` as text                                        | Whole numbers                                                                                                                                                      |
| `""` for an unset value                                                  | `null` (`[]` for an unset list)                                                                                                                                    |
| `xSmall`, `youngest`, `firstTimeOwners`, …                               | `x_small`, `baby`, `first_time_owners`, …                                                                                                                          |
| `adoption-fees`: `{ "fees": [...] }`, `attribute_type` `gender`          | A list of rules; `attribute_type` `age`, `health`, `sex`, or `size`, and `attribute_value` a pet value, such as `poor`, `good`, or `great` for health              |
| People lists with a `type` beside the data                               | `{ data, total, limit, offset, hasMore, nextCursor }`, like pets                                                                                                   |
| `people get <id> --type <type>`                                          | `people get <id>`                                                                                                                                                  |
| `people list --type <type>` (required)                                   | `people list`, with `--type` optional and repeatable                                                                                                               |
| `people custom-fields --type <type>`                                     | `people form <type>`, with the fields under `fields`                                                                                                               |
| `pets custom-fields`                                                     | `pets form`, with the fields under `fields`; `pets form <id-or-custom-id>` for the form a pet uses                                                                 |
| `contracts --type <type>`                                                | `contract <type>`                                                                                                                                                  |
| `pets search <query>`, `pets status <status>`                            | `pets list --search <query>`, `pets list --status <status>`                                                                                                        |
| `--json '<payload>'` on writes                                           | `--data '<payload>'`, or `--set key=value`                                                                                                                         |
| `--prompt`                                                               | Removed: the CLI prompts in a terminal when you give no payload                                                                                                    |
| `--compact`                                                              | `-o ndjson`                                                                                                                                                        |
| `--stdin`                                                                | Pipe the JSON in, or `--file -`                                                                                                                                    |
| `--updated-since <iso>`                                                  | `--since <date>`                                                                                                                                                   |
| `--no-auto-idempotency-key`, `--retry`                                   | Removed: every write sends an idempotency key and retries safely                                                                                                   |
| `--no-cache`, `--force-refresh`                                          | Removed: the CLI always reads fresh data                                                                                                                           |
| Exit code 1 for every failure                                            | 2 for usage errors and payloads that fail a check, 1 for API and connection errors, 130 for a cancelled prompt                                                     |

A removed command, flag, or `custom_field_data` payload prints what to use instead.

### Setup

- `pawplacer login` takes the key from `--api-key`, stdin, or a prompt, checks it, and saves it with its API URL in `~/.config/pawplacer/credentials.json`, written readable only by you; `pawplacer logout` deletes it, and says when `PAWPLACER_API_KEY` is still set. `--api-key` and `PAWPLACER_API_KEY` still come first, the saved key is never sent to a different API URL, and the CLI warns when the saved file is readable by other users.
- The API URL must use `https://`, apart from `localhost`, `127.0.0.1`, and `[::1]`.
- `pawplacer doctor` names the API URL it checks, and shows where the key came from, the server's API version, the CLI and SDK versions, the rate limit, timings, and the sample-data state. When the key is refused, or the server doesn't speak API 3 yet, it still shows the masked key, its source, and the API URL.
- `pawplacer guide` offers read-only tasks from a menu; `guide --demo` lets you practice creating a pet without an account.
- `PAWPLACER_API_URL` or `--api-url` sets the API host, and `--timeout` the time each API call may take, retries included. Global options are listed once, in `pawplacer --help`.
- The CLI prompts only when stdin and stderr are both terminals and `CI` isn't set.

### Fields and values

- Every field is one key, the same in output, `--set`, `--fields`, and the API. Workspace fields are plain keys beside the built-in ones.
- Choices are stable keys such as `x_small` and `first_time_owners`. Tables and records show their labels from your form; JSON, NDJSON, and CSV keep the keys. Writes take a key or its label for every choice field.
- `pets form` and `people form <type>` list every field with its key, label, type, whether it's required, its section, whether it's internal-only, and its options; `-o csv` and `-o ndjson` print one row per field. `people form` adds the application settings.

### Reading

- Lists print as tables and records as labeled fields in form order in a terminal, and as JSON when piped. `-o, --output` picks `table`, `json`, `ndjson`, or `csv`, and `--fields` keeps only the keys you name, with their labels as table headers; a key that isn't on the form is refused.
- The pets table shows your Pet ID (`custom_id`) column; the people table shows each person's type.
- CSV has the same columns for every record: the fields every record has, then your form's fields in form order, with a header even when nothing matches. CSV and `--fields` need your form and exit 1 when it can't load; tables fall back to keys with a warning. CSV starts any cell a spreadsheet would run as a formula with `'`, and leaves phone numbers alone.
- `--all` reads every page by cursor, so records changing mid-run are neither skipped nor repeated. With `--all`, NDJSON and CSV print each record as its page arrives, and JSON is the full list shape. Without it, NDJSON and CSV say on stderr when more pages match.
- `pets list` filters by `--status` (key or label) and `--species`, each repeatable, plus `--search`, `--since`, and `--public-only`, which keeps to the pets your adoption pages list. `people list` lists every type unless you give `--type`, and filters by `--status`; both are repeatable. `--limit` takes 1-100, and choices are case-insensitive.
- `pets get` takes a UUID or your `custom_id`, with `--include-internal` for internal-only fields and `--public-only`. `people get <id>` finds a person of any type.
- While the workspace has sample data, a reminder prints on stderr. `--quiet` hides notices.

### Writing

- Give a payload with `--data`, `--file`, a pipe, or `--set key=value` (`--set key:=json` for JSON values, repeatable, and on top of `--data` or `--file`; `--file -` for piped JSON). `--set` alone never reads stdin. `--set` values take their type from your form, and lists split on commas, like `breed=Poodle,Labrador Retriever`. With none of these in a terminal, the CLI prompts.
- `pets update` changes only the fields whose value differs from the pet's, so a record you read can be sent back with one field changed, and `null` clears an optional field. The payload's `updated_at`, or `--expected-updated-at`, refuses the update if the pet changed since you read it. An update that changes nothing exits 0.
- `--dry-run` checks a create against your form, naming every missing required field, unknown key, and value that isn't one of a field's options, including a surrender's new pets, and prints the keys the API stores for any labels you gave. On an update it shows the fields that would change, without saving. Both apply the API's rules for `status_change_notes`, `hold_until`, and an `age_category` that follows `birthday`. A dry run can't tell whether a `custom_id` is already taken; the save checks that. `--export curl` or `--export typescript` prints the request as code instead of sending it, without an API key; the TypeScript is formatted like the SDK's README and typechecks against its types.
- The pet wizard asks the name while your form loads, then every required field, then offers the rest from one search, including **Make visible to adopters** and, once the status is Hold or Stray, **Hold until**. The people wizard asks the type's form, and for applications shows the contract before asking for pet IDs. Both end with a review: save, edit, export, or, with `--dry-run` or `--export`, **Done**. New pets start hidden from adopters. Update prompts start from the pet's current values and guard the save with its `updated_at`; Backspace, then Enter, clears a value.
- Every write prints the saved record, labeled from your form, with the pet's profile link.
- Every write sends an idempotency key. If a save can't be confirmed, prompted writes offer to retry with the same key, and every write prints the key to rerun with.

### Errors

- API errors show the status, code, message, field details, the API's hint and docs link when it sends them, and the request ID.
- When stderr isn't a terminal, errors are one JSON line on stderr with `code`, `message`, `status`, `requestId`, `retryable`, details, a `hint`, and the idempotency key for an unconfirmed save. A bare `pawplacer` is a usage error there too.
- A daily update check prints a notice on stderr. It skips CI, a non-terminal stderr, `--quiet`, and `PAWPLACER_NO_UPDATE_CHECK=1`, and can never fail a command.

## [1.2.0] - 2026-08-11

- Submit adopter and foster applications interactively with pet IDs and accepted terms.
- The read-only guide supports people search, pet status filtering, and form field lists.
- Custom-field prompts follow the field order, sections, and placeholders configured in PawPlacer.
- The CLI reports available updates for itself and its installed SDK.

## [1.1.0] - 2026-06-11

- Added `pets update <id-or-custom-id>` for partial pet updates using a PawPlacer UUID or custom ID.

## [1.0.1] - 2026-06-02

- Released the `pawplacer` command with JSON output for pets, people, adoption fees, and contracts.
- Added the read-only `pawplacer guide` and interactive prompts for creating pets and people.
