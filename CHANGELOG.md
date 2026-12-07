# PawPlacer CLI changelog

## [2.3.0]

- `pets form` shows your workspace's active statuses, supported species, and pet form fields. `pets form <pet-uuid-or-custom-id>` shows the form assigned to that pet. `people form --type <type>` shows a person form and its application settings.
- `pets get` takes a pet's `custom_id` as well as its UUID.
- The save receipt shows the pet's status instead of a Pets section, and `Public` instead of `Public visibility enabled`.
- `doctor` checks the pet form with the same client and timeout as the pets list.
- `pets create --dry-run` previews the exact body a create would send and rejects the same input, such as unknown fields. An invalid payload now exits with 1, like `pets create`, instead of 2, and the error names every missing required field.
- Sizes read `Extra small` and `Extra large` instead of `X Small` and `X Large`.
- Built on `pawplacer-sdk` 2.3.0. Applications with more than five pets are now refused by the API rather than by the SDK.

### Removed

- `pets fields`, `pets custom-fields`, `people fields`, and `people custom-fields`. Use `pets form` and `people form`; their JSON is an object with the fields under `fields` instead of a bare array. The old commands print what to use instead.

## [2.2.0]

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
