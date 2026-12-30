# Contributing

Contributions can improve memory recall, compatibility, tests, or documentation. Installation and everyday use are covered in the [English README](README.md) and [Chinese README](README.zh-CN.md).

## Report a problem

Include the DSH version, operating system, steps to reproduce, and the expected and actual results. For path resolution problems, include the output of the `claude_code_memory` tool's `status` action after removing personal paths and other private information. Keep Memory contents and model credentials out of public reports.

## Set up a development checkout

Fork the repository and create a branch for your change. The plugin supports Node.js 20 and later, though some development tools require a newer version. To reproduce a CI run locally, use the version in [`.github/.node-version`](.github/.node-version). You can keep your usual Node.js default.

Run repository checks with standalone Node.js. On macOS, Desktop's `runtime/bin/node` wrapper starts Electron, so each test worker can briefly appear as a separate app. The standalone binary bundled with Desktop is under `Contents/Resources/runtime/primary-runtime/dependencies/node/bin/node`. If you use it, put its directory first on `PATH` for that command only. Check the executable and version with `node -p '[process.execPath, process.version, process.versions.electron]'`. The last value should be `undefined`.

Install the locked development dependencies from the repository root.

```bash
npm ci --ignore-scripts
```

This installs the root development tools and private test workspaces for each supported DSH version. Each workspace pins its matching DSH and Cordis versions; the lockfile records both dependency trees. It does not change the user's installed DSH or add dependencies to the distributed plugin.

To upgrade Node.js for both CI and Release, edit `.github/.node-version`. When you run Release manually for a tag that predates this file, Release reads the file from the workflow's own commit.

## Make and check a change

Keep the change focused. Format the files you edit with the repository's Prettier configuration. For example, after editing the English README, run the following command.

```bash
npx --no-install prettier --write README.md
```

For code changes, run the full check before opening a pull request.

```bash
npm run check
```

This checks formatting, JavaScript, and Markdown, runs the full test suite against every supported native DSH runtime, and verifies the packed plugin. CI tests every supported DSH version on Linux, macOS, and Windows before the release workflow can publish.

For documentation-only changes, format the affected Markdown files and run `npm run lint:markdown`.

Individual checks are available while developing.

| Command                  | What it checks                                                                                    |
| ------------------------ | ------------------------------------------------------------------------------------------------- |
| `npm run format:check`   | Formatting against the repository's Prettier configuration                                        |
| `npm run lint`           | JavaScript and Markdown rules                                                                     |
| `npm test`               | A quick test run that can skip native DSH checks                                                  |
| `npm run test:native`    | Every supported DSH compatibility gate, registry, codec, and request path; zero skips per runtime |
| `npm run verify:package` | The packed file list, bundle entry, and recall through the extracted package                      |

Native tests use each workspace's pinned DSH libraries and an offline model adapter. The runner checks actual package versions and verifies that each library resolves the matching Cordis instance before testing. For DSH 0.3 and 0.4, tests mount the native tool registry and check that restricting one agent hides the memory tool from that agent while keeping it available to others. These tests run without an installed Desktop app or model credentials. Real-model recall needs a separate Desktop acceptance run.

To inspect the matrix or run one supported version while developing, use the following commands. The full check still runs every version.

```bash
node scripts/test-native.mjs --list
npm run test:native -- --version 0.4.0-rc.2
```

When changing behavior, add a regression test that exercises the affected case. Use synthetic Memory fixtures. Preserve the plugin's read-only behavior, project isolation, and exclusion of Memory bodies from durable plugin messages and tool results. If a change affects installation or configuration, update both READMEs.

## Maintain DSH compatibility

Use one plugin implementation and release line while the supported DSH versions share the public APIs it needs. Start support at DSH 0.2.1-rc.5 and keep the current and previous tested generations when practical. Adding a DSH version does not require a separate plugin branch. If an incompatible API makes shared maintenance impractical, keep the last compatible plugin release documented for the older runtime and use a separate branch only when it needs ongoing fixes.

To add a supported DSH version:

1. Compare the native compatibility check, tool registry, agent hooks, LLM request envelope, and V4 codec with the existing supported versions.
2. Add a private workspace under `test/runtimes/<DSH version>/package.json`. Pin the same five packages as the existing workspaces, using the matching Cordis version and exact DSH versions.
3. Add that exact DSH version to `engines.dsh` using `||`, then update the lockfile with `npm install --ignore-scripts`. Do not replace the old workspace when adding support.
4. Run `npm run check`, update the support tables in both READMEs, and bump the plugin version for publication. CI derives its OS-by-DSH matrix from these workspaces automatically.

