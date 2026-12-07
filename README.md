# PawPlacer CLI

Work with your PawPlacer pets, people, adoption fees, and contracts from the
terminal. Built on [`pawplacer-sdk`](https://github.com/pawplacer/sdk).

Upgrading from 1.x? See [Upgrading to 2.0](#upgrading-to-20).

## Install

Requires Node.js 22.12 or newer.

```bash
npm install -g pawplacer-cli
```

## Auth

Create an API key in PawPlacer under **Settings > SDK/API**, then:

```bash
export PAWPLACER_API_KEY="ppk_live_..."
pawplacer doctor
```

`doctor` checks the key and connection. It shows the server API contract
version, the installed CLI and SDK versions, the pets list rate limit, and
separate timings for the pets list and pet form. In a terminal the CLI asks
for a key if you have not set `PAWPLACER_API_KEY`. You can also pass `--api-key`.

Use **Read only** for standard lookups and **Write + read** for create and
update commands. A lookup with `--include-internal` also needs the **Read
internal pet fields** permission. Keep keys in your shell's secret manager or
your CI's secrets.

## Quick start

```bash
pawplacer guide
pawplacer pets form
pawplacer pets list --status available --species dog
pawplacer pets get DOG-2026-001
pawplacer pets get DOG-2026-001 --include-internal
pawplacer pets update DOG-2026-001 --data '{"description":"Updated bio"}'
pawplacer people list --type adopter --search "Jane"
pawplacer adoption-fees
pawplacer contracts --type adopter
```

## Output

In a terminal, lists print as tables and record lookups show labeled fields.
Custom fields on `pets get` and `people get` are labeled from the form; a key
with no matching form field prints as is. Pet creation starts with the name
and uses the workspace’s supported species, active statuses, and form fields.
After saving, the CLI shows a short receipt and a profile link.
When output is piped, or with `--json`, every command prints JSON, so scripts
and `jq` keep working:

```bash
pawplacer pets list --status available --json | jq '.total'
pawplacer pets list --all --compact > pets.json
```

List JSON matches the SDK: `{ "data": [...], "total", "limit", "offset", "hasMore" }`.
People lists also have `"type"`.
With `--all`, the CLI fetches every page and prints `{ "data": [...], "total" }`.

Notices, such as the sample-data reminder and update notices, go to stderr, so
they never mix into JSON on stdout. `--quiet` hides them.

### Sample data

New workspaces start with sample data. While it's there, API responses include
the sample pets and people (sample pets have `"is_sample": true`), and the CLI
prints a reminder on stderr. Keep or clear the sample data in **Settings >
Danger Zone** before you sync anything to a live website.

## Commands

### Pets

```bash
pawplacer pets list [--status <status>] [--species <species>] [--search <text>]
                    [--since <date>] [--limit <1-100>] [--offset <n>] [--all]
pawplacer pets get <pet-uuid-or-custom-id> [--include-internal]
pawplacer pets create [--data <json> | --file <path> | --prompt] [--dry-run [--format <format>]]
pawplacer pets update <pet-uuid-or-custom-id> [--data <json> | --file <path> | --prompt]
                      [--expected-updated-at <timestamp>]
pawplacer pets form [<pet-uuid-or-custom-id>]
```

Species: `dog`, `cat`, `rabbit`, `horse`, `small_furry`, `bird`, `barnyard`,
`reptile`, `scales_fins_other`, `invertebrate`. `--status` takes any status
name or label your account uses, like `available` or `"Ready for Adoption"`.
`--since` takes a date (`2026-11-01`) or a time with a UTC offset
(`2026-11-01T12:00:00Z`, `2026-11-01T12:00:00-05:00`), the same formats the
API accepts.

`pets form` shows your workspace's active statuses, the species it supports,
and the fields on its pet form, with the `custom_field_data` key for each one.
Give it a pet to see the form assigned to that pet.

### People

```bash
pawplacer people list --type <type> [--status <status>] [--search <text>]
                      [--since <date>] [--limit <1-100>] [--offset <n>] [--all]
pawplacer people get <person-uuid> --type <type>
pawplacer people create [--data <json> | --file <path> | --prompt]
pawplacer people form --type <type>
```

`people form` shows the fields for that type and, for adopters and fosters,
the application settings: whether applications are on, how many pets an
applicant can choose, and whether the terms must be accepted.

Types: `adopter`, `foster`, `surrender`, `volunteer`. Statuses: `pending`,
`active`, `training`, `inactive`, `denied`, `suspended`, `blocked`.

Applications can't be submitted through the CLI or API while the form's pet
selection is off (`people form` shows **Pet selection Off**). `people create`
then saves the person without asking about an application and says why.

### Fees, contracts, and setup

```bash
pawplacer adoption-fees
pawplacer contracts --type <adopter|foster|surrender|volunteer>
pawplacer doctor
pawplacer guide
pawplacer guide --demo
pawplacer help pets list
```

## Creating and updating

Give a payload one of three ways:

```bash
pawplacer pets create --data '{"name":"Maple","species":"dog","age_category":"adult","sex":"female","status":"available"}'
pawplacer pets create --file pet.json
cat pet.json | pawplacer pets create
```

With no payload flag, the CLI prompts in a terminal and reads JSON from stdin
when piped. `--file -` also reads stdin.

A new pet always needs `name`, `species`, `age_category`, `sex`, and `status`.
`size` is optional. Your workspace's pet form decides which other fields are
required; run `pawplacer pets form` to see them. If any are missing, the API
names them. A status with the Adopted role can't be set through the CLI or API:
record adoptions in PawPlacer.

Pets also take `alternative_names`, `hold_until`, and `tags`. `tags` are labels
from your workspace's tag list, shown as the Tags field's options in
`pawplacer pets form`; on update they replace the pet's tags. `hold_until` is
accepted only while the status is Hold or Stray, so send that status in the
same request when you change it. `people create` takes `tags` as well, except
with an application.

`pets update` sends only the fields you give it. Use `""` or `[]` to clear a
field:

```bash
pawplacer pets update DOG-2026-001 --data '{"description":"","special_needs":[]}'
```

Clearing doesn't apply to `health`, `size`, `age_years`, `age_months`, or the
fields your pet form requires. The API refuses an update that blanks a required
field.

Preview an input file without saving it or using an API key. The preview is
the exact body `pets create` would send. Missing and unknown fields are caught
here; values such as the species or status are checked by the API when you
save. Export formats are `json`, `curl`, and `typescript`.

```bash
pawplacer pets create --file pet.json --dry-run --format typescript
```

Use `pawplacer guide --demo` to practice without connecting to a workspace.
For a live record, run `pawplacer pets create`.

1. Enter the pet's name, species, age category, sex, and status. The workspace
   form loads in the background. Choose a status by its workspace label.
   Interactive create needs at least one active pet status.
2. Answer every field your pet form requires. Then search the other visible
   fields under **Add a field**, such as size, alternative names, or tags, and
   choose **Done**. Tags are picked from your workspace's tags. **Hold until**
   appears when the status is Hold or Stray.
3. Review the draft. Choose **Edit fields**, export it, or choose **Save pet**.
   With `--dry-run --format <format>`, the review offers only that export.

New pets start private in the wizard and with JSON or file input. Choose
**Show publicly** in the picker or send `"show_public": true` to enable
public visibility.

The save receipt shows the pet name, workspace, status, visibility, and a
profile link. With `--data` or `--file` the CLI doesn't load the form, so the
receipt leaves out the workspace. Use `--json` for the saved API response.

The wizard labels staff fields **Internal only**. Draft exports can include
the values you entered. Keep them within your staff workflow. To read back
internal answers with a permitted key, run
`pawplacer pets get <pet-uuid-or-custom-id> --include-internal`.

### Don't overwrite newer edits

Staff can edit a pet in PawPlacer while you're preparing an update. Pass the
pet's `updated_at` from your last read, and the update is saved only if the pet
hasn't changed since:

```bash
pawplacer pets update DOG-2026-001 --data '{"description":"New bio"}' \
  --expected-updated-at 2026-11-28T21:28:11.123456+00:00
```

Copy `updated_at` exactly as `pawplacer pets get` prints it; the match is
to the microsecond. If the pet changed, nothing is saved, the CLI prints the
pet's current `updated_at`, and it exits with code 1. Read the pet again,
reapply your change, and retry.

### Prompts

`pets update` and `people create` also accept interactive input. Pet prompts use
the workspace's statuses and field definitions. `pets update` always offers the
name, species, age category, sex, size, and status. Each answer starts with the
pet's current value: press Enter to keep it, or Backspace then Enter to clear
it. Fields the form requires can't be cleared, so a blank answer keeps them.

`people create` asks volunteers for skills, interests, preferred roles, and
languages. For adopter and foster applications, it shows the contract and asks
whether the applicant accepted the terms, then asks for the pet IDs.

### Idempotency

Every create and update sends an idempotency key, and the SDK retries the write
on timeouts, 429s, and 5xx responses. Pass your own key when a sync job may run
twice, so the second run returns the first result instead of writing again:

```bash
pawplacer pets create --file pet.json --idempotency-key "pet:DOG-2026-001"
```

Use a new key for each different change; reusing a key with a different payload
returns a conflict. Application keys must be UUIDs. `--no-idempotency-key`
sends no key and turns off write retries.

## Examples

Use `pawplacer pets form` and `pawplacer people form --type <type>`
to see your own `custom_field_data` keys. The keys below are examples.

Pet with common optional fields (`pet.json`). Your form may require more:

```json
{
  "name": "Max",
  "species": "dog",
  "age_category": "young",
  "sex": "male",
  "size": "medium",
  "status": "available",
  "health": "good",
  "breed": ["Labrador Retriever"],
  "color": ["Black"],
  "age_years": "2",
  "description": "Playful, social dog who does well in an active home.",
  "spayed": true,
  "adoption_fee": 250,
  "good_with": ["families", "kids", "dogs", "houseTrained"],
  "bad_with": ["cats"],
  "temperaments": ["playful", "social", "energetic"],
  "image_urls": ["https://example.com/max.jpg"],
  "custom_id": "DOG-2026-001",
  "intake_date": "2026-05-15",
  "show_public": true,
  "weight": "48 lb",
  "custom_field_data": { "kennel": "A12" }
}
```

Some fields don't come back the way you sent them. `age_years` and
`age_months` are saved as an estimated `age_birthday`, so the saved pet has
`age_years: null`. `custom_id` works for lookups such as
`pawplacer pets get DOG-2026-001`, but pets always return `custom_id: null`.

Foster (`foster.json`):

```json
{
  "type": "foster",
  "name": "Bob Foster",
  "email": "bob@example.com",
  "phone": "555-0200",
  "status": "active",
  "capacity": 2
}
```

Volunteer (`volunteer.json`):

```json
{
  "type": "volunteer",
  "name": "Val Volunteer",
  "email": "val@example.com",
  "status": "training",
  "skills": ["Dog walking", "Photography"],
  "preferred_roles": ["Events"],
  "languages": ["Spanish"]
}
```

Adopter application. Show the applicant the contract from
`pawplacer contracts --type adopter` first:

```bash
pawplacer people create --data '{"type":"adopter","name":"Jane Smith","email":"jane@example.com","status":"pending","application":{"pet_ids":["<pet-uuid>"],"terms_accepted":true}}'
```

Interactive applications use the workspace's pet limit and terms setting.
When editing a pet interactively, PawPlacer loads its assigned form and checks
that the record has stayed current while you edit it.

This surrender saves a new pet and links it in one transaction (`surrender.json`).
To link a pet that's already in PawPlacer, give its UUID as `pet_id` in place
of `create`, as in the second entry.

```json
{
  "type": "surrender",
  "name": "Sam Surrender",
  "email": "sam@example.com",
  "status": "pending",
  "pets": [
    {
      "create": {
        "name": "Buddy",
        "species": "dog",
        "age_category": "adult",
        "sex": "male",
        "size": "large",
        "status": "intake"
      },
      "reason": "Moving",
      "urgency": "high"
    },
    {
      "pet_id": "<pet-uuid>",
      "reason": "Moving"
    }
  ]
}
```

```bash
pawplacer people create --file surrender.json --idempotency-key "surrender:sam-2026-06-15"
```

## Global options

```
--api-key <key>   API key (default: PAWPLACER_API_KEY)
--api-url <url>   API URL (default: PAWPLACER_API_URL or https://www.pawplacer.com)
--timeout <ms>    request budget, including retries
--json            print JSON (the default when output is piped)
--compact         print compact JSON
--quiet           hide notices on stderr
--debug           log each request to stderr and show stack traces
```

## Exit codes

| Code | Meaning |
| ---- | ------- |
| 0 | Success |
| 1 | The API returned an error, the CLI couldn't reach it, or the payload is invalid (for example, a pet missing required fields) |
| 2 | Usage error: a bad flag or value, a missing key, or a missing or unreadable payload |
| 130 | You cancelled a prompt |

API errors print the status, code, message, any field details, a hint when
there is one, and the request ID to include in support requests.

## Update notices

Once a day, the CLI checks npm for a newer version while your command runs,
and prints a notice on stderr when there is one. It skips the check in CI, when
stderr isn't a terminal, with `--quiet`, or with `PAWPLACER_NO_UPDATE_CHECK=1`.

## Upgrading to 2.0

| 1.x | 2.0 |
| --- | --- |
| `pets search <query>` | `pets list --search <query>` |
| `pets status <status>` | `pets list --status <status>` |
| `--json '<payload>'` | `--data '<payload>'` (`--json` now means JSON output) |
| `--stdin` | pipe the JSON in, or `--file -` |
| `--updated-since <iso>` | `--since <date>` |
| `--no-auto-idempotency-key` | `--no-idempotency-key` |
| `--retry` | removed; keyed writes retry automatically |
| `--no-cache`, `--force-refresh` | removed; the CLI always reads fresh data |
| JSON output in a terminal | tables in a terminal; JSON when piped or with `--json` |
| exit code 1 for every failure | 2 for usage errors, 1 for API errors, 130 for a cancelled prompt |
| Node.js 20 | Node.js 22.12 |

Using a removed command or flag prints what to use instead.

## Development

```bash
npm install
npm run check   # lint, format check, typecheck, tests, build
npm link        # puts your local build on PATH as `pawplacer`
```

Tests run the CLI against a local HTTP server with the real SDK.
