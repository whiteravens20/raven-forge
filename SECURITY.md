# Security Policy — Raven Forge

Raven Forge is a Minecraft launcher. That means it does three things that deserve
care: it **downloads and executes third-party code** (mods, loaders, a JRE), it
**holds Minecraft account tokens**, and it **auto-updates itself**. A bug in any
of those is a bug on someone else's machine.

---

## Reporting a Vulnerability

**Do not open a public issue for a security vulnerability.**

Use GitHub's [private vulnerability reporting](https://github.com/whiteravens20/raven-forge/security/advisories/new)
for this repository. It goes straight to the maintainer and stays private until a
fix ships.

Please include:

- The version (`package.json` `version`, or the version line under Settings → Updates in the app) and your OS.
- What an attacker gains, and what they need in order to try it.
- Reproduction steps, or a proof of concept.
- Any relevant log fragments — **with tokens and usernames redacted** (see below).

What to expect:

| Stage                        | Target                    |
| ---------------------------- | ------------------------- |
| Acknowledgement              | 72 hours                  |
| Initial assessment           | 7 days                    |
| Fix or documented mitigation | 30 days for high/critical |

This is a solo, unpaid project. There is no bug bounty. Credit in the release
notes is offered for every valid report unless you prefer otherwise.

### Redact your logs before sharing them

`logs/main.log` holds your username, your UUID and local file paths, and it
keeps the game's own output, into which a mod can print anything. The launcher
takes the **Minecraft session token** (passed to the game as `--accessToken`)
out of every line before it is logged, and a crash report is written with the
username, UUID and home directory removed as well — but read either through
before attaching it to an issue or a report. If you have posted a token
publicly, sign out and back in — that invalidates the session.

---

## Supported Versions

The project is in early development and there is no LTS line. Only the latest
release receives security fixes; there are no backports to earlier tags. The
launcher updates itself, so "update first" is usually a restart rather than a
download.

| Version        | Supported         |
| -------------- | ----------------- |
| Latest release | ✅                |
| Anything older | ❌ — update first |

---

## Security Model

### Content integrity

- **Every downloaded file is held to the hash published for it** before it is
  installed: the manifest's, or the one Modrinth, Mojang or the loader gives.
  `sha512` wins over `sha256` when a manifest carries both
  (`src/core/mods/integrity.ts`). A mismatch deletes the file and fails the sync
  — it is never installed "anyway". A mod a manifest gives by address must carry
  a hash of its own. A file nobody published a hash for — a shader, resource
  pack or config file a manifest gives by address without one, a loader library
  its loader lists without a checksum, as Quilt lists all of them — is fetched
  over https and installed unverified.
- **Manifests can be signed** with Ed25519 (`tweetnacl`) and are verified before
  their contents are acted on (`src/core/updater/manifest-verify.ts`). The
  signature covers a canonical JSON form of the whole manifest with keys sorted
  **recursively** — see [`docs/MANIFEST-SCHEMA.md`](docs/MANIFEST-SCHEMA.md).
  White Ravens' own packs are signed with Ed25519 and the post-quantum ML-DSA-65
  together, and both signatures have to hold.
- **Which key counts depends on where the manifest came from.** One from the
  White Ravens packs site is held to the key compiled into the launcher, and to
  no other: it must verify, on every install, whatever is in Settings. Any other
  manifest is checked against the keys the player has added under Settings →
  Trusted keys, which apply to every profile.
- **A manifest from the network cannot name a file on the player's computer.**
  An entry that gives a path instead of an address (`source: "local"`) is read
  only from a manifest the same computer serves, which is where a pack is
  built; from any other address it refuses the whole manifest, before anything
  is copied or fetched (`assertLocalFilesAllowed` in `src/core/mods/mod-sync.ts`).
- Signature verification is only as strong as the key distribution. With no key
  added, a manifest from anywhere else gets no signature guarantee at all, only
  hashes.
