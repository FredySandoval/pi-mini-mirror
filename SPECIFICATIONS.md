# Pi Mini Mirror — Development Specification v0.1

## 1. Project overview

**Project name:** Pi Mini Mirror  
**Version:** 0.1 (MVP)  
**Type:** Pi coding agent extension  
**Primary platform:** Mobile browser  
**Development language:** TypeScript  
**Goal:** Minimal, real-time companion interface for monitoring and occasionally replying to an active Pi coding agent session.

### Core concept

Pi Mini Mirror is a lightweight extension that exposes the currently running Pi session through a local HTTP server.

The user continues working with Pi in their terminal. They can open a browser on their phone, connected to the same local Wi-Fi network, to monitor the conversation in real time.

When necessary, the user can expand a hidden reply composer, send a quick message, and continue the same Pi session.

**This is a monitor-first interface, not a replacement for Pi's terminal UI.**

### Design philosophy

- Minimal implementation.
- Minimal dependencies.
- Mobile-first interface.
- Reuse Pi's existing APIs.
- Avoid rebuilding existing functionality.
- Prefer native Node.js and browser APIs.
- Use external libraries only when implementing the functionality ourselves would be more complex.
- Prioritize working functionality over unnecessary abstractions.
- No frameworks unless clearly justified.
- Keep the first version small, testable, and easy to maintain.

---

## 2. Functional requirements

### FR-01: Extension lifecycle

The extension must run inside the existing Pi process.

It must not launch another Pi agent or create a separate conversation.

Provide the following commands:

- `/mirror` — Start the HTTP server if necessary and display its access URL.
- `/mirror stop` — Stop the HTTP server and close active connections.

Default port: `8000`.

Default binding: `0.0.0.0` to allow access from other devices on the local network.

Display an accessible URL such as:

`http://192.168.1.50:8000`

The IP address must be detected from the host network interfaces, not hardcoded.

If several network interfaces exist, prefer an appropriate private IPv4 address and provide a localhost fallback.

Try port 8000 first. If occupied, try 8001, 8002, and so on through 65535 until a port is available, and display the selected URL. Report a clear error if no port is available or another startup error occurs. `PI_MINI_MIRROR_PORT` may override the starting port; 0 requests an OS-assigned port.

Each Pi chat process owns an independent mirror, showing and accepting replies only for its own active session. Repeating `/mirror` in the same chat reuses its existing server and URL. `/mirror stop` stops only that chat's mirror. This supersedes the original prohibition on automatic port selection.

Stop the server cleanly when the extension is unloaded or Pi exits, using supported lifecycle hooks.

### FR-02: Existing conversation history

When the browser connects, it must display the current Pi session's conversation history.

Requirements:

- Retrieve history through Pi's supported session API.
- Display user messages.
- Display assistant messages.
- Display relevant tool calls and tool results.
- Preserve message order.
- Preserve code blocks and formatting.
- Avoid displaying unrelated internal metadata.
- Do not create or modify session history.

Use Pi's actual session data model rather than inventing a second persistent data structure.

If a session contains branches, display the active conversation path according to Pi's session semantics.

### FR-03: Live synchronization

The browser must receive new session activity without refreshing.

Use Server-Sent Events (SSE).

The extension must subscribe to relevant Pi events and normalize them into a small browser-facing protocol.

Support:

- New user messages.
- Assistant text streaming.
- Completed assistant messages.
- Tool execution start.
- Tool execution completion.
- Session changes.
- Agent idle/busy status.

Avoid exposing raw Pi event objects directly to the browser.

The extension should act as a small adapter between Pi's internal events and the browser.

### FR-04: Streaming behavior

Assistant text should appear progressively while Pi generates it.

During streaming:

- Display text as plain text.
- Preserve line breaks and indentation.
- Update the existing assistant message instead of creating duplicates.
- Avoid repeatedly parsing Markdown.
- Avoid running syntax highlighting on every token.

