# Pi Mini Mirror v0.1

Monitor the **existing** Pi session on your phone and send quick steering replies. No second agent, database, external assets, or frontend framework.

<p align="center">
  <img height="400" alt="Pi Mini Mirror Mobile Terminal" src="https://github.com/user-attachments/assets/fdbc6f79-5f68-4ca2-a390-f6ea7054225f" />
</p>


## Run

Requires a current Pi runtime supporting `agent_settled` and session shutdown reasons, and Node.js 22.6+ for the test command.

```sh
npm install --omit=peer
npm run build
pi -e ./index.ts
```

In Pi, run `/mirror`, then open the displayed URL on a phone on the same Wi-Fi. Startup tries **8000**, then **8001**, **8002**, and so on until a port is available, binding to `0.0.0.0`. Allow the displayed port through your host firewall if needed. Each Pi chat process has its own mirror: history and replies stay with that chat. Repeating `/mirror` reuses its server; `/mirror stop` closes only that chat's clients and server.

Set `PI_MINI_MIRROR_PORT` before launching Pi to override the starting port (use `0` for an OS-assigned free port). The displayed URL includes the actual listening port. Starts and stops are serialized, including during session shutdown. Tests use dynamically allocated ports and do not require port 8000 to be free.

To start automatically, use `pi --mirror` with the extension installed, or `pi -e ./index.ts --mirror`. Without the flag, start manually with `/mirror`. The flag also restarts the server after `/reload`; new/resume/fork keep the existing server. `/mirror stop` stays stopped across session switches until manually started or reloaded.

For persistent installation: `pi install /absolute/path/to/06_pi-mini-mirror`, then restart Pi (or `/reload`). Avoid loading it twice.

**Trusted LAN only. No authentication or HTTPS. Anyone who can reach this port can read the session, including inline images attached to user messages, and submit agent instructions. Never forward this port to the internet.** JSON input, a 32 KiB request limit, same-origin browser POST checks, disabled raw Markdown HTML, and safe link protocols are enforced. These are not authentication.

## Interface

- Connection indicator reports native SSE connection state separately from Working/Idle.
- Assistant text streams plainly, then renders Markdown and highlighted code on completion.
- Compact tools show arguments while running and output on completion; long output scrolls.
- Scroll up without interruption; use “Jump to latest” to resume following.
- Click a collapsed **Echo context** row to read the full transcript. Only context marked visible by Pi Echo is mirrored; it is available to connected mirror clients.
- Tap the chat/chevron to open a full-screen reply composer. The text area fills the available height above Send/Cancel and shrinks with the mobile keyboard. Cancel/collapse retains the draft; a confirmed submission clears it and collapses. Failed submissions preserve it. Repeated taps are disabled while submitting.
- An explicit server stop marks the page Offline. When the mirror restarts at the same URL, the open page reconnects automatically and receives a fresh snapshot. To retry immediately, tap **Retry connection** or pull down from the top of the transcript on mobile. If the server starts on a different port, open the new URL printed by Pi.

## Settings

Tap the top-right ⚙ for conversation font size (6–28 px, with a preset dropdown) and a session model picker.

Font size is saved atomically in `~/.pi/mini-mirror/settings.json`. It survives restarts and port changes and is shared across devices. Tabs on the same server update immediately; other mirrors load it on reconnect or when opening Settings. Unrelated preferences are preserved; malformed files are reported rather than overwritten.

Models come from Pi's resolved session scope (`enabledModels` / `--models`), or available authenticated models when no scope exists. Scoped selection requires a current Pi runtime exposing `ctx.scopedModels`. Changes use Pi's API while idle and affect only the connected session, not new-session defaults. Pi's own settings and credentials are never modified or sent to the browser.

“Suspend this machine” opens an **Are you sure? Yes/No** confirmation (No is focused by default). Yes runs `systemctl suspend` on the Pi host without sudo. The Pi user must already have permission. The mirror disconnects during sleep; wake the machine physically or with separately configured Wake-on-LAN. Command errors are shown in Settings; a network error may mean the machine is already asleep. This action is independent of Save and also suspends any ongoing Pi work. Like the rest of the mirror, it is available to anyone who can reach the server.

## Pi integration / limitations

Verified against the locally installed Pi documentation, declarations, and extension loader:

- `ctx.sessionManager.getBranch()` supplies the active path, including pre-compaction conversation history. Internal entries, system prompts, usage, thinking, and signatures are omitted. Image content is represented by a placeholder.
- Message lifecycle and tool execution events become normalized `update` messages; `agent_settled` refreshes the authoritative snapshot and idle state. Live IDs use role plus Pi message timestamp; tools use Pi tool-call IDs.
- `pi.sendUserMessage(text, { deliverAs: 'steer' })` submits normally when idle and steers after the current assistant turn/tool calls when busy. The API returns void: HTTP success confirms dispatch to Pi, **not** model completion or eventual delivery after another extension's input interception. Network failures after dispatch can be ambiguous; there is no automatic POST retry.
- Current Pi replaces extension runtimes on new/resume/fork. A process-global transport survives those specific replacements, clears the old conversation, rejects replies during the gap, and rebinds at `session_start`. Tree navigation sends a fresh snapshot on the existing connection. Quit/reload closes resources using `session_shutdown`.
- Snapshots synchronously read Pi state and enqueue SSE output, so live event callbacks cannot interleave during snapshot construction. Only the current turn's temporary messages/tool state are retained, not a second history store. Slow SSE clients are disconnected and recover through fresh snapshots.
- If several private network interfaces exist, the first detected private IPv4 is displayed; on VPN/multi-NIC hosts use the Wi-Fi interface address manually if necessary. Otherwise localhost is the fallback.

## Local assets and tests

Only `markdown-it` and `highlight.js` are runtime dependencies. `scripts/build.mjs` copies Markdown's browser distribution and wraps highlight.js's core plus JavaScript, TypeScript, Python, Bash, JSON, XML/HTML and CSS as a small local bundle. No bundler dependency or CDN is used. Generated `assets/` are included for package distribution; rebuild after dependency updates. Dependencies retain their upstream MIT/BSD license notices.

```sh
npm run build
npm test
npm pack --dry-run
```

Automated tests cover local library execution, Markdown safety, language availability, browser script syntax, normalization, HTTP methods and validation, occupied-port fallback and same-chat server reuse, SSE live/reconnection snapshots, tool states, replies, session transitions, and shutdown/restart. The installed Pi loader successfully loaded `index.ts`; TypeScript was checked against that runtime's declarations.

### Remaining hands-on acceptance checks

These cannot be established by HTTP/unit tests alone:

- Load in your interactive Pi session and verify live model generation and actual reply delivery.
- Open on Android/iOS over Wi-Fi; verify keyboard, safe areas, composer, and code scrolling.
- Sleep/wake the phone and interrupt Wi-Fi; verify native SSE reconnection.
- Exercise actual `/new`, `/resume`, `/fork`, `/tree`, `/reload`, and Pi exit.
- Check upward scrolling during a long real session and several simultaneous browser tabs.

The implementation is ready for these checks; physical-device acceptance is not claimed as completed.