- The places where a wrong answer is silent rather than loud carry tests in
  `test/` — hash selection and comparison, canonicalization, launch-argument
  assembly, offline UUID derivation, and every refusal that has to hold: a path
  that leaves its directory, a downloaded file whose hash is not the published
  one, a Java runtime the download server quoted no checksum for, a profile
  export carrying `javaArgs`, an IPC call from a frame that is not the
  launcher's own page. The canonicalization suite exists because of a real bug
  of exactly that shape: nested objects serialized as `{}`, so a manifest whose
  every mod had been swapped for a different jar still verified.
- **The managed JRE is verified before it is unpacked.** It is executed on every
  launch from that point on, so `test/java-manager.test.ts` runs the install path
  against a real archive over a real socket and asserts the three refusals that
  matter: a hash that does not match, a download the API quoted no checksum for
  at all, and a runtime that unpacked but does not start.

### Credentials

- Microsoft refresh tokens and Minecraft access tokens are stored in the **OS
  keychain** via `keytar` (service `com.ravenforge.launcher`) — libsecret on
  Linux, Credential Manager on Windows, Keychain on macOS.
- `auth.json` holds only account identifiers, the active account id, and each
  session's expiry. No secret material. A login made by a pre-keychain build is
  migrated into the keychain the first time a build with one reads the file, and
  anything the keychain refuses stays where it is — a failed migration is not a
  lost login. Both halves are covered in `test/token-store.test.ts`.
- Where no keyring is available (a headless Linux box, for instance), the
  launcher degrades to a `0600` `auth.json` rather than refusing to log in. That
  is a deliberate, documented trade-off, not an oversight — and it is surfaced in
  the app rather than only logged, because the person whose refresh token is in a
  plaintext file is the one who gets to decide whether that is acceptable. A
  single secret the keychain refuses is kept the same way: on Windows that is
  one longer than the 2,560 bytes the Credential Manager takes, a limit the
  packaging job measures on Windows itself.
- **No credential ever leaves the machine** except to Microsoft's and Mojang's own
  endpoints as part of the OAuth chain.

### Process boundary

- `sandbox: true`, `contextIsolation: true`, `nodeIntegration: false`,
  `webSecurity: true`, `allowRunningInsecureContent: false` (`src/main/window.ts`).
  Verified with a window on screen: `require`, `process` and `module` are all
  `undefined` in the renderer, and the whole preload API surface still works.
- The renderer reaches the main process only through the typed IPC surface in
  `src/preload/index.ts`. There is no `remote`-style ambient Node access.
- A Content-Security-Policy in `src/renderer/index.html` restricts scripts to
  `'self'`.
- External links open in the **system browser**, never in an Electron window, and
  only for `http://`/`https://` URLs — both at the window-open handler and at the
  `system:open-url` IPC boundary.
- The packaged program is the launcher and nothing else. Electron's binary can
  be told to be a plain Node.js that runs any script it is handed
  (`ELECTRON_RUN_AS_NODE`), and to open a debugger on the main process
  (`--inspect`); both are switched off in the binary itself, as fuses
  (`electronFuses` in `electron-builder.config.js`), and read back off it by the
  packaging job and by every release. The embedded browser has a debugger of its
  own, `--remote-debugging-port` or `--remote-debugging-pipe`, and no fuse for
  it: the packaged launcher takes both off its command line as the first thing
  it does, before the browser has read them (`refuseRemoteDebugging` in
  `src/main/security.ts`), and the packaging job starts the installed program
  with the switch, on Linux and on Windows, to see that nothing answers. Two
  more fuses hold the program to its own code: it runs `resources/app.asar` or
  nothing, and on Windows checks that archive against the digest written into
  the program when it was packed — the packaging job changes one character of a
  copy's archive and holds that Electron stops it. Electron makes no such check
  on Linux; there, nothing the `.deb` installs can be changed by any account but
  root, which the packaging job and every release check. A Windows build that is
  not signed (see Supply chain) can have its digest changed along with its
  archive. All of this limits what the launcher can be started as; it is not a
  defence against a program that already runs as the player.

### Supply chain

- Dependencies are kept lean and the lockfile is committed.
- Dependabot opens weekly PRs against `dev`; CodeQL and `npm audit` run on every
  push and weekly on a schedule.