When the assistant message completes:

- Render Markdown.
- Apply syntax highlighting to completed code blocks.
- Preserve the final message position.

Handle tool calls and text updates without mixing their content.

### FR-05: Quick replies

The user must be able to send a message from the phone to the active Pi session.

Use:

`POST /message`

The server must:

1. Accept a JSON body containing a text message.
2. Validate that the message is a non-empty string.
3. Enforce a reasonable request size limit.
4. Forward the message using Pi's supported extension API.
5. Return an appropriate success or error response.

Do not create a separate Pi process.

Do not directly modify Pi's session files.

When Pi is idle, submit the message normally.

When Pi is busy, use Pi's supported steering or follow-up behavior. Prefer steering for a quick reply intended to affect ongoing work, subject to the actual API semantics.

Do not implement a custom message queue unless the Pi API requires one.

The browser must not assume a message has been accepted until the server confirms it.

Avoid duplicate submissions caused by repeated taps.

### FR-06: Session switching

If the active Pi session changes, the browser must reflect the new active session.

Requirements:

- Detect session changes through supported Pi events.
- Send a fresh session snapshot.
- Replace the previous conversation view.
- Avoid mixing messages from different sessions.
- Keep the browser connected when possible.

The browser always mirrors the current session associated with the extension.

No session picker is required.

### FR-07: Reconnection

Mobile devices frequently suspend browser tabs or temporarily lose Wi-Fi.

The interface must recover automatically.

Requirements:

- Use native EventSource reconnection.
- Send a fresh snapshot when a connection is established or re-established.
- Avoid duplicate messages after reconnection.
- Display a small connection status indicator.
- Do not require manual page refresh for ordinary connection interruptions.

A fresh snapshot is preferred over implementing event replay or maintaining a complex event history.

---

## 3. User interface specification

### UI-01: Mobile-first design

The primary target is a phone browser.

The interface must use the available screen space efficiently.

Requirements:

- Full viewport height.
- Full available width.
- No sidebar.
- No navigation menu.
- No dashboard.
- No large fixed header.
- No unnecessary panels.
- Minimal visual decoration.
- Comfortable text size.
- Readable spacing.
- Touch-friendly controls.

The interface should feel like a lightweight companion to a terminal session.

Desktop browsers should remain usable, but desktop-specific design is not a priority.

### UI-02: Layout

The screen contains three areas:

1. Minimal status header.
2. Scrollable conversation.
3. Small collapsible reply control.

The conversation must occupy nearly all available space when the reply composer is collapsed.

Suggested layout:

```text
+---------------------------+
|               [• status]  |
+---------------------------+
|                           |
| User message              |
|                           |
| Pi response               |
|                           |
| Tool activity             |
|                           |
| Code block                |
|                           |
| More conversation         |
|                           |
|                           |
+---------------------------+
|          [chat ^]         |
+---------------------------+
```

The bottom control must remain small and visually subtle.

### UI-03: Reply composer

The reply composer is hidden by default.

Collapsed state:

- Display a small chat icon next to an upward chevron.
- Center the control at the bottom.
- Keep the visual footprint minimal.
- Maintain a comfortable touch target.

Expanded state:

- Show a full-width text area.
- Allow multiline messages.
- Provide Send and Cancel controls.
- Provide a downward chevron to collapse.
- Focus the text input when practical.
- Keep the composer above the mobile keyboard.

The composer should use 100% of the available content width.

It should be allowed to grow vertically for longer messages, within the available viewport.

After successfully sending:

- Clear the submitted draft.
- Collapse the composer.
- Return to monitor mode.

If the user collapses without sending:

- Preserve the draft.
- Restore it when reopened.

If sending fails:

- Keep the draft.
- Display a small error message.
- Allow retrying.

### UI-04: Mobile keyboard handling

The phone keyboard must not cover the input or Send button.

Use:

- `100dvh` where supported.
- CSS flexbox.
- Safe-area insets.
- Appropriate viewport meta configuration.
- `window.visualViewport` only when needed.

Avoid complicated keyboard detection or unnecessary resize listeners.

The chat area should shrink when the composer and keyboard need space.

The input must remain usable on both Android and iOS browsers.

### UI-05: Conversation scrolling

Automatically scroll to the latest message only when the user is already near the bottom.

If the user scrolls upward:

- Do not force scrolling.
- Allow reading older messages.
- Show a small jump-to-latest control when new content arrives.

When the user returns to the bottom, resume automatic scrolling.

### UI-06: Message presentation

User messages:

- Visually distinct from assistant messages.
- Right-aligned or subtly highlighted.
- Compact and readable.

Assistant messages:

- Left-aligned.
- Minimal container styling.
- Support Markdown.
- Avoid excessive chat bubble decoration.

Tool activity:

- Compact visual treatment.
- Show tool name and relevant details.
- Indicate running/completed/error states.
- Keep large outputs readable without overwhelming the conversation.

Do not implement complex tool inspectors, expandable dashboards, or advanced tool controls.

### UI-07: Markdown

Use `markdown-it`.

Support:

- Paragraphs.
- Headings.
- Bold and italic text.
- Lists.
- Links.
- Inline code.
- Fenced code blocks.
- Tables.
- Blockquotes.

Disable raw HTML rendering.

Do not implement a custom Markdown parser.

Keep the renderer configured for safe output. Validate link protocols and do not inject arbitrary untrusted HTML.

### UI-08: Syntax highlighting

Use `highlight.js`.

Support common languages initially:

- JavaScript.
- TypeScript.
- Python.
- Bash.
- JSON.
- HTML.
- CSS.

Additional languages can be added later.

Requirements:

- Highlight completed code blocks.
- Preserve whitespace and indentation.
- Use a readable dark code theme.
- Show a small language label when available.
- Support horizontal scrolling inside code blocks.
- Prevent code blocks from expanding the entire page width.
- Avoid highlighting incomplete streamed code.
- Do not add line numbers or advanced editor controls.

Prefer a small local language bundle rather than shipping every highlight.js language.

The browser must not depend on a CDN or external network access.

### UI-09: Styling

Use pure CSS.

No CSS framework.

Design characteristics:

- Minimal.
- Neutral colors.
- Readable typography.
- Subtle borders.
- Compact spacing.
- Clear code block backgrounds.
- Small status indicators.
- No unnecessary animations.
- No large cards or decorative elements.

Use inline SVG for the few required icons.

No icon library.

---

**UI-10: Connection status indicator**

The status indicator must reflect the actual SSE connection state. It must never be hardcoded.

- **Live:** SSE connection established.
- **Reconnecting:** Connection interrupted; browser attempting reconnection.
- **Offline:** Server explicitly stopped or connection confirmed unavailable.

Use native EventSource events to update the status. Keep the indicator small and unobtrusive.

Connection status is separate from Pi's processing state. `Live` does not mean Pi is actively generating a response.

This is a small clarification, not an architectural change.

---

## 4. Technical architecture

### Architecture diagram

```mermaid
flowchart TD
    A["Active Pi Session"]
    B["Pi Extension Adapter"]
    C["Session Snapshot"]
    D["Normalized Live Events"]
    E["Node HTTP Server :8000"]
    F["Mobile Browser"]
    G["Markdown + Highlighting"]
    H["Quick Reply Composer"]

    A --> B
    B --> C
    B --> D
    C --> E
    D --> E
    E -->|"GET / + SSE"| F
    F --> G
    F --> H
    H -->|"POST /message"| E
    E -->|"Pi Extension API"| B
```

### Architectural rules

- Pi owns the session.
- The extension owns HTTP communication.
- The browser owns presentation.
- The browser does not persist conversation state.
- No second Pi process.
- No database.
- No frontend framework.
- No WebSocket server.
- No custom agent execution system.

