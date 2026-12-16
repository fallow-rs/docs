# Contracts

The reference pages use these files. `fallow schema --cli-reference --pretty` writes `cli-reference.json` with the commands, options, exit codes, environment variables, rules, MCP tools and resources. `fallow schema config` writes the config schema to `config-schema.json`.

The v4 development build reports version 3.58.0. No release has this version yet. Do not edit the files by hand.

To refresh them, run `node scripts/generate-reference.mjs --update-contracts <path>`. The path is a `fallow` binary or a fallow checkout. Add `--main-build` when the binary is a build of the main branch and not a release. Then run `npm run docs:reference:write`.
