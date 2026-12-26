# Connecting text models

Each Mac has its own connections. Choose a trusted program or API address, select a model, and review the selected material before sending. Subscription tools normally send requests to their providers. A locally hosted API gateway can forward requests too. Check how your gateway handles prompts before sharing source files.

| Connection | Settings | What the connection check does |
|---|---|---|
| [OpenAI Chat Completions](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create) and compatible APIs | `https://api.openai.com/v1` or a custom base URL, model ID, API key | Lists models with `GET /models` |
| [Anthropic Messages](https://platform.claude.com/docs/en/api/messages/create) | `https://api.anthropic.com/v1`, model ID, API key | Requests the [model list](https://platform.claude.com/docs/en/api/models/list) |
| [Ollama](https://docs.ollama.com/api/chat) | `http://127.0.0.1:11434` and an installed local model | Lists [installed models](https://docs.ollama.com/api/tags) |
| [Codex CLI](https://developers.openai.com/codex/cli/reference) | Official native `codex` binary and a model ID | Checks the executable and required flags |
| [Claude Code](https://code.claude.com/docs/en/cli-reference) | Official native `claude` binary and a model ID | Checks the executable and required flags |

Enter a base URL without the final request path. An OpenAI-compatible service on the same Mac might use `http://127.0.0.1:8080/v1`. Its API key is optional. Only `127.0.0.1`, `localhost`, and `[::1]` allow HTTP. Remote services require HTTPS with a trusted certificate. Atlas rejects redirects. Ollama connections require a loopback address and reject model IDs ending in `:cloud` or `-cloud`.

## Subscription tools

1. Install the provider’s official native executable. Sign in personally and check that your plan permits scripted use. Atlas leaves API key environment variables out of the CLI process.
2. Enter the absolute path to the executable or leave it blank. Atlas looks in `/opt/homebrew/bin`, `/usr/local/bin`, and `~/.local/bin`. For Codex it also checks the app’s Resources directory. The executable must belong to your account or root and must exclude group and world write access.
3. Check the connection. Atlas runs the help command in isolation. This does not submit a prompt or confirm your subscription. The first authorized request establishes model access. If a required option is missing, update the native tool or configure a separate API connection.

Each run starts in a temporary directory. Atlas sends the prompt through standard input. The system sandbox limits file access and which executables may run. If macOS cannot enforce isolation, Atlas stops the request. Apple has deprecated `sandbox-exec`, so check compatibility after system updates.

Codex runs with `--ephemeral`, `--ignore-user-config`, `--ignore-rules`, and a read-only sandbox. Atlas disables the shell, search, image viewing, memory, hooks, and subagents. The official program can read its own login file through a temporary read-only link. Claude Code runs in safe mode with no tools or MCP servers, slash commands disabled, and session persistence off. The local Keychain client is available for authentication. Some login methods, managed profiles, and tool versions may be incompatible with these limits. Atlas does not switch providers automatically.

## Responses and source files

These connections accept text. Atlas returns the final text and the input and output token counts when available. It excludes hidden reasoning and CLI diagnostics. Timeouts range from 1 to 300 seconds. A provider may still process and bill a submitted request after cancellation or disconnection. There is no automatic retry.

Select up to 12 UTF-8 source files by relative path. The limit is 96 KiB per file and 256 KiB combined. Atlas rejects hidden files, links, binary data, known secret filenames, and some common credential patterns. These checks cannot identify all sensitive data. Review the content before sending it.

Atlas reads the selected files again before writing a comparison. If their revision has changed, request a new proposal. A separate local folder contains the originals in `original/`, the proposed versions in `changed/`, and a `changes.diff` file. The model cannot add an unapproved path, write into the working folder, or overwrite an existing comparison. Review the proposal yourself. Preparing a comparison does not run code, tests, Git commands, or publishing tools.

## Verification

With Python 3.11 or later and `certifi` installed, run `python3 -IB checks/test_providers.py -v`. The tests use synthetic files, temporary executables, and a loopback HTTP server. They do not consume a subscription or verify live account access.
