# Security policy

LonoSync is end-to-end encrypted. The server must never be able to read note contents, file names, passwords or keys.

## Reporting a vulnerability

Please do **not** report security problems in public issues, pull requests or discussions. Send a report by email to **contact@lonoxx.me** instead, with:

- the affected version (or commit)
- a description of the problem and its impact
- steps to reproduce or a proof of concept
- whether and how you would like to be credited

You will get an answer within a few days. Please give us reasonable time to release a fix before you publish details.

## Scope

Anything that breaks this promise is in scope, for example key or plaintext leaks to the server, weaknesses in the key derivation or encryption, access to another account's data or metadata, and bypassing authentication, sessions or quotas.

## Supported versions

Only the latest release receives security fixes. Keep your installation up to date, see the [self-hosting guide](docs/self-hosting.md#update).
