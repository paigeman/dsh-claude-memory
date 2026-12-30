# Claude Code Memory Reader for DeepSeek Harness

[中文安装与使用教程](README.zh-CN.md)

Read your project's existing Claude Code or Claude Code Desktop Auto Memory from DeepSeek Harness (DSH). The plugin supplies a bounded `MEMORY.md` index, then lets the model recall topic files when the task needs them. An explicit request such as “load all memories” starts a full, budgeted recall.

This checkout (version 0.1.15) adds support for DSH 0.4.0-rc.2 and retains all [previously supported versions](#supported-dsh-versions).

The CI matrix exercises each version's pinned DSH and Cordis libraries and the packed plugin on Linux, macOS, and Windows. Native tests cover compatibility checks, tool registration, recall, request injection, and V4 encoding.

On macOS, real-model Desktop acceptance has passed on DSH 0.2.2-rc.1, 0.2.2-rc.2, 0.2.2-rc.3, 0.2.2-rc.5, 0.3.0-rc.1 through 0.3.0-rc.5, 0.4.0-rc.1, and 0.4.0-rc.2. Other Desktop versions and platforms still need separate end-to-end verification.

## Requirements

You need DSH and existing project Auto Memory. Its usual layout is shown below.

```text
~/.claude/projects/<project>/memory/
├── MEMORY.md
├── feedback_testing.md
└── project_release.md
```

The plugin resolves the active session directory, canonical Git root, and worktree ownership. Custom Claude configuration directories can be set explicitly. When DSH selects a remote execution host, the reader clears its active local memory and skips local project lookup, even if both hosts use the same path.

The package is `dsh-claude-memory-reader`. It runs on the Host, has no frontend build, and needs no extra third-party runtime dependencies. Installing development tools is optional for ordinary local plugin installation.

## Install from npm

### DSH Desktop

1. Open **Plugins**, choose **Add plugin**, and select the official npm registry as the source.
2. Enter the package name below and install it.

   ```text
   dsh-claude-memory-reader
   ```

3. Choose **Enable now**, then confirm **Claude Code Memory (read-only)** appears in the plugin list with a running component.
4. Open a new conversation in the project whose memory you want to use, then follow [First check](#first-check).

The bundle patch adds the `claude-memory` component to that profile. Installation updates DSH profile metadata; the plugin's runtime keeps Claude Code Memory read-only.

### DSH CLI

In an environment that provides the `dsh` command, install the package into the profile you use. This example targets `tui`.

```bash
dsh plugin --profile tui add dsh-claude-memory-reader
dsh --profile tui --dump-config
```

Check for `id: claude-memory` and `name: 'dsh-claude-memory-reader'` in the resulting configuration. To choose a specific release, use a versioned spec such as `dsh-claude-memory-reader@0.1.6`.

Desktop reserves its `desktop` profile for application-managed installation. A standalone CLI distribution may reject access to that profile; use the Desktop plugin manager for it.

## Install from local source

Use a local installation when developing the plugin or trying an unpublished change. Clone the repository if you do not already have a checkout. Its root is the plugin package directory.

```bash
git clone https://github.com/paigeman/dsh-claude-memory.git
cd dsh-claude-memory
pwd
```

Confirm that the directory contains `package.json`, `index.js`, and `cordis.patch.yml`. In DSH Desktop, choose local plugin installation and enter this directory's absolute path. Enable the installed bundle and run the same [First check](#first-check).

For DSH CLI, run the following commands from the package directory.

```bash
dsh plugin --profile tui add "link:$PWD"
dsh --profile tui --dump-config
```

Keep the source directory after installing a local link. After editing code, reload the plugin or restart DSH once active tasks finish. If the directory changes, update the installed source and verify its resolved link.

To switch an existing local installation to npm, record any plugin settings and uninstall the local bundle through the same profile's plugin manager before installing the registry package.

## First check

Start a conversation inside a project with existing Claude Code Memory and send the following request.

```text
Load all memories for the current project. Call claude_code_memory with action="status", report the resolved project root and memory directory, then report the file count and whether the full load is complete.
```

Verify that `Project root` and `Memory directory` belong to your project. A missing directory is reported without creating memory. Check Claude Code's saved memory or configure a known directory explicitly.

For a full recall, `Complete: yes` means the load is complete. `Complete: NO` means some content is still absent. Read the accompanying reasons, which can include batch limits, the cumulative context cap, oversized files, and read failures.

This check sends a normal request to the conversation's configured model. Recalled memory is included in that model request.

## Everyday use

Ask your ordinary project question. On activation, the plugin supplies the bounded index. The model chooses whether to read topic files through `claude_code_memory`. Relevance selection combines model judgment with local keyword scoring; the plugin makes no separate model request for retrieval.

You can explicitly request a focused recall.

```text
Call claude_code_memory with action="recall" and query="release branch policy", then use the recalled context to review this release plan.
```

For a known file, ask the model to use these tool arguments.

```json
{ "action": "recall", "files": ["feedback_testing.md"] }
```

A `query` selects up to 3 files by default. `files` selects exact relative paths. Current instructions and repository state take precedence over historical notes.

### Full recall and continuation

“Load memory”, “load all memories”, and “请加载 memory” trigger full recall before the main-session model request. Valid files are loaded in budgeted batches.

You can combine the load with a following task. File names in the later task do not narrow the memory load.

```text
Please load memory, then review design.md.
```

An explicit inclusion list also works, such as “Load all memories, including MEMORY.md and topic files”. A request targeting a single memory file still uses selective recall.

If the receipt supplies `Complete: NO` and a continuation `cursor`, ask the model to use that actual cursor.

```text
Continue calling claude_code_memory with action="load_all" and the cursor from the previous receipt. Report skipped files and stop when loading is complete or a reported limit prevents progress.
```

Reaching the last cursor does not establish completeness on its own. Earlier skipped entries, changed files, and the cumulative context cap also matter. If capacity is insufficient, raise `maxContextChars`, reload the plugin, and recall again from the beginning. Unreadable or oversized files are reported explicitly.

Negations, “how do I load memory?” questions, and requests for a selected `.md` file or topic do not trigger a full load. Delegated subagent prompts also do not trigger natural-language full recall.

### Tool actions

The tool name is `claude_code_memory`.

| Action     | Purpose                                            | Added to transient model context |
| ---------- | -------------------------------------------------- | -------------------------------- |
| `status`   | Inspect paths, settings, warnings, and cache state | No new source bodies             |
| `overview` | Inspect available memory                           | Index and topic manifest         |
| `recall`   | Select by `query` or `files`                       | Selected file bodies             |
| `load_all` | Load every valid file in batches                   | Bodies loaded in this batch      |

`recall` and `load_all` accept `force: true` to refresh active files. Later recall re-reads the source. Each request contains one current copy of each recalled file.

## Configure a custom directory

Most installations can use the bundle defaults. To override them, add a row for the component to the profile's `cordis.patch.yml`, preserving its existing entries. The default Desktop profile is `~/.dsh/profiles/desktop/`; a configured `DSH_HOME` changes its location.

```yaml
- id: claude-memory
  config:
    memoryDir: /absolute/path/to/project/memory
    maxBatchChars: 48000
    maxContextChars: 200000
```

Replace the example with the absolute memory directory, reload the plugin, then inspect `status`. If only the Claude configuration root differs, use `configDir` and let the plugin derive the project directory.

```yaml
- id: claude-memory
  config:
    configDir: /absolute/path/to/claude-config
```

Directory overrides are selected in this order.

1. Plugin `memoryDir`.
2. `CLAUDE_COWORK_MEMORY_PATH_OVERRIDE`.
3. `autoMemoryDirectory` from file-based policy, local, or user settings.
4. Plugin `projectDirName` or compatibility variable `CLAUDE_CODE_PROJECT_DIR_NAME`.
5. The computed default.

The configuration root comes from plugin `configDir`, `CLAUDE_CONFIG_DIR`, or `~/.claude`, in that order. `CLAUDE_CODE_REMOTE_MEMORY_DIR` can override the default memory base. Project `.claude/settings.json` does not provide the directory override. CLI `--settings`, MDM, and remote policy APIs are not read.

### Bundle defaults

These defaults describe installation through the supplied bundle patch. The patch explicitly sets `includeManifestInIndex` to `false`.

| Key                         | Default  | Meaning                                                                               |
| --------------------------- | -------- | ------------------------------------------------------------------------------------- |
| `configDir`                 | unset    | Claude configuration root                                                             |
| `memoryDir`                 | unset    | Full memory directory override                                                        |
| `projectDirName`            | unset    | Project directory name under `projects/`                                              |
| `maxBatchChars`             | `48000`  | Source characters per batch, from 4000 to 400000                                      |
| `maxContextChars`           | `200000` | Cumulative source-body character cap; at least the batch size, at most 2000000        |
| `maxFileBytes`              | `524288` | Maximum bytes per file; larger files are skipped                                      |
| `maxRecallFiles`            | `3`      | Files selected by a query, from 1 to 5                                                |
| `maxScanFiles`              | `500`    | Scan ceiling                                                                          |
| `maxManifestFiles`          | `200`    | Manifest entry ceiling                                                                |
| `injectIndexInSubagents`    | `false`  | Supply an automatic index to subagents                                                |
| `respectAutoMemoryDisabled` | `true`   | Skip automatic indexing when Claude disables auto memory; explicit recall still works |
| `includeManifestInIndex`    | `false`  | Add a topic manifest; a missing usable index still gets a manifest                    |
| `debug`                     | `false`  | Add a resolution trace to `status`                                                    |

Character budgets exclude small wrapper headers and approximate context cost. They do not count model tokens precisely.

## Message roles and read-only scope

The plugin uses DSH's `tools` and `llm` services with the `agent/pre-step`, `agent/request`, and `llm/stream` lifecycle hooks. It does not modify DSH core source.

Index and topic bodies are attached to the current model request as `role: "user"` context, with `source.kind: "claude-memory"`. The source identifies the producer and does not elevate instruction priority. Memory can guide project conventions; enforced restrictions need permission checks or tool hooks.

The plugin's injection, durable tool results, and own logs do not store source bodies. It creates no persistent memory copy or index. Tool receipts contain file names, counts, completeness, and errors. Recalled bodies stay in the session's process-local cache until reload, disposal, or session release, after which they must be recalled again.

Memory is sent to the current conversation's model. Generated answers can quote it, and independent logging plugins may retain outgoing requests. The guarantee covers this plugin's transport paths. Previously saved history is not deleted.

File symlinks escaping the memory directory are rejected. Symlinked subdirectories are skipped. Long project paths require an exact known hash or an explicit directory override; a similar prefix is insufficient project identity.

## Troubleshooting

### The plugin becomes incompatible after updating DSH

Check the installed versions against the [support table](#supported-dsh-versions). DSH 0.4.0-rc.2 refuses to load plugin 0.1.14 because its `engines.dsh` lists versions only through 0.4.0-rc.1. Support for 0.4.0-rc.2 starts with plugin 0.1.15.

Update to a compatible published plugin release, or install compatible local source. Enable its component, then open a project conversation and run [First check](#first-check). Changing `engines.dsh` without testing the corresponding runtime does not establish compatibility.

### Memory cannot be found

Call `status` and inspect the effective working directory. In a multi-folder workspace, the reader uses the session's working directory and keeps other projects' memories separate. A common parent of several repositories is treated as its own non-Git project. Start the conversation inside the intended repository, or set a verified `memoryDir`.

Ensure custom Claude environment variables reach the DSH Host, or configure `configDir` explicitly. Use an explicit directory if a Desktop build isolates its storage.

### The receipt has no memory text

The receipt records the load outcome. Source bodies are added to the subsequent model request. Reloading clears the body cache while old receipts remain, so recall again after a reload.

### An old session still reports a V4 format error

The plugin uses a producer source accepted by the current V4 codec and no longer emits the retired `kind: "plugin"` wrapper. A previously failed session may retain an in-memory write batch. Wait for active tasks to finish, quit DSH normally, reopen it, and resume the saved session. Keep the session files.

`DeepSeek Messages stream ended before message_stop` is a separate stream error. These plugin fixes and offline tests do not establish or resolve all of its causes.

### Saving new memories

This version reads existing memory. Use Claude Code or edit its files yourself to create, update, or remove notes.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for development setup, checks, and pull request guidance.

With Desktop open and signed in, run `npm run test:desktop` to install or refresh the separate development reader and test recall with a real model. The runner turns off the development reader after testing. If the previously enabled npm release is incompatible, both readers stay off.

To switch readers manually, use `npm run desktop -- use dev` or `npm run desktop -- use stable`. Both packages stay installed. See [Desktop acceptance](CONTRIBUTING.md#validate-in-dsh-desktop) for prerequisites and retained reports. These development tools are not included in the published plugin.

## Compatibility and sources

### Supported DSH versions

| Plugin release         | Supported DSH versions                                                                               |
| ---------------------- | ---------------------------------------------------------------------------------------------------- |
| 0.1.4                  | 0.2.1-rc.5                                                                                           |
| 0.1.5                  | 0.2.1-rc.5 and 0.2.2-rc.1                                                                            |
| 0.1.6                  | 0.2.1-rc.5, 0.2.2-rc.1, and 0.2.2-rc.2                                                               |
| 0.1.7                  | 0.2.1-rc.5, 0.2.2-rc.1, 0.2.2-rc.2, and 0.2.2-rc.3                                                   |
| 0.1.8                  | 0.2.1-rc.5 and 0.2.2-rc.1 through 0.2.2-rc.5                                                         |
| 0.1.9                  | 0.2.1-rc.5, 0.2.2-rc.1 through 0.2.2-rc.5, and 0.3.0-rc.1                                            |
| 0.1.10                 | 0.2.1-rc.5, 0.2.2-rc.1 through 0.2.2-rc.5, 0.3.0-rc.1, and 0.3.0-rc.2                                |
| 0.1.11                 | 0.2.1-rc.5, 0.2.2-rc.1 through 0.2.2-rc.5, and 0.3.0-rc.1 through 0.3.0-rc.3                         |
| 0.1.12                 | 0.2.1-rc.5, 0.2.2-rc.1 through 0.2.2-rc.5, and 0.3.0-rc.1 through 0.3.0-rc.4                         |
| 0.1.13                 | 0.2.1-rc.5, 0.2.2-rc.1 through 0.2.2-rc.5, and 0.3.0-rc.1 through 0.3.0-rc.5                         |
| 0.1.14                 | 0.2.1-rc.5, 0.2.2-rc.1 through 0.2.2-rc.5, 0.3.0-rc.1 through 0.3.0-rc.5, and 0.4.0-rc.1             |
| 0.1.15 (this checkout) | 0.2.1-rc.5, 0.2.2-rc.1 through 0.2.2-rc.5, 0.3.0-rc.1 through 0.3.0-rc.5, 0.4.0-rc.1, and 0.4.0-rc.2 |

DSH 0.2.1-rc.5 is the support baseline. Keep one plugin release line for the current and previous tested DSH generations while their public interfaces remain compatible. This does not promise support for every intervening or future build. The published `engines.dsh` lists tested versions explicitly; adding a version requires its own native test workspace and passing CI.

An ordinary DSH update should extend this support table and the existing release line. Separate maintenance branches are reserved for an incompatible interface that cannot reasonably share the implementation. If support must end, document the last compatible plugin release and the removed DSH version in the new release. See [Contributing](CONTRIBUTING.md#maintain-dsh-compatibility) for the update procedure.

### Path resolution sources

Path handling references locally available reverse-engineered Claude Code 2.1.x source and repository fixtures. It has not been verified against every official release. The index limit is 200 lines or 25000 JavaScript characters, which differs from the official documentation's 25KB byte limit. Nested `.md` files are included in this plugin's explicit full recall.

See the [official Auto Memory documentation](https://code.claude.com/docs/en/memory) for Claude Code's index loading and on-demand topic reads. This plugin adds no independent retrieval-model call and does not manage Claude Code's writes.

MIT licensed. Claude Code is an Anthropic product. This plugin is an independent project.
