# Token-standard command fixtures

Copied unchanged from canton-privy-sdk
(<https://github.com/Fairmint/canton-privy-sdk/tree/dca7ddb/test/fixtures/token-standard> and
`test/vectors/submissions/node-sdk.json`), where scripts regenerate them by running the packages'
own command builders with canned registry answers and no ledger. Every party ID, contract ID, blob
and amount is fake. Test data only: `check:pack` holds the published files to `dist`.

| File                                | Source (license)                                                                                                       | What it is                                                                                                                                                                         |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `da-wallet-sdk-1.7.0.json`          | `@canton-network/wallet-sdk` 1.7.0 and `@canton-network/core-token-standard-service` 2.4.0 (Apache-2.0, Digital Asset) | CIP-56 V1 and V2 commands: transfers, transfer-instruction accept/reject/withdraw, allocations, allocation instructions and requests, with the registry answer each was built from |
| `node-sdk-0.0.301.json`             | `@fairmint/canton-node-sdk` 0.0.301 (MIT, Fairmint)                                                                    | node-sdk's 11 token-wallet commands (the DA Utility Registry actions and the Amulet lock release), with the registry answer each was built from                                    |
| `node-sdk-0.0.301-submissions.json` | `@fairmint/canton-node-sdk` 0.0.301 (MIT, Fairmint)                                                                    | The submission node-sdk's builders write for each CNTN action, from the inputs in `test/token-standard.test.ts`: the byte-identity target of `buildCntnRegistryCommand`            |

Each file's `header` (or `source`) names its generator and package versions.
