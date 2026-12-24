# Releasing bird

This fork publishes as `@fisch0920/bird` from `transitive-bullshit/bird`. The `bird` executable name is unchanged. The upstream Homebrew tap does not distribute this fork.

1. Move the `CHANGELOG.md` entries under the new version and commit. Leave the `package.json` version alone; `release-it` bumps it.
2. Run `npm pack --dry-run` after `pnpm check`. Check that the package includes the CLI, declarations, bundled query IDs/features, and linked reference docs.
3. Once publishing is requested, verify `npm whoami` and run `GITHUB_TOKEN=$(gh auth token) pnpm release` from a clean, up-to-date `main`. It runs `pnpm check`, prompts for the version, publishes to npm, commits, tags `v<version>`, pushes, and creates the GitHub release. Without the token, it opens a blank release form in the browser instead.
4. Verify with `npm view @fisch0920/bird version` and `npx -y @fisch0920/bird@<version> --help`.

For an optional standalone binary, run `pnpm build:binary` with Bun and attach `./bird` to the release. Build on each target platform; a local binary build does not produce a macOS universal binary.
