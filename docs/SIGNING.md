# Signing

Raven Forge has **two independent signing systems**. They are easy to confuse
and solve different problems:

|                   | Installer signing                                | Manifest signing                                         |
| ----------------- | ------------------------------------------------ | -------------------------------------------------------- |
| **Protects**      | the launcher binary a user downloads             | the mod list a launcher installs                         |
| **Scheme**        | Authenticode (Windows), X.509                    | Ed25519; White Ravens packs: Ed25519 and ML-DSA-65       |
| **Key holder**    | the launcher maintainer                          | the server/pack admin                                    |
| **Verified by**   | Windows / SmartScreen at install time            | the launcher at sync time                                |
| **Configured in** | `electron-builder.config.js`, release CI secrets | Settings → Trusted keys, for every profile               |
| **Tooling**       | electron-builder                                 | `raven-packs` (`scripts/keygen.mjs`, `scripts/sign.mjs`) |

A signed installer says nothing about the mods it later downloads, and a signed
manifest says nothing about where the launcher itself came from. Both are worth
having.

---

## 1. Installer signing (Windows Authenticode)

### Certificate

You need an **OV** or **EV** code-signing certificate from a CA (DigiCert,
Sectigo, SSL.com, …). Self-signed certificates do not help: Windows only trusts
a chain that terminates in its own root store, so a self-signed build triggers
exactly the same SmartScreen warning as an unsigned one.

|             | OV (Organisation Validation)      | EV (Extended Validation)   |
| ----------- | --------------------------------- | -------------------------- |
| Cost        | $150–300/year                     | $400+/year                 |
| Key storage | hardware token / cloud HSM        | hardware token / cloud HSM |
| SmartScreen | reputation accrues over downloads | **the same, since 2024**   |
| CI-friendly | with a cloud HSM                  | with a cloud HSM           |

**Do not buy EV for SmartScreen.** It used to bypass the warning outright on
first download, which was the entire reason to pay the premium; Microsoft
removed that in 2024 and an EV-signed file now builds reputation exactly like an
OV one. EV still means stricter identity checks, which may matter to an
enterprise buyer, and nothing else.

Since June 2023 the CA/Browser Forum requires **all** code-signing private keys
to live on FIPS 140-2 Level 2 hardware. In practice that means new OV
certificates are also issued to a token or a cloud HSM, and the "base64 a .pfx
into a CI secret" flow below only applies to a certificate you can still export.
Check what your CA actually issues before planning the pipeline.

### CI setup

`release.yml` already passes the signing environment through to
electron-builder. Add two repository secrets:

```bash
base64 -w 0 cert.pfx > cert.b64
gh secret set WIN_CSC_LINK < cert.b64
gh secret set WIN_CSC_KEY_PASSWORD          # prompts for the password
```

electron-builder reads `CSC_LINK` and `CSC_KEY_PASSWORD`; the workflow maps the
repository secrets onto those names. With neither set, the build **succeeds and
produces an unsigned installer** — it does not fail. That is deliberate (forks
and PR builds must still build), and it means an unsigned release is a silent
outcome, so check the release artefacts rather than assuming.

Delete `cert.b64` afterwards. It is the private key in a thin disguise.

### Verifying a build

```powershell
# Windows
Get-AuthenticodeSignature (Get-ChildItem 'Raven-Forge-Launcher-Setup-*.exe') | Format-List
# Status must be "Valid"; check SignerCertificate.Subject is you.
```

```bash
# Linux, against a downloaded artefact
osslsigncode verify Raven-Forge-Launcher-Setup-*.exe
```

### SmartScreen

A newly signed build still shows "Windows protected your PC" until it accrues
reputation, and Microsoft's own guidance now describes that reputation as
accumulating **per file hash** — so every release starts over to some degree,
and no certificate tier skips it. Signing is still worth doing: it names a
publisher the warning can attribute the file to, and it is what lets reputation
accrue at all. It is not a switch that turns the warning off.

### Signing this for free

There is exactly one route that costs nothing _and_ removes the warning, and it
is not a certificate:

| Route                                                      | Cost          | Open to us?                                                                                               |
| ---------------------------------------------------------- | ------------- | --------------------------------------------------------------------------------------------------------- |
| **Microsoft Store, MSIX** — the Store re-signs the package | free          | yes — free developer account, worldwide, no SmartScreen at all                                            |
| **SignPath Foundation** — free OV signing for open source  | free          | not applied for — its licence condition is met now that the project is AGPL-3.0                           |
| **Azure Artifact Signing** (ex-Trusted Signing)            | ~$10/month    | **no** — individuals are limited to the USA and Canada; EU _organisations_ qualify, EU individuals do not |
| **OV certificate** from a CA                               | $150–300/year | yes, worldwide, needs a token or cloud HSM                                                                |
| **Self-signed**                                            | free          | pointless — Windows blocks it harder than an unsigned file                                                |

SignPath wants an OSI-approved licence with no commercial dual-licensing. That
used to rule this project out; since the move to AGPL-3.0 it does not, and what
is left is an application and the rest of its conditions. Being a certificate,
it would name a publisher but not remove the warning.