---

## 5. Dependencies

### Runtime dependencies

**Pi extension API**

Package:

`@mariozechner/pi-coding-agent`

Use the API provided by the installed Pi runtime.

**Node.js built-in modules**

- `node:http` — HTTP server and SSE.
- `node:fs` — Read static frontend assets.
- `node:path` or `node:url` — Resolve file paths.
- `node:os` — Discover local network interfaces.

Do not install Express, Hono, or Fastify.

### Frontend dependencies

**markdown-it**

Purpose: Markdown rendering.

**highlight.js**

Purpose: Code syntax highlighting.

These are the only planned additional libraries.

Use local installed or bundled assets.

No CDN dependencies.

### Native browser APIs

- `EventSource` — SSE connection.
- `fetch` — HTTP POST.
- DOM APIs — UI updates.
- `visualViewport` — Optional mobile keyboard adjustments.

### Explicitly excluded dependencies

- React.
- Vue.
- Svelte.
- Tailwind CSS.
- Bootstrap.
- Express.
- Hono.
- Socket.IO.
- Vite.
- Monaco Editor.
- CodeMirror.
- Icon libraries.
- Database libraries.
- Authentication libraries.

---

## 6. Project structure

Preferred initial structure:

```text
pi-mirror/
├── index.ts
├── index.html
└── package.json
```

`index.ts`

Responsibilities:

- Pi extension registration.
- Command registration.
- HTTP server.
- SSE connections.
- Session snapshot generation.
- Pi event normalization.
- Message submission.
- Server lifecycle.

`index.html`

Responsibilities:

- HTML structure.
- Pure CSS.
- Browser JavaScript.
- SSE handling.
- Chat rendering.
- Markdown rendering.
- Syntax highlighting.
- Collapsible composer.
- Mobile viewport behavior.

`package.json`

Responsibilities:

- Package metadata.
- Declare markdown-it and highlight.js.
- Support future distribution through Pi packages.

Keep the structure small. Add files only when there is a clear maintenance benefit.

If bundling local browser libraries requires generated assets, keep those separate from the handwritten source and document the minimal build or packaging step.

Do not introduce a full frontend build system unnecessarily.

---

## 7. HTTP API

### GET /

Serve the mobile HTML interface.

Response:

`Content-Type: text/html; charset=utf-8`

### GET /events

Establish an SSE connection.

Response headers:

```text
Content-Type: text/event-stream
Cache-Control: no-cache
Connection: keep-alive
```

Send an initial snapshot and subsequent live events.

Example normalized event:

```text
event: snapshot
data: {"messages":[],"busy":false}
```

Example streaming update:

```text
event: update
data: {"id":"msg-1","text":"Working..."}
```

Example status:

```text
event: status
data: {"connected":true,"busy":true}
```

These payloads are illustrative, not final Pi API types.

Define stable message identifiers and event semantics after inspecting Pi's actual session and streaming APIs.

### POST /message

Request:

```json
{
  "text": "Yes, continue with the tests."
}
```

Successful response:

```json
{
  "ok": true
}
```

Error response:

```json
{
  "ok": false,
  "error": "Unable to submit message"
}
```

Use appropriate HTTP status codes.

Limit request size and reject invalid payloads.

### Other routes

Return HTTP 404.

No additional endpoints unless required by implementation.

---

## 8. State management

### Server state

Maintain only:

- HTTP server instance.
- Active SSE clients.
- Current Pi session reference or identifier.
- Minimal agent status.
- Required temporary streaming state.

Avoid duplicating the complete Pi session in a second long-lived data store.

### Browser state

Maintain only:

- Current rendered conversation.
- SSE connection status.
- Current streaming message.
- Scroll position behavior.
- Composer expanded/collapsed state.
- Unsent draft.
- Message submission state.

