# Firexport functions

The server side of the console change reports of [Firexport](https://github.com/firexport/firexport), a browser extension for the Firebase console.

Google changes the Firebase console without notice. When the extension can no longer read something it relies on, it sends one short report here. The function counts the reports and tells the maintainer by phone, so that a fix can start before most users notice.

This repository is public so that you can see what happens to a report. When and why the extension sends one is described in [console-change-alerts.md](https://github.com/firexport/firexport/blob/main/docs/console-change-alerts.md).

## What a report contains

| Field | Example | |
|---|---|---|
| `point` | `anchor_timeout:export_button` | What could not be read |
| `version` | `2.0.8` | Extension version |
| `browser` | `chrome 131` | Browser and major version |
| `lang` | `ko` | Language of the console |
| `edition` | `enterprise` | Edition of the Firestore database |
| `shape` | `rows,meta` | Names of the top-level keys of the response that could not be read, or a label with its digits replaced by `#`. Never values |
| `dev` | `true` | Sent by a development build |

Only `point` and `version` are required. **A report with any other field is rejected**, so a project ID, an email address or document data cannot be stored by accident. The checks are in [src/report.ts](src/report.ts).

## What is stored

One Firestore document per point and version, `consoleMisses/{point}@{version}`: how many reports arrived, split by language, edition and browser, the last `shape`, and the times of the first and the last report. Reports of development builds go to `consoleMisses_dev`. Reports are only counted there, not stored one by one.

Two logs on Google Cloud do get an entry per report, and keep it for 30 days by default:

- The function logs the point, the version, whether it was a development build, the count so far, and which notification it caused, if any.
- Google Cloud logs every request to a Cloud Run service, and that entry contains the sender's IP address. The function itself does not read the address.

A notification goes out for the first report of a point and version, and again for the third. Because anyone can call a public endpoint, at most 10 are sent per hour, then one more that says the limit was reached, and at most 50 new documents are created per day. The rules are in [src/decide.ts](src/decide.ts).

## Running your own

You need Node.js 22, pnpm, the [Firebase CLI](https://firebase.google.com/docs/cli) and a Firebase project on the Blaze plan with a Firestore database.

```bash
pnpm install
pnpm check                              # types, lint, tests
firebase use --add                      # choose your project
firebase functions:secrets:set NTFY_TOPIC
pnpm run deploy
```

`NTFY_TOPIC` is the name of an [ntfy](https://ntfy.sh) topic. Anyone who knows the name can read the topic, so choose a long random one.

Deny all client access to `consoleMisses`, `consoleMisses_dev` and `consoleMissMeta` in your Firestore rules. The function uses the Admin SDK, which is not subject to the rules.

`firebase.json` names the codebase `console-reports`. A deployment only touches the functions of its own codebase, so other functions in the same project are left alone.

No source file imports `@google-cloud/functions-framework`. It is in `package.json` because Google's build requires it in projects that use pnpm.

## Contributing

Issues and pull requests are welcome, in English. Please report security problems as described in the extension's [SECURITY.md](https://github.com/firexport/firexport/blob/main/SECURITY.md), not in a public issue.

## License

[GPL-3.0-or-later](LICENSE). The name Firexport and its logo are not covered by the license; see [TRADEMARKS.md](https://github.com/firexport/firexport/blob/main/TRADEMARKS.md).
