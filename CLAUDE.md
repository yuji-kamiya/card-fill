# Working on card-fill

What the README and `package.json` don't tell you.

## Running things
- Never stop browsers by name (`pkill`, `killall`, `pgrep | xargs kill`). `pkill -f chrom` matches its own shell and other people's browsers. The tests' Chromium exits when the Node process that launched it does, so run `timeout 300 npm test`. If something is still running, find it with `ps -eo pid,ppid,lstart,args` and `kill` that PID.
- Save throwaway scripts in `local/` in the repo (gitignored) and run them from the repo root: `node local/<name>.mjs`. Node looks for `playwright` and `esbuild` from the script's own folder upwards, so a script in `/tmp` or another scratch directory can't import them, whatever directory you run it from.
- `test/browser/extension.test.mjs` uses the fixed port 47321, which is also built into `dist-test/`. Run `npm test` in one worktree at a time, never in parallel.
- The mock API serves both SDKs on that port, and both send the key as `Authorization: Bearer`. For `GET /v1/models`, only the `anthropic-version` header identifies Anthropic's.

## UI text
- Labels only. No helper sentences, hints, descriptions or instruction placeholders ("Enter your API key").
- Name the company and the product together: "Anthropic's Claude" and "OpenAI's GPT", in Japanese `AnthropicのClaude` and `OpenAIのGPT` (no brackets). Not "Claude (Anthropic)", and no generic "AI", "AI model" or "provider" as the name of a choice.