No localStorage or IndexedDB is required for v0.1.

### Snapshot behavior

On every browser connection:

1. Read the current session from Pi.
2. Convert it to the normalized browser format.
3. Send the snapshot.
4. Continue delivering live updates.

Ensure that events occurring during snapshot creation are not lost. Establish a consistent ordering or use a simple resynchronization mechanism if necessary.

On reconnection, replace the displayed conversation with the latest snapshot.

---

## 9. Performance requirements

The interface must remain responsive during long Pi sessions.

Guidelines:

- Avoid rebuilding the entire DOM on every streamed token.
- Update only the affected message.
- Batch rapid text updates if necessary.
- Avoid repeated Markdown parsing during streaming.
- Highlight code only after completion.
- Avoid excessive CSS effects.
- Keep SSE payloads small.
- Handle disconnected clients cleanly.
- Avoid unnecessary polling.

Do not introduce virtual scrolling unless testing shows it is necessary.

Favor simple solutions first.

---

## 10. Security scope for v0.1

This is an experimental local-network prototype.

Explicitly deferred:

- Authentication.
- Access tokens.
- User accounts.
- HTTPS.
- Cloud tunnels.
- Public internet access.
- Permission management.

The server will listen on the local network without authentication.

This means other devices that can reach the server may be able to view the conversation and submit messages.

For v0.1, this is an accepted limitation for testing on a trusted network.

Do not expose the port to the public internet.

Even without authentication, implement basic input validation, request size limits, safe HTML rendering, and correct HTTP method handling.

Security improvements can be considered after the prototype works.

---

## 11. Development phases

### Phase 1: Verify Pi APIs

Before implementing the extension, inspect the actual Pi extension documentation and relevant examples.

Confirm:

- How to register extension commands.
- How to retrieve active session history.
- How to access the active conversation branch.
- How to subscribe to assistant streaming events.
- How to observe tool calls and results.
- How to detect session changes.
- How to submit user messages.
- How steering and follow-up messages behave.
- How to clean up resources when the extension unloads.

Use the actual documented API. Do not invent method names.

This phase is required because session integration is the highest-risk part of the project.

### Phase 2: Minimal server

Implement:

- Extension initialization.
- `/mirror` command.
- HTTP server on port 8000.
- `GET /`.
- `/mirror stop`.
- Server cleanup.
- Local IP display.

Test access from a phone on the same Wi-Fi network.

### Phase 3: Session history

Implement:

- Read current session.
- Normalize messages.
- Render initial conversation.
- Handle user and assistant messages.
- Display basic tool activity.

Test with existing Pi sessions.

### Phase 4: Live synchronization

Implement:

- SSE endpoint.
- Pi event listeners.
- Streaming text updates.
- Tool activity updates.
- Session switching.
- Reconnection snapshots.

Test with active coding tasks.

### Phase 5: Mobile interface

Implement:

- Full-screen mobile layout.
- Minimal header.
- Conversation styling.
- Auto-scroll behavior.
- Collapsed chat icon and chevron.
- Expandable composer.
- Mobile keyboard handling.

Test on an actual phone.

### Phase 6: Reply functionality

Implement:

- `POST /message`.
- Input validation.
- Pi message submission.
- Busy/idle behavior.
- Send button state.
- Error handling.
- Automatic composer collapse after success.

Verify that replies continue the same Pi session.

### Phase 7: Markdown and highlighting

Integrate:

- markdown-it.
- highlight.js.
- Local assets.
- Code block styling.
- Horizontal scrolling.
- Completion-based highlighting.

Test Markdown, tables, long code blocks, and mixed tool output.

### Phase 8: Stability testing

Test:

- Browser reconnect.
- Phone sleep/wake.
- Wi-Fi interruption.
- Long conversations.
- Session switching.
- Multiple browser tabs.
- Server shutdown.
- Failed message submission.
- Rapid assistant streaming.

