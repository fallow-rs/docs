# Contracts

The `explain-pages.json` file lists additional pages for report IDs and older links. When you refresh it, compare the `docs_path` values in `crates/output/src/explain/mod.rs` with the `docs_url` values in `npm/fallow/rule-registry.json`. Include the security catalogue macros. Keep paths outside the registry in `explain` and guides for split codes in `legacy`.

The reference pages use these files. `fallow schema --cli-reference --pretty` writes `cli-reference.json` with the commands, options, exit codes, environment variables, rules, MCP tools and resources. `fallow schema config` writes the config schema to `config-schema.json`.

The files come from a build of the main branch of fallow, with the version 4.2.0. This build can include unreleased changes. Do not edit the files by hand.

To refresh them, run `node scripts/generate-reference.mjs --update-contracts <path>`. The path is a `fallow` binary or a fallow checkout. Add `--main-build` when the binary is a build of a branch and not a release. Then run `npm run docs:reference:write`.
