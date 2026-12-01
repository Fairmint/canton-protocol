# DA prepared-transaction hash vectors (V2 and V3)

Copied unchanged from Digital Asset's `@canton-network/core-tx-hashing` vector set:
<https://github.com/canton-network/wallet/tree/daf3f2cd895917708ae8b146add119070657ee9d/core/tx-hashing/vectors>
(Apache-2.0, Copyright Digital Asset (Switzerland) GmbH and/or its affiliates). Test data only:
`check:pack` holds the published files to `dist`.

| Folder      | Files | What it is                                                                                                           |
| ----------- | ----- | -------------------------------------------------------------------------------------------------------------------- |
| `v2/`       | 24    | prepare responses of a Canton 3.5.10 participant (protocol version 35) under V2, with the hash it returned           |
| `v3/`       | 31    | the same under V3                                                                                                    |
| `held-out/` | 12    | V3 prepare responses captured after core-tx-hashing was written                                                      |
| `mutation/` | 16    | a `v2/` or `v3/` vector with one byte of a hashed field changed, with the hash Canton's Python hashing example gives |

The V4 vectors (Canton 3.6) are left out: this package refuses V4 (`HASHING_SCHEMES`). The
participant hashes are the independent witnesses; core-tx-hashing (the library under test) is not.
