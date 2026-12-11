# Contracts

`reference-auth-api.json` is the reference auth API shared by the Tamson Starter Kits (engineering-standards `docs/standards/api-contracts.md`, section "Reference auth API"). It is vendored byte-for-byte so that `src/modules/auth/contract.spec.ts` can check that the generated `openapi.json` stays compatible with the clients that implement it.

| Field   | Value                                                                             |
| ------- | --------------------------------------------------------------------------------- |
| Source  | Shared reference 2.0 (engineering-standards ADR-0016, Phase 3 review remediation) |
| SHA-256 | `dd61b46ccf332900c979b8979c2ceafa7fb69cbaa27405c99fbb1e5036092a7e`                |

Never edit this file to make a check pass: the contract changes only through an ADR in engineering-standards, and then every starter vendors the new version. This file belongs to the optional `auth` module and is removed with it.
