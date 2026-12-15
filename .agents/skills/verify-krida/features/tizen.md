# Samsung TV

The native test presses remote keys through the app's real code on this machine. Run the commands in
[its README](../../../../tizen-native/README.md) on a fresh QA session: the main run, `--slow` and `--pair`, then
`render.mjs`. On a new TV, check that the first screen offers QR and password sign-in without showing any
names. Both routes must stop on "Who’s watching?". Check Back, switching profiles, PIN entry and sign-out.
Run `--accounts` and `--accounts --pair` on the default QA app. Run `--pair` with fresh `--shared-viewers` QA data to check both account approval and the second personal profile's own QR code.

- Read `.artifacts/native/journeys.md`: presses and time per task, against budgets. A change that adds a press or a
  wait fails the run; decide whether the budget or the change is wrong.
- Read `.artifacts/native/slow.md` and look at the `slow-*.png` screens: what a person sees while a weak connection
  answers. Nothing should be blank or blocked by a message.
- Look at every PNG the renderer made, not only the ones you changed. They show layout and focus with this
  machine's fonts; motion, Samsung's type, the decoder and real Wi-Fi need the TV (the README lists what to check).
- After an install on the TV, `node scripts/logs.mjs --prod` shows what it reported: `native-error`, `native-frames`
  and `native-perf` rows with platform `tizen-native`.

Record the TV model, Tizen version and playback result for hardware tests.
