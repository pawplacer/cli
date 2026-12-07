# PawPlacer CLI changelog

## [2.3.1] - 2026-12-07

- `pets create` no longer asks for a size up front; it's under **Add a field**. After the name, species, age category, sex, and status, the wizard asks every field your pet form requires, then offers the rest.
- `pets update --prompt` and **Edit fields** always offer the name, species, age category, sex, size, and status. Each answer starts with the current value: Enter keeps it, Backspace then Enter clears it. Required fields can't be cleared, and the adoption fee can now be cleared like other fields.
- Choosing **Show publicly** makes the pet public without another question. In an edit, choosing **Make private** turns it off.
- The review screen is titled `Workspace: <name>` and shows species, age, sex, and size the way the pickers do.
- Exports from the wizard use the status name, such as `"status": "available"`, instead of its ID.
- `pets create --dry-run --format <format>` in a terminal offers only that export at review.
- `pets get` and `people get` label custom fields from the form in a terminal. JSON output is unchanged.
- Pets take alternative names, a hold-until date, and tags, in the wizard, in `pets update --prompt`, and in JSON. Tags are picked from your workspace's tags, and **Hold until** is offered once the status is Hold or Stray. `pets get` shows alternative names and the hold date.
- `people create` offers your workspace's tags, except with an application. It no longer offers other form fields the people API can't save, such as a volunteer start date. When the form isn't taking applications or doesn't let applicants choose pets, it says why it skipped the application question.
- For adopter and foster applications, `people create` shows the contract before it asks for pet IDs.
- Custom fields prompt by type: agreements ask for a yes and a required one must be accepted, and capacity and rating fields take a number. Number fields accept decimals, as does the adoption fee.
- `pawplacer help pets list` shows help for `pets list`. Help marks `--type` as required.
- Built on `pawplacer-sdk` 2.3.1. `size` is optional on create, and the API checks the fields your pet form requires.

### Fixed

- API errors print each detail as text instead of JSON and skip details the message already includes.
- `--since` accepts only what the API accepts: a date like `2026-11-01` or a time with a UTC offset. Other values, such as `Nov 1 2026`, are a usage error.
- These are usage errors (exit code 2) instead of API or raw errors: a blank `--expected-updated-at`, `--idempotency-key` with `--no-idempotency-key`, an unreadable `--file`, an `--api-url` or `PAWPLACER_API_URL` that isn't a URL, a blank pet or person ID, and `--species ""`.
- A timeout suggests raising `--timeout`.

## [2.3.0] - 2026-12-07

- `pets form` shows your workspace's active statuses, supported species, and pet form fields. `pets form <pet-uuid-or-custom-id>` shows the form assigned to that pet. `people form --type <type>` shows a person form and its application settings.
- `pets get` takes a pet's `custom_id` as well as its UUID.
- The save receipt shows the pet's status instead of a Pets section, and `Public` instead of `Public visibility enabled`.
- `doctor` checks the pet form with the same client and timeout as the pets list.
- `pets create --dry-run` previews the exact body a create would send and rejects the same input, such as unknown fields. An invalid payload now exits with 1, like `pets create`, instead of 2, and the error names every missing required field.
- Sizes read `Extra small` and `Extra large` instead of `X Small` and `X Large`.
- Built on `pawplacer-sdk` 2.3.0. Applications with more than five pets are now refused by the API rather than by the SDK.

### Removed

- `pets fields`, `pets custom-fields`, `people fields`, and `people custom-fields`. Use `pets form` and `people form`; their JSON is an object with the fields under `fields` instead of a bare array. The old commands print what to use instead.

## [2.2.0] - 2026-12-07

- Enter the pet’s name while PawPlacer loads your workspace’s form. Choose from its species and active statuses, then search optional fields in one picker.
- Review and edit a pet before saving, or export the draft as JSON, cURL, or TypeScript. After saving, see a short receipt with the pet’s profile link.
- New pets start private. Choose **Show publicly** in the field picker to make them public.
- `pets update --prompt` uses the form assigned to the pet and protects edits made since the form opened.
- `pets get --include-internal` shows internal answers with a key that has **Read internal pet fields**.
- Pet lookups show imported weights in the same format as weights entered in PawPlacer, such as `45lbs`.
- `pawplacer guide --demo` runs through pet intake without an API key. `pawplacer doctor` shows separate timings for the pet list and the pet form.
- Pet and application form prompts use API 2.1.0.

### Deprecated

- `pets custom-fields` and `people custom-fields`. Use `pets fields` and `people fields`.

## [2.1.0] - 2026-11-30

- Added `pets update --expected-updated-at <timestamp>` to protect newer edits. If the pet changed, the CLI prints its current `updated_at` without saving.

## [2.0.0] - 2026-11-25

### Upgrade from 1.x

- Requires Node.js 22.12 or later.
- `--json` selects JSON output. Pass an inline payload with `--data`.
- Removed `--stdin`. Pipe JSON into the command or use `--file -`. Without a payload flag, create and update commands prompt in a terminal and read JSON when piped.
- Removed `pets search` and `pets status`. Use `pets list --search` and `pets list --status`.
- Renamed `--updated-since` to `--since` and `--no-auto-idempotency-key` to `--no-idempotency-key`.
- Removed `--retry`. Writes with an idempotency key retry automatically.
- Removed `--no-cache` and `--force-refresh`. The CLI reads fresh data.
- Exit codes are `2` for invalid usage, `1` for API and connection errors, and `130` for a cancelled prompt.

### Added

- Lists print as tables in a terminal and single records print as labeled fields. Piped output is JSON.
- Use `pets list --all` or `people list --all` to fetch every page.
- Run `pawplacer doctor` to check your connection, API version, rate limit, and sample-data status.
- Set the API host with `PAWPLACER_API_URL`. Use `--quiet` to suppress notices and `--debug` for request logs and stack traces on stderr.
- Pet prompts support all species, workspace status labels, and housetraining. Volunteer prompts include skills, interests, preferred roles, and languages.
- Clear supported text and list fields by leaving the answer blank in `pets update --prompt`.

### Changed

- API errors show the HTTP status, API error code, message, details, hint, and request ID when available.
- `--limit` accepts 1–100. The CLI validates dates, species, person types, and person statuses before sending a request.
- The background update check reports only CLI updates and skips CI, non-terminal stderr, and quiet mode.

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
