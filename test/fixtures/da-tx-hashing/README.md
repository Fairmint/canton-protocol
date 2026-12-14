# DA prepared-transaction hash vectors (V2, V3 and V4)

Copied unchanged from Digital Asset's `@canton-network/core-tx-hashing` vector set:
<https://github.com/canton-network/wallet/tree/92b7c9922783645329214b3ed6f2a93c3456fc80/core/tx-hashing/vectors>
(core-tx-hashing 2.0.0; `v2/`, `v3/` and `held-out/` are unchanged from the earlier copy at
`daf3f2c`) (Apache-2.0, Copyright Digital Asset (Switzerland) GmbH and/or its affiliates; the
license is in [`LICENSE`](LICENSE)). Test data only: `check:pack` holds the published files to
`dist`.

| Folder      | Files | What it is                                                                                                                                                               |
| ----------- | ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `v2/`       | 24    | prepare responses of a Canton 3.5.10 participant (protocol version 35) under V2, with the hash it returned                                                               |
| `v3/`       | 31    | the same under V3                                                                                                                                                        |
| `v4/`       | 36    | prepare responses of a Canton 3.6.4 participant (protocol version 36) under V4, with the hash it returned; the five `v4-external-call*` vectors with dev version support |
| `held-out/` | 12    | V3 prepare responses captured after core-tx-hashing was written                                                                                                          |
| `mutation/` | 22    | a `v2/`, `v3/` or `v4/` vector with one byte of a hashed field changed, with core-tx-hashing's hash, which Canton's Python hashing example also gives for V2 and V3      |

`reject/` is left out: those refusals are core-tx-hashing's own, which this package passes through
as `UNDECODABLE`. The participant hashes are the independent witnesses; core-tx-hashing (the library
under test) is not, so the V4 mutation hashes only show that one byte changes the hash.
