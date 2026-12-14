# Agent Rules

These rules apply to compatibility work, development, installation, and testing in this repository.

## Run repository checks with standalone Node.js

- Use a standalone Node.js executable for npm, formatting, linting, native tests and packaging. Do not run these checks through the Desktop Electron executable, `ELECTRON_RUN_AS_NODE` or the Desktop `runtime/bin/node` wrapper. Each test worker can appear as a new app launch on macOS.
- To match CI, check the version in `.github/.node-version`. You can use the standalone Node.js binary bundled with Desktop if it matches. Verify `process.execPath`, `process.version` and that `process.versions.electron` is absent. Scope any `PATH` change to the command and keep the user's default Node.js unchanged.
- Use the actual Desktop Host and its bundled DSH CLI for Desktop acceptance.

## Protect the production installation

- Use `dsh-claude-memory-reader` for the production plugin published on npm and `dsh-claude-memory-reader-dev` for development and acceptance testing.
- Scope compatibility implementation and test installations to the development package. Install unpublished code, local tarballs, and source links under the development package name with the separate `claude-memory-dev` component ID.
- Verify `package.json.name` inside the actual installation artifact before installing it. Package identity determines which installed plugin the package manager updates.
- Require explicit user authorization to change the installed production plugin's version, installation source, files, or compatibility metadata. A request for compatibility work, development testing, or a DSH application upgrade scopes plugin installation to the development package. Apply production authorization already provided by the user without asking again.
- Use published npm releases for authorized production updates and rollbacks. Keep the production dependency recorded as a registry package version.
- Record the production version and installation source before test setup and verify them again after testing. If the production release's declared compatibility excludes the target DSH version, use a compatible development build for validation and report the production compatibility limit.

## Keep production and development activation mutually exclusive

- Enable at most one of the production and development readers.
- Enforce this at both levels of DSH activation, the package/bundle switch shown in the plugin manager and the runtime component state.
- Before enabling either reader, turn off the other reader's bundle and confirm its component has stopped. Verify the selected bundle and its active component directly through DSH after switching or running acceptance scripts.
- Record both bundle switches and component states before testing. After a successful or failed Desktop acceptance run, including a setup failure, leave the development bundle off and its component stopped. Verify both levels through DSH. Report an incomplete shutdown as a failure.
- Restore the production bundle and its previous component state only if the bundle was enabled before testing and the installed version is still compatible. Otherwise leave both readers off, even if the development reader was active before testing. Only re-enable development after acceptance if the user explicitly asks.
- Normalize an existing state with both bundle switches enabled before testing. When completing installation, switching, or acceptance work, report the production version and source together with the final bundle and component states.

## Clean up temporary Git repositories

- Create test repositories under this checkout's `.agent-tmp/`. Record each absolute path as temporary when the test creates it. Never adopt an existing directory or sweep earlier runs.
- After a Desktop acceptance run, clean up its `project-a` and `project-b` repositories even if setup or a test failed. Keep the synthetic memory files, reports, installation packages and profile backups.
- Check ownership and canonical paths before deleting anything. Compare the entire repository with its initial contents, including ignored files and Git metadata. Recheck each path immediately before removal.
- Leave a repository in place if an Agent still uses it or if you find a changed path, an unexpected file, edits, commits or remotes. Report the path and reason. Check the other repository even if the first one needs review. Incomplete cleanup fails the run.