Fix critical issues without expanding scope.

---

## 12. Acceptance criteria

The MVP is complete when all the following conditions pass:

- [ ] The extension loads inside Pi.
- [ ] `/mirror` starts the HTTP server.
- [ ] The terminal displays the phone-accessible URL.
- [ ] The phone can open the interface on the same Wi-Fi.
- [ ] Existing session history is visible.
- [ ] New assistant text appears live.
- [ ] Tool activity is visible.
- [ ] Streaming messages do not duplicate.
- [ ] Completed Markdown renders correctly.
- [ ] Code blocks have syntax highlighting.
- [ ] Long code lines scroll horizontally.
- [ ] The interface uses the available phone screen.
- [ ] The composer is hidden by default.
- [ ] A small chat icon and upward chevron open the composer.
- [ ] The expanded composer uses the available width.
- [ ] The composer remains usable with the phone keyboard open.
- [ ] A phone reply reaches the active Pi session.
- [ ] Successful submission collapses the composer.
- [ ] Failed submission preserves the draft.
- [ ] Scrolling upward is not interrupted by live updates.
- [ ] Reconnection restores the latest conversation.
- [ ] Session switching does not mix conversations.
- [ ] `/mirror stop` closes the server cleanly.
- [ ] No second Pi process is created.
- [ ] No unnecessary frameworks are introduced.

---

## 13. Non-goals

Do not implement the following in v0.1:

- Full Pi web client.
- Session browser or selector.
- Model selection.
- Agent configuration.
- Settings interface.
- File uploads.
- Voice input.
- Push notifications.
- Remote tunnels.
- Cloud deployment.
- Multi-user support.
- Authentication system.
- Database.
- Message editing.
- Complex tool inspectors.
- Terminal emulator.
- Full-screen code editor.
- Custom Markdown parser.
- Advanced themes.
- Plugin marketplace integration.

Avoid feature creep.

---

## 14. Engineering guidelines

1. Keep the implementation direct and readable.
2. Prefer native APIs over dependencies.
3. Avoid abstractions used only once.
4. Avoid unnecessary classes and interfaces.
5. Use TypeScript types where they improve correctness.
6. Reuse Pi's official APIs.
7. Do not duplicate Pi's internal agent logic.
8. Keep the browser protocol small and stable.
9. Handle errors without adding complex recovery systems.
10. Optimize for mobile use before desktop appearance.
11. Keep UI interactions predictable.
12. Prefer small, testable functions.
13. Avoid premature performance optimization.
14. Document any Pi API limitations discovered during implementation.
15. Do not silently add dependencies or major features.

---

## 15. Expected user workflow

```text
1. User starts Pi in the terminal.

2. User runs:
   /mirror

3. Pi displays:
   Mirror running at:
   http://192.168.1.50:8000

4. User opens the URL on their phone.

5. The current Pi conversation appears.

6. Pi continues working in the terminal.

7. The phone displays updates in real time.

8. User leaves their computer.

9. Pi asks a question or needs direction.

10. User taps the small chat + chevron control.

11. The reply composer expands.

12. User types a quick response.

13. User taps Send.

14. The message reaches the same Pi session.

15. The composer collapses.

16. The user continues monitoring.
```

---

## 16. Final development instruction

Build Pi Mirror v0.1 according to this specification.

The highest priorities are:

1. Correct integration with the active Pi session.
2. Reliable live monitoring.
3. Simple phone-based replies.
4. Comfortable mobile presentation.
5. Minimal dependencies and maintainable code.

Start by verifying the actual Pi extension API, then implement the smallest working vertical slice.

Do not begin by creating a large project structure, complex frontend architecture, or unnecessary abstractions.

Deliver a working, locally testable extension before considering additional features.

**Success means the user can open their phone, see what their existing Pi session is doing, send a quick reply when needed, and return to monitoring — with almost no interface overhead.**