The compatibility regression tests require the engine declaration and test matrix to agree. They also use DSH's own compatibility checker to verify that newer DSH releases reject incompatible plugin versions from 0.1.4 through 0.1.14. List each tested DSH version explicitly so the declaration admits only verified builds, including when callers enable [prerelease matching](https://github.com/npm/node-semver#prerelease-tags).

Removing a supported version must be an explicit release decision. Update its workspace, engine declaration, and support table together, and identify the last compatible plugin release. Do not drop the baseline silently just because a newer DSH version appears.

## Validate in DSH Desktop

Keep DSH Desktop open, signed in, and idle, then run this from the checkout:

```bash
npm run test:desktop
```

The command prepares and installs a local private `dsh-claude-memory-reader-dev` package when its runtime files, bundle settings, or compatibility declaration are stale. It also connects a development-only control component to the existing Desktop Host. The controller verifies that at most one reader is enabled at both the bundle and component levels.

The control component is referenced by an owned block in the Desktop profile's `cordis.patch.yml`; the rest of that file is preserved and backed up. It accepts requests through an owner-only directory under `.agent-tmp/desktop-control`, and uses DSH's own plugin manager and Session controller. It opens no HTTP listener and does not copy account credentials. Keep this checkout in place while using the control component.

Acceptance uses the Desktop's real configured model and normal model quota. It creates synthetic Git projects, project-local memory settings, and random probe values, then checks automatic indexing, focused recall, full recall, recall after plugin reload, and project isolation. Probes are absent from user prompts; success requires both the model's correct answer and an observed transient memory block. Test Agents can call only `claude_code_memory`. Running unrelated conversations block the run before it switches readers.

When acceptance ends, the runner stops its test Agents and removes their conversations from DSH history. On DSH 0.4, the runner reserves each test session for deletion and checks its ID and project directory while holding the lock. On older versions, it checks the session metadata before removing the JSONL log. It shuts down the development component and bundle, even if you had them enabled before testing. It restores the previous production component state only if the production bundle was enabled and the installed release still supports the running DSH. Otherwise both readers stay off.

The runner sends a final `dev-off` request even if setup or a test fails. DSH checks the development bundle and runtime component again. If either is still on, DSH checks for running conversations before trying to stop it. The command fails if it cannot verify shutdown. Check `npm run desktop -- status` before retrying.

Even if setup or a test fails, the runner checks the temporary repositories it created for this run, `project-a` and `project-b`. It removes each one only if its contents are unchanged and no Agent still uses it. Incomplete cleanup fails the command. Look for `repositoryCleanup` in the report under `.agent-tmp/desktop-control/reports/` to see which path needs attention and why.

The report also records session cleanup and the final reader states. Synthetic memory files stay in the run directory. The runner keeps candidate packages and profile backups under `.agent-tmp/desktop-control/`. Use `npm run check` for offline CI checks.

The Desktop control adapter has been exercised on macOS with DSH 0.2.2-rc.1, 0.2.2-rc.2, 0.2.2-rc.3, 0.2.2-rc.5, 0.3.0-rc.1 through 0.3.0-rc.5, 0.4.0-rc.1, and 0.4.0-rc.2. Its HMR callback boundary is checked explicitly and refuses an unsupported implementation. Other Desktop versions and operating systems still require their own real acceptance run. macOS finds the bundled Desktop CLI automatically. Set `DSH_DESKTOP_CLI` to the bundled launcher if the installation is elsewhere.

For ordinary development, these commands switch readers or inspect the connection without uninstalling either package:

```bash
npm run desktop -- status
npm run desktop -- use dev
npm run desktop -- use stable
npm run desktop -- use off
```

`stable` means the installed `dsh-claude-memory-reader`, which must support the running DSH. An incompatible installed release has no activatable entry and is refused; no compatibility exemption is granted. If activation fails, the switch attempts to restore the previous reader. Updating the formal npm release remains a separate release operation.

`npm run desktop -- install` explicitly rebuilds the development package and connects the component; `npm run desktop -- connect` refreshes just the control component. The normal `test:desktop` command performs these steps when needed. If a Host is stopped or interrupted during a test, inspect the retained report and reader state before retrying; interrupted operations are not replayed automatically.

## Open a pull request

Target `main`. Describe the problem, the resulting behavior, and the checks you ran. Include reproduction steps for a bug fix and explain any compatibility limit the change introduces.

Write commit messages in English. Use `type(scope): short summary` for the subject and a bullet list for the body. For example, a project isolation fix could use this message.

```text
fix(claude-memory): scope recall to the active project

- resolve the session project before selecting memory files
- cover project isolation with a regression test
```

Use the module as the scope when possible. Supported types are `feat`, `fix`, `refactor`, `perf`, `test`, `docs`, `build`, `ci`, `chore`, and `revert`.
