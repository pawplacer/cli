# PawPlacer CLI

Work with your PawPlacer pets, people, adoption fees, and contracts from the terminal. Built on [`pawplacer-sdk`](https://github.com/pawplacer/sdk).

## Install

```bash
npm install -g pawplacer-cli
```

CLI 3.3 requires Node.js 22.12 or newer.

## Quick start

Create an API key in PawPlacer under **Settings > SDK/API**: a **Read only** key for lookups, or a **Write + read** key to create and update records. Save it, check it, and look around:

```bash
pawplacer login
pawplacer doctor
pawplacer pets list --public-only
pawplacer pets get DOG-2026-001
pawplacer guide
```

In this README, `DOG-2026-001` is the `custom_id` of Max, the dog that [`max.json`](#create) creates. `favorite_toy` stands in for one of your workspace's own fields: replace it with a key from `pawplacer pets form`.

## Public adoption pages

`--public-only` keeps to the pets your PawPlacer adoption pages list: a public status, **Visible to adopters** on, and not sample data. On `pets get`, any other pet answers `pet_not_found`. Use it for anything that feeds a public site:

```bash
pawplacer pets list --public-only --species dog --species cat
pawplacer pets list --public-only --all -o csv > adoptable.csv
pawplacer pets get DOG-2026-001 --public-only
```

New workspaces start with sample data. While it's there, responses include the sample pets and people (`"is_sample": true` on pets), and the CLI prints a reminder on stderr. `--public-only` leaves sample pets out. Keep or clear the sample data in **Settings > Danger Zone** before you sync anything to a live website.

## Records and values

Every field is one key, the same in what the CLI prints, what `--set` and `--fields` take, and what the API stores. Your workspace's own fields are plain keys beside the built-in ones. Unset values are `null`, and unset lists `[]`. Choices are stable keys such as `x_small` or `first_time_owners`; in a terminal they print as the labels your form gives them, and JSON, NDJSON, and CSV keep the keys. Writes take a key or its label for every choice field.

In a terminal, lists print as tables and records as labeled fields in your form's order, with internal-only fields marked. `-o, --output` picks `table`, `json` (the default when output is piped), `ndjson` (one record per line), or `csv`. `--fields` keeps only the keys you name, in that order, and refuses a key that isn't on the form:

```bash
pawplacer pets list --status available -o json
pawplacer pets list --all -o ndjson > pets.ndjson
pawplacer people list --type adopter --all -o csv --fields id,name,email,home_type > adopters.csv
```

Without `--fields`, CSV has the same columns for every record: the fields every record has (`id`, `custom_id`, `visible_to_adopters`, …, `updated_at`), then your form's fields in form order. Pets on another form can have fields the CSV leaves out, which NDJSON keeps. CSV joins lists with `; ` and starts a cell that a spreadsheet would run as a formula (one that begins with `=` or `@`, or with `+` or `-` and then something other than a number) with `'`, so phone numbers like `+1 555 0100` stay as they are. CSV and `--fields` need your form: if it can't load, the command prints nothing and exits 1.

List JSON matches the SDK: `{ "data": [...], "total", "limit", "offset", "hasMore", "nextCursor" }`; with `--all` it holds every record, with `hasMore: false`. With `--all`, NDJSON and CSV print each record as its page arrives. Without `--all`, NDJSON and CSV print one page, and say on stderr when more pages match.

## Pets

### Read

```bash
pawplacer pets list --status available --status hold --search Max --since 2026-11-01
pawplacer pets get DOG-2026-001 --include-internal
```

`--status` takes a key or label and `--species` a species; repeat either for any of several. `--since` takes a date (`2026-11-01`) or a time with a UTC offset (`2026-11-01T12:00:00Z`). `--limit` (1-100), `--offset`, and `--all` (every page) page through results. `pets get` takes a UUID or your `custom_id`; `--include-internal` adds internal-only fields for a key with **Read internal pet fields**.

### Create

Give a payload as JSON, as `--set` assignments, or both:

```bash
pawplacer pets create --file max.json
pawplacer pets create --set name=Max --set species=dog --set sex=male --set age_category=young --set status=available
cat max.json | pawplacer pets create
```

Max (`max.json`):

```json
{
  "name": "Max",
  "species": "dog",
  "sex": "male",
  "age_category": "young",
  "birthday": "2025-03-14",
  "breed": ["Labrador Retriever"],
  "size": "large",
  "spayed": true,
  "status": "available",
  "custom_id": "DOG-2026-001"
}
```

`--set key=value` sends text, and `--set key:=json` sends JSON such as `true`, `3`, `null`, or a list. Fields take their type from your form, so `age_years=3` sends a number, `spayed=true` a boolean, and `breed=Poodle,Labrador Retriever` a list. `--set` goes on top of `--data` or `--file`. With `--set` alone the CLI never reads stdin, so a script that leaves stdin open can't hang it; to add `--set` to piped JSON, pass `--file -`, as in `cat max.json | pawplacer pets create --file - --set status=hold`. A new pet needs `name`, `species`, `sex`, `age_category`, and `status`, plus whatever your pet form marks required, and follows your workspace’s visibility rules. Pets in a public status are listed automatically unless the workspace controls visibility per pet. In that case, new pets start hidden.

### Listing answers

When the pet form has **Compatibility & house training** enabled, you can edit one answer without replacing the pet's `good_with` or `bad_with` lists. Use `good_with_children`, `good_with_cats`, `good_with_dogs`, `housetrained`, `shots_current` and, for cats, `declawed`. The last two report saved answers and exclude suggestions from medical records.

Answers are `true`, `false` or `null`. Both unknown and unanswered read as `null`. Omit a key to keep its answer or send `null` to clear a yes or no. Writes also accept the strings `"true"`, `"false"`, `"null"`, `"yes"`, `"no"` and `"unknown"`.

Starting with 3.2, a custom question that already uses a standard key gets a suffix such as `good_with_dogs_2`. Check the form for its exact key. Earlier API versions keep the original custom keys.

The `good_with` and `bad_with` lists are deprecated for standard answers. They still work for shelter-specific choices. Writing either list replaces the entire list. Check `pets form` for available keys.

```bash
pawplacer pets form DOG-42
pawplacer pets update DOG-42 --set good_with_dogs=true --set housetrained=false
pawplacer pets update DOG-42 --set shots_current:=null --dry-run
```

### Record a placement

Run `pawplacer pets update DOG-42` and choose **Status**. Search for someone by name or email, paste their ID or enter a new contact. In a script, pass the same details with `--set`.

```bash
pawplacer pets update DOG-42 --set status=adopted --set adopter.name="Kai Lee" --set adopter.email=kai@example.org --set outcome_date=2026-11-01
pawplacer pets update CAT-12 --set status=fostered --set foster.id=74210a65-ae78-4ab2-b48a-3a4ec68a812f --set foster_start_date=2026-11-01
pawplacer pets update DOG-73 --set status=returned_to_owner --set reclaim_owner.name="Sam Lee" --set reclaim_owner.phone=415-555-0138 --set outcome_date=2026-11-02
```

**Adoption.** A name and valid email are required. Find a pending or active adopter with `pawplacer people list --type adopter --search Kai` and pass `--set adopter.id=UUID` to use their saved details. Sending a name creates a new person, even if the email matches. PawPlacer ends active foster care, takes the pet off public listings and records no payment. Handle checkout, date corrections and adoption returns in PawPlacer.

**Foster care.** You can change the status first and choose **Assign a foster** later. A saved foster must be active or in training and have room. To add an active foster, pass `--set foster.name="Sam Lee"`. Run `pawplacer people form foster` to see which other fields you can send.

**Return to owner.** The contact is optional. To link a saved volunteer, pass `--set reclaim_owner.type=volunteer --set reclaim_owner.id=UUID`. You can also link a surrender, foster, adopter, donor or owner. To add a new volunteer, surrender, foster or adopter, send their type and form fields.

Dates default to today in your workspace. Pick a day during the current stay, no later than today. An adoption or return can't come before the current foster assignment. Use `--dry-run` to check the fields. PawPlacer checks saved contacts and capacity when you save.

The same fields work on `pets create` and inside a surrender's `pets[].create`. Give each event its own key. To retry, run the same command with that key. Leave the contact out of later edits. Older forms can still store ordinary answers under the same keys.

### Update

`pets update` changes only the fields whose value differs from the pet's, so you can send back a record you read with one field changed. `null` clears an optional field. When the payload has the `updated_at` you read, the update saves only if nobody changed the pet since; `--expected-updated-at` does the same for a payload without it:

```bash
pawplacer pets get DOG-2026-001 -o json | jq '.description = "Loves long walks"' | pawplacer pets update DOG-2026-001
pawplacer pets update DOG-2026-001 --set spayed=true --set favorite_toy=Rope --set weight:=null
pawplacer pets update DOG-2026-001 --set description="New bio" --expected-updated-at "$(pawplacer pets get DOG-2026-001 -o json | jq -r .updated_at)"
```

If the pet changed, nothing is saved and the CLI prints its current `updated_at`. `status_change_notes` is saved only with a status change in the same update, and `hold_until` only while the status is Hold or Stray. When an update has `birthday`, it ignores `age_years` and `age_months`. `age_category` follows `birthday`: while a pet has one, change the birthday instead, or clear it in the same update.

### Check, export, and prompts

`--dry-run` checks a write against your form and the API's rules above without saving. On a create it names every missing required field, unknown key, and value that isn't one of a field's options, and `-o json` prints the payload with each label replaced by the key the API stores. On an update it shows only the fields that would change, compared the way the API does (`"2"` equals `2`, a label equals its key); `-o json` prints `{ id, name, payload, changes }`. A dry run doesn't look at your other records, so it can't tell whether a `custom_id` is already taken; only the save checks that:

```bash
pawplacer pets create --file max.json --dry-run
pawplacer pets update DOG-2026-001 --set status=hold --set weight:=null --dry-run
```

`--export curl` or `--export typescript` prints the request as code instead of sending it, with no API key needed. The cURL reads the key from `$PAWPLACER_API_KEY`:

```bash
pawplacer pets update DOG-2026-001 --set description="Loves long walks" --export typescript
```

```ts
import { PawPlacerClient } from "pawplacer-sdk";

const pawplacer = new PawPlacerClient();

const pet = await pawplacer.pets.update("DOG-2026-001", {
  description: "Loves long walks",
});

console.log(`Updated ${pet.name} (${pet.id})`);
```

In a terminal with no payload, `pets create`, `pets update`, and `people create` prompt. The create wizard asks the name while your form loads, then every required field, then offers the rest from one search, including **Make visible to adopters** and, once the status is Hold or Stray, **Hold until**. Review the draft, edit it, export it, or save it; with `--dry-run` or `--export`, **Done** ends without saving. Update prompts start from the pet's current values and guard the save with its `updated_at`. To clear a value, press Backspace, then Enter; Enter alone keeps it. `pawplacer guide --demo` lets you practice creating a pet without an account.

### Idempotency

The CLI generates a key for each write and reuses it on automatic retries. Separate commands get different keys. Pass your own `--idempotency-key` only for one submission that may be sent again, or to rerun a save that couldn't be confirmed: the CLI prints the key, and rerunning the same command with `--idempotency-key <key>` returns the saved result instead of saving again. Prompted writes offer to retry at once. A key lasts 24 hours, and reusing it with a different payload fails with `idempotency_conflict`.

## People and applications

```bash
pawplacer people list --type foster --type volunteer --status active
pawplacer people list --search Jane --status pending --status training
pawplacer people create --file foster.json --dry-run
pawplacer people create --file surrender.json
```

`people list` lists every type unless you give `--type`, and filters by `--status`; repeat either. `people get <id>` finds a person of any type. A new person needs `type` (or `--type`), `name`, and every field the type's form marks required. Every default form requires `email`. A new person's status defaults to `pending`.

A foster (`foster.json`):

```json
{
  "type": "foster",
  "name": "Bob Rivera",
  "email": "bob@example.com",
  "phone": "555-0200",
  "status": "active",
  "capacity": 2
}
```

A surrender that creates Biscuit in the same transaction (`surrender.json`):

```json
{
  "type": "surrender",
  "name": "Sam Rivera",
  "email": "sam@example.com",
  "pets": [
    {
      "create": {
        "name": "Biscuit",
        "species": "cat",
        "sex": "male",
        "age_category": "senior",
        "status": "intake"
      },
      "reason": "Moving abroad",
      "urgency": "high"
    }
  ]
}
```

To link a pet already in PawPlacer instead, give its `id` from `pawplacer pets list` as `{ "pet_id": "…", "reason": "…" }` in place of a `create` entry.

In a terminal, `people create` asks whether to submit an adopter or foster application. When the form requires terms, the CLI shows the contract and asks whether the applicant accepted it. Enter pet IDs up to the form's limit or leave them blank for a general application. If pet selection is off, the CLI skips that question and submits a general application.

For a prescreen, run `pawplacer people create --data '{"type":"adopter","name":"Jane Smith","email":"jane@example.com","prescreen":true}'`. This also works for fosters and volunteers. A second prescreen for the same email and role is refused. Staff can choose **Send full application** from the Inbox or pending profile to collect the remaining answers on the same record.

For a general application, include `"application": { "pet_ids": [] }` in the JSON payload. Include `"terms_accepted": true` inside `application` only after the applicant accepts any required terms. Omitting `application` creates only the person.

## Forms

```bash
pawplacer pets form
pawplacer pets form DOG-2026-001
pawplacer people form adopter
pawplacer adoption-fees
pawplacer contract adopter
```

A form lists every field with its key, label, type, whether it's required, its section, whether it's internal-only, and its options. `pets form <id>` shows the form a pet uses, and `people form` adds the application settings: whether applications are on, whether applicants can choose pets, how many, and whether the terms must be accepted. `-o csv` and `-o ndjson` print one row per field, and `--fields` picks a field's keys, such as `--fields key,label,required`.

An adoption fee rule's `attribute_type` is `age`, `health`, `sex`, or `size`. For `age`, `adjustment` is the fee; otherwise it's a discount of 0-100 percent. Each rule's `attribute_value` is a pet value, so a `health` rule names `poor`, `good`, or `great`.

## Errors

API errors print the status, code, message, field details, the API's hint and docs link when it sends them, and the request ID to include in support requests. When stderr isn't a terminal (CI, an agent, or another program), an error is one JSON line on stderr, wrapped in `{"error": …}`:

```jsonl
{"error":{"code":"pet_not_found","message":"Pet not found","status":404,"requestId":"8f14e45f-ceea-4c6a-9a0e-0b1c2d3e4f50","retryable":false,"hint":"Check the pet's UUID or custom_id, or find it with `pawplacer pets list --search <name>`."}}
```

`code` is the API's error code (such as `pet_not_found`, `validation_failed`, or `rate_limited`), one of the SDK's (`invalid_input`, `network_error`, `timeout`, `invalid_response`), or one of the CLI's: `usage_error`, `cancelled`, or `error` for anything else. An unconfirmed write adds `idempotencyKey`. Notices, prompts, and the wizard write to stderr, so stdout stays clean.

| Exit code | Meaning                                                                                                      |
| --------- | ------------------------------------------------------------------------------------------------------------ |
| 0         | Success, including an update or dry run that changes nothing                                                 |
| 1         | The API returned an error, the CLI couldn't reach it, or the form that CSV or `--fields` needs couldn't load |
| 2         | A usage error: a bad flag or value, no API key, an unreadable payload, or a payload that fails a check       |
| 130       | You cancelled a prompt                                                                                       |

## Configuration

`pawplacer login` takes the key from `--api-key`, from stdin when piped, or from a prompt, checks it, and saves it with its API URL in `~/.config/pawplacer/credentials.json` (or under `$XDG_CONFIG_HOME`), readable only by you; `pawplacer logout` deletes it. `PAWPLACER_API_KEY` wins over the saved key and `--api-key` over both, and the saved key is never sent to a different API URL. The API URL must use `https://`, apart from `localhost`, `127.0.0.1`, and `[::1]`. The CLI prompts only when stdin and stderr are both terminals and `CI` isn't set; in a terminal with no key, it asks for one. `pawplacer doctor` shows the API URL it checks, where the key came from, the server's API version, the CLI and SDK versions, the rate limit, and the sample-data state.

Options for every command, before or after it:

```
-V, --version          Show the version
--api-key <key>        API key (default: PAWPLACER_API_KEY, then the key saved
                       by login)
--api-url <url>        API URL (default: PAWPLACER_API_URL, then the URL saved
                       by login, then https://www.pawplacer.com)
--timeout <ms>         Time each API call may take in milliseconds, retries
                       included
-o, --output <format>  Table in a terminal, json when piped; ndjson and csv
                       print one record per line (choices: "table", "json",
                       "ndjson", "csv")
--fields <keys>        Only these fields, by key, comma-separated, like
                       id,name,status
--quiet                Hide notices such as the sample-data reminder
--debug                Log each request and show stack traces
-h, --help             Show help
```

Once a day the CLI checks npm for a newer version and prints a notice on stderr. It skips the check in CI, when stderr isn't a terminal, with `--quiet`, or with `PAWPLACER_NO_UPDATE_CHECK=1`.

## Rate limits

Limits are per API key, per endpoint, per hour: 2,000 list reads, 5,000 single reads, 1,000 form reads, 50 adoption fee and contract reads, and 250 writes. An update that changes nothing counts as a single read. The CLI loads a form only when it needs one: for tables, CSV, `--fields`, dry runs, and `--set` on a workspace field. JSON and NDJSON reads don't.

## Command reference

```
pawplacer pets list [--status <status>...] [--species <species>...] [--public-only]
                    [--search <query>] [--since <date>] [--limit <n>] [--offset <n>] [--all]
pawplacer pets get <id-or-custom-id> [--include-internal] [--public-only]
pawplacer pets create [--data <json> | --file <path>] [--set <key=value>...]
                      [--idempotency-key <key>] [--dry-run] [--export <format>]
pawplacer pets update <id-or-custom-id> [--data <json> | --file <path>] [--set <key=value>...]
                      [--expected-updated-at <timestamp>] [--idempotency-key <key>]
                      [--dry-run] [--export <format>]
pawplacer pets form [id-or-custom-id]
pawplacer people list [--type <type>...] [--status <status>...] [--search <query>]
                      [--since <date>] [--limit <n>] [--offset <n>] [--all]
pawplacer people get <id>
pawplacer people create [--type <type>] [--data <json> | --file <path>] [--set <key=value>...]
                        [--idempotency-key <key>] [--dry-run] [--export <format>]
pawplacer people form <type>
pawplacer adoption-fees
pawplacer contract <type>
pawplacer login | logout | doctor
pawplacer guide [--demo]
pawplacer help [command...]
```

Species: `dog`, `cat`, `rabbit`, `horse`, `small_furry`, `bird`, `barnyard`, `reptile`, `scales_fins_other`, `invertebrate`. Person types: `adopter`, `foster`, `surrender`, `volunteer`. Person statuses: `pending`, `active`, `training`, `inactive`, `denied`, `suspended`, `blocked` (adopters can't be `training` or `suspended`). `--export` takes `curl` or `typescript`. Choices are case-insensitive.

## Upgrade from 1.x

The [3.0.0 changelog](./CHANGELOG.md#300---2026-12-07) maps every 1.x command, flag, and field to its 3.0 replacement, and a removed command or flag prints what to use instead.

## Development

```bash
npm ci
npm run check
```

`npm run check` lints, checks formatting, typechecks, runs the tests, and builds. The tests run the CLI against a local HTTP server with the real SDK, run every command in this README and in `--help`, and typecheck the `--export typescript` output against the SDK's types. `npm run format` applies the formatter.

## Support

Report CLI bugs and feature requests in [GitHub issues](https://github.com/pawplacer/cli/issues). For account, billing, or API key questions, email [contact@pawplacer.com](mailto:contact@pawplacer.com). Report security issues privately as [SECURITY.md](./SECURITY.md) describes.

## License

[MIT](./LICENSE)
