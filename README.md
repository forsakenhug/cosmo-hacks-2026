
# Cue Relay

A small team rehearses a presentation asynchronously. Each person practices only their own lines, starts from the previous line as a cue, and checks how much they can say from memory. The group leader sees progress, not recordings.

A new Cosmo Hacks 2026 prototype. No CueHuddle or MinuteTrace source is included. There is no external AI service or transcription feature.

## Run locally

Requires Node.js 22 or newer. No dependencies, accounts, or keys.

~~~sh
npm start
npm test
~~~

Open http://127.0.0.1:4173 and choose **Usar roteiro de exemplo**, or paste a script with one **Speaker: line** per line. Create the room, copy the invitation, and open it in another browser or private window to join as a speaker. Use the complete invite fragment; the code that gives organizer access is separate from the invite.

1. Read the cue and attempt the line out loud.
2. Reveal the line, then select **Lembrei** or **Repetir depois**. Repeats are added to the end of the queue.
3. Watch the leader dashboard update. Its mastery counter and first-attempt count are separate.

The default server is loopback-only. The same process can serve multiple browser sessions, but a link using 127.0.0.1 cannot work on another device. For a hosted pilot, use an authorized HTTPS host with appropriate traffic limits. The server uses in-memory rooms: no persistence across server restarts, no account recovery, and no join after closing or 24 hours. A participant's private tab session is required to resume an occupied role; for this prototype a leader can create a fresh room if a participant loses that session.

## Privacy and validation

Use fictional scripts and roles for demonstrations. The app does not request names, email addresses, or microphone permissions. Invites are shareable access links; anyone holding one can claim an unoccupied role. No student data, recordings, credentials, or production environment are included. The app measures self-reported recall, not speaking quality.

Development assistance: AI helped draft implementation and tests. The runtime does not call AI. The first demo still needs a genuine pilot, a production hosting decision, and checks on physical iOS and Android devices.

## Browser smoke test

Optional: with Playwright available (or set PLAYWRIGHT_MODULE to its absolute
index.mjs path) and Microsoft Edge installed, run:

~~~sh
node tests/browser-smoke.mjs
~~~

Uses independent browser contexts for the leader and a simulated 360 px
guest. Covers invitation, hidden answer, reveal focus, retry, reload,
progress, and room closure. This is not a physical iOS or Android run.