The remaining "no" is ours to change rather than a fact of the world. Azure
wants a legal entity if you are in the EU, so registering White Ravens as one
would open a $10/month path that works directly from CI with no hardware.

The Store route only re-signs **MSIX**. Submitting the NSIS installer through the
Store instead does not get it signed — Microsoft re-signs packages, not
installers. It would also take that copy of the launcher out of
`electron-updater`'s hands, since Store apps update through the Store; shipping
both, a Store MSIX and the direct NSIS download, is the arrangement that keeps
the in-app updater working for everyone who does not come via the Store.

---

## 2. Linux packages

`.deb` and `.AppImage` artefacts are **not signed**. No distro repository is
involved, so there is no keyring a signature would be checked against, and an
unverifiable signature is worse than none.

What is offered instead: every release lists SHA-256 checksums, and
`electron-updater` verifies the update payload against the `latest-linux.yml`
published alongside it over HTTPS.

If Raven Forge is ever published through a real repository (a PPA, an OBS
project, Flathub), that changes and this section should be rewritten.

---

## 3. macOS

Not currently built or signed. macOS needs a paid Apple Developer ID, codesign
with hardened runtime, and notarisation through Apple's service, or Gatekeeper
refuses to run the app at all. Contributions adding this are welcome; see
`CONTRIBUTING.md`.

---

## 4. Manifest signing

Server and pack admins sign their manifest so players can confirm the mod list
came from them. Tooling lives in the
[raven-packs](https://github.com/whiteravens20/raven-packs) repository:

```bash
node scripts/keygen.mjs ravenpacks       # → keys/ravenpacks.{key,pub}
node scripts/sign.mjs dist/<slug>/manifest.json keys/ravenpacks.key
```

That is an Ed25519 key. Distribute the `.pub` value; players paste it under
**Settings → Trusted Keys**.

### The White Ravens key

White Ravens' own key is compiled into the launcher at `src/shared/branding.ts`,
so first-party packs verify with nothing pasted. It is two keys used together:
Ed25519 and the post-quantum ML-DSA-65 (FIPS 204). Such a manifest carries
`hybridSignature`, and both halves have to hold. Ed25519 alone would do for as
long as nobody can break it; NIST withdraws it for new signatures at the end
of 2027. ML-DSA-65 alone would rest on an algorithm that is still young.

```bash
node scripts/keygen.mjs ravenpacks --hybrid   # → keys/ravenpacks.hybrid.{key,pub}
node scripts/sign.mjs dist/<slug>/manifest.json keys/ravenpacks.key --hybrid keys/ravenpacks.hybrid.key
```

The launcher checks ML-DSA-65 with `node:crypto`, which in Electron is
BoringSSL; the packs are signed with OpenSSL.

White Ravens packs keep the plain `signature` as well, made with the key from
before 0.11. Launchers up to 0.10 know nothing else. From 0.11 on that key is
retired: it vouches for nothing, and Settings refuses to add it.

Keep the `.key` files secret (`chmod 600`, gitignored, never committed) and store
them in CI as `PACK_SIGNING_KEY` and, for the hybrid one,
`PACK_HYBRID_SIGNING_KEY`.

The format and the canonicalization rules are specified in
[MANIFEST-SCHEMA.md](MANIFEST-SCHEMA.md). Two properties matter operationally:

- **The canonical form must stay byte-identical on both sides.**
  `scripts/lib/canonical.mjs` in `raven-packs` and `canonicalize()` in
  [`src/core/updater/canonical.ts`](../src/core/updater/canonical.ts)
  are the same algorithm written twice. If one changes, both change, in the same
  pull request.
- **Key sorting recurses.** A shallow sort produces a signature that covers only
  top-level scalars and array lengths, and a manifest with every mod swapped for
  a backdoored jar verifies clean. This was a real bug, fixed on 2026-07-31.

### Verifying the contract after touching either side

Sign a manifest with the pack repo, verify it with the launcher's shipped
`canonicalize()`, and confirm tampered variants are rejected. The checks that
matter: identical canonical bytes, key-order independence, the `signature` field
excluded from its own message, a clean round trip, and rejection of a swapped
nested mod URL, a swapped hash, a deep value edit, an appended mod and a flipped
boolean. All five tamper cases must fail verification — the nested-URL swap in
particular is the one the old shallow implementation accepted.

### Rotating a signing key

There is no revocation mechanism. Rotating means: generate a new pair, re-sign
every manifest, publish the new public key, and tell players to replace the old
one. Players who do not update will see "Signature does not match any trusted
public key" — a failure that is loud by design.

Rotating the White Ravens key takes a launcher release, which is the cost of not
shipping a key players have to fetch from the same place as the manifest. The
order matters: first publish the packs with the new signature next to the old
one, then release the launcher that asks for it. The other way round the new
launcher refuses every White Ravens pack. Name the old key in `isRetiredKey`
(`src/shared/branding.ts`), and sign both fixtures in `test/fixtures/` again.
