# Contracts

`reference-auth-api.json` is the reference auth API shared by the Tamson Starter Kits (engineering-standards `docs/standards/api-contracts.md`, section "Reference auth API"). It is vendored **unchanged** so that `src/modules/auth/contract.spec.ts` can check that the generated `openapi.json` stays compatible with the clients that implement it.

| Field   | Value                                                                       |
| ------- | --------------------------------------------------------------------------- |
| Source  | `nextjs-starter` `contracts/openapi.json` at commit `e324252` (2026-12-10)  |
| SHA-256 | `c67b1b12a43abbbdc160cf94c8f1abf361c8c4f17adf484b366495655224fe46`          |

Never edit this file to make a check pass: the contract changes only through an ADR in engineering-standards, and then every starter vendors the new version. This file belongs to the optional `auth` module and is removed with it.