- The audit gate is two-tier: production dependencies fail at **moderate**,
  because those are what ship inside the installer, and the whole tree fails at
  **high**. Anything waived is listed in `.github/scripts/audit-allowlist.json`
  with a reason **and an expiry date**, so no advisory is silenced quietly and
  none stays silenced by default — the gate fails once an entry expires, forcing
  a re-review rather than letting a waiver outlive its justification. A
  malformed allowlist fails the gate too; it never fails open.
- `npm audit signatures` verifies that every installed tarball carries a valid
  registry signature.
- Trivy scans the repository for committed secrets and misconfiguration on every
  push, with results uploaded to code scanning.
- Release binaries are built in CI from a tag, on a workflow that refuses to run
  unless the tag is reachable from `main` and matches `package.json`. Windows
  installers are Authenticode-signed when signing secrets are configured, and the
  workflow **fails** rather than publish a build that was supposed to be signed
  and is not. An unsigned build raises a SmartScreen warning, which is expected
  behaviour and not something to click past on a binary you did not get from the
  Releases page.
- Every release carries `SHA256SUMS.txt`, a CycloneDX SBOM of the production
  dependencies, and a signed SLSA build-provenance attestation, which from the
  release after `v0.8.0` cover the SBOM as well as the installers:

  ```bash
  sha256sum -c SHA256SUMS.txt --ignore-missing
  gh attestation verify <file> --repo whiteravens20/raven-forge
  ```

### Telemetry

There is none. Raven Forge collects no analytics, sends no usage data, and has
no reporting endpoint — there is nothing to opt out of, which is why there is no
switch for it in Settings. Outbound requests go only where a feature needs them:
Mojang and Adoptium for game files and Java, Modrinth for mods, the
manifest URL you configured, the news and announcement feeds you configured, and
GitHub Releases for launcher updates. All of them honour the proxy set in
Settings → Network.

Every one of those is itemised, with what it sends, in
[docs/PRIVACY.md](docs/PRIVACY.md) ([po polsku](docs/PRIVACY.pl.md)) — which is
also where the local data, the credential store and the known gaps are described
in full. The launcher shows the same picture for the running install under
About → Privacy.

---

## Known Gaps

Listed on purpose. An honest list beats a clean-looking one.

- **No signature requirement for third-party manifests.** Until a trusted key is
  added in Settings, a profile pointed at an unsigned manifest that is not White
  Ravens' own trusts whoever controls that URL, bounded only by the hashes that
  same manifest supplies. Adding a key turns the requirement on for every such
  manifest.
- **Mods are not sandboxed.** A Minecraft mod is arbitrary Java running with your
  user's privileges. Raven Forge verifies that you got _the file the manifest
  named_; it cannot tell you that file is safe. Only add manifest sources you
  trust. A pack from a file or a link that brings code Modrinth has not published
  shows you those files before anything is installed. That is a question and not
  a check of what they do. A manifest you accepted can bring more at a later sync
  without asking, and an address typed into a profile's form is not asked about
  at all.
- **No reproducible builds.** You cannot currently verify that a published binary
  corresponds to the tagged source.

---

## Out of Scope

Reports on the following will be closed without a fix:

| Not a vulnerability                                                  | Why                                                             |
| -------------------------------------------------------------------- | --------------------------------------------------------------- |
| A malicious mod on a manifest you chose to trust                     | Trusting the source is the user's decision; see above           |
| Reading your own tokens from your own keychain                       | Local user with your privileges is outside the threat model     |
| "The installer is unsigned" on a self-built binary                   | Signing happens in release CI with the maintainer's certificate |
| Vulnerabilities in Minecraft, Mojang/Microsoft services, or Modrinth | Report those to their respective vendors                        |
| Anything requiring physical access to an unlocked machine            | Outside the threat model                                        |
| Denial of service against your own launcher instance                 | No multi-user surface to protect                                |
| Automated scanner output with no demonstrated impact                 | Send the analysis, not the report                               |
