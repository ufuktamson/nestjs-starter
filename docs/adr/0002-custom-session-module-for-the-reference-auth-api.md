# ADR-0002: A custom session module for the reference auth API

- **Status:** Accepted
- **Date:** 2026-12-11

## Context

The reference auth API (engineering-standards `api-contracts.md`) fixes the endpoints, response schemas and error codes, the refresh grace window (`REFRESH_TOKEN_SUPERSEDED` without changes) and token-family revocation on reuse (`REFRESH_TOKEN_REUSED`). The mobile and web starters already implement the client side. `@nestjs/authentication` 1.0.0 (first published 2026-09-29) is a general framework with in-memory stores; its documentation describes neither the grace window nor family revocation. Passport strategies cover token verification only.

## Decision

Implement sessions in the optional `auth` module with `@nestjs/jwt` for access tokens and PostgreSQL for token families: one conditional `UPDATE` claims a refresh token inside a READ COMMITTED transaction that also stores the successor, so that of concurrent refreshes exactly one wins. Loser outcomes follow the contract. The user-active check runs after commit on its own connection, so a transaction never waits for a second pool connection.

## Consequences

- The behavior is tested against real PostgreSQL, including 25 parallel refreshes of one token, and the generated `openapi.json` is checked against the vendored contract on every `validate`.
- Security-sensitive code is ours to maintain. Revisit if a maintained NestJS package implements the same semantics with database-backed stores; adopting it must not change the contract.
