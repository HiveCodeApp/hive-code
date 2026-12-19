# Agent Arcade

Open the gamepad in the top bar to browse the games. Select a tile or search by title and press Enter when one result remains. **All games** returns to your search. Reopening the arcade shows the full grid. Each enabled game keeps its session in memory until you reload, change projects, restart or revoke it. All games work in **Try the local demo**.

## Ways to play

- Choose **Expand game** for a larger view and **Fit to window** to return. Press F11 for fullscreen when your browser supports it. F11, Escape or **Exit fullscreen** leaves it.
- Choose **Dock activity** to set the board aside and keep a compact status above your conversation. The game stops rendering. Click the game name to resume the same board or click a thread notice to open the conversation. The X removes the indicator.
- On the desktop, choose **Pop out Arcade** from the gallery. The gamepad then brings that window forward. The detached player has a private, temporary session. Closing it discards its progress and settings. It does not overwrite your inline game. Changing projects, hiding Hive in the tray or quitting also closes the window.
- Aim Relay captures the mouse during drills. Press **P** or **Esc** to pause and release it. Switching windows or finishing a drill also releases it.
- Choose **Manage extensions** in the gallery or **Settings → Extensions** to change which games appear. Turning a game off revokes its access and ends its current session. [Local packages](extensions.md) can add new boards.

## Honey Hop

Guide the wind-up bee through an endless orchard. Tap, click or press **Space** to hop forward. Swipe or use **WASD** or the **arrow keys** to move one square in any direction. Press **P** to pause or resume.

Wait for gaps between fruit carts, ride lily pads across streams and watch for the sprinklers’ orange warning. Collect three nectar drops to block one cart or spray. The shield won’t save you from the water or a pad drifting past the edge.

Your score is the farthest row you’ve reached. You can backtrack up to three rows. As you go, carts and pads move faster, crossings get wider and the sprinklers fire more often. Tap or press **Space** after a loss to try a fresh course. The main window saves your best score locally.

## Emberwing

Tap, click or press **Space** to lift the phoenix. Coast down between flaps. Each gate you clear earns a point and speeds up the canyon. The gaps narrow and gates start drifting at gate five. Hit a crystal or either edge of the canyon and the flight ends. Press **P** to pause or resume. Your best score lasts for the arcade session.

## Aim Relay

Start with **Grid Rush** or open **View all** for 24 drills. Pick **Challenge code** to play the same mix of settings and seed as a friend. Under **Playlists**, try the daily run, follow a circuit or build a custom sequence. Use the sliders beside **Start run** to edit a drill. Choose **Race against** for a live score difference against a simulated pace or your personal best.

- Click targets to score. In tracking and charge drills hold the primary button. On a touchscreen tap or drag over the targets.
- **Space** starts a run. **P** pauses, **R** restarts and leaving the game pauses it. In replay use **Space** to freeze, **← / →** to seek, **↑ / ↓** to change speed and **Esc** to return.
- **Esc** or **P** pauses a run and releases the mouse. If capture fails or the game loses focus, choose **Resume** to try again.
- Open **Aim settings** to adjust the crosshair and input. Match the target game's **cm / 360°** and **FOV** first. Choose horizontal, vertical, or horizontal at the game's reference aspect ratio (4:3 or 16:9). For a fixed cursor view Hive may widen the view to fit the drill. Off-screen target arrows are off by default. **Test aim** runs a repeatable 10-second Grid Rush trial without saving a score or replacing your replay. Press **P** or **Esc** to return early. Choose **Apply** to save your changes.
- With raw camera input, choose **Calibrate 10 cm**. Move horizontally 10 cm in one direction, even if the camera reaches its limit. Press **P** and accept the estimated Hive DPI to preserve your target distance. Adjusted input cannot measure hardware DPI.
- Enter a game name and choose **Save profile** to store its aim settings locally. Saving again under the same name updates it. Load a profile and choose **Apply** to use it. To experiment with a faster sensitivity, save it under a different name.
- To match Valorant, choose **Valorant** under **Sensitivity scale**. Enter your in-game **Sensitivity** and **Mouse DPI**. Leave **Hive DPI** blank unless your mouse changes DPI outside Valorant. On Windows, leave **Raw mouse input** on and choose **Apply**. In a browser, leave **Direct cursor** off to turn the camera.
- **Carbon Grid** is the default arena. It skips scenic image loading and WebGL. Use the arena picker to change it. Saved drill overrides and challenge codes retain their own arenas.
- In **Settings**, enter your mouse's hardware DPI. Choose a sensitivity scale and type your usual unzoomed sensitivity, or enter the distance you want for a full turn in **cm / 360°**. Changing scales preserves your rotation. For example, at 800 DPI, Valorant 0.4, CS2 1.2727 and The Finals 28 each give about 40.82 cm per turn.
- DPI helps calculate physical distance. Changing it here does not reprogram your mouse. If you double your hardware DPI, halve sensitivity to keep the same distance. Browser pointer acceleration can affect the estimate when raw input is unavailable. Camera turns stop at the edges of the drill area. Turn off raw input on Windows or enable **Direct cursor** in a browser to move a reticle across a fixed view. This mode uses system mouse movement and keeps the reticle inside the game.
- **Apply** stays at the bottom of the panel while you have unsaved changes. You can also adjust the field of view, reticle and frame limit.
- **Progress** keeps up to 500 recent results in this browser. Only the latest replay stays in memory. **Rankings** compares a result with 999 simulated scores for the selected drill and settings. The scoring guide explains the estimates. All play and ranking calculations run locally.

## Rush League

Choose basketball or football and press Play. Move between lanes with Left and Right, jump with Space and slide with Down. Watch for timed sports moves. Press P to pause and adjust graphics quality. Docking keeps a paused run in browsers with state-preserving DOM moves. Other browsers keep the coins and high score when leaving a run.

Rush League requires WebGL 2 and has its own sound controls. Use the main window to keep progress between sessions.

## Rooftop Rhythm

Choose **Peach Soda** (96 BPM), **Night Bus** (120 BPM) or **Star Chaser** (148 BPM). The play icon beside each song previews a phrase. Choose Easy, Normal or Hard and start. Each track has an original arrangement and an animated scene generated locally. No streaming account or media download is needed.

After the four-beat count, press **← ↓ ↑ →** as each arrow meets its outline. On a touch screen, tap anywhere in the matching lane. The arrow briefly stays where you hit it. Each lane shows its own grade and the side display gives the latest timing in milliseconds. An early hit lands above the outline and a late hit below.

**Hold a ribbon** from the arrow through the striped tail. Keep the key or finger down while you tap other lanes. If two arrows line up together, press both. Easy introduces short holds in the original tracks. Normal and Hard add other notes during the hold.

A Perfect hit within 60 ms earns 1,000 points. Great and Good hits within 110 and 170 ms earn 750 and 500 points. A hold takes its grade from the first press and earns its points automatically when the tail reaches the line. Releasing early counts as one miss and breaks the combo. Stray presses cost up to 250 points. Only completed runs can set a best score for the song and difficulty.

Press **P** or choose **Pause** for a break. Switching windows, docking or losing the host connection pauses playback. Resuming replays a short lead-in and keeps previously judged notes. For a hold in progress, press the indicated key again during the count-in. The camera icon hides the background video while the music continues. Reduced motion starts with the background off.

### Add a local music video

1. Choose **My videos → Add files**. Select a playable MP4 or WebM you have permission to use, 5 seconds to 10 minutes long, up to 250 MiB. You can select a matching JSON rhythm map in the same file picker.
2. With a video alone, Hive estimates the tempo and first beat from the audio on this device. Check the estimate in the preview. You can enter both values or play the clip and tap **Tap** on at least three beats. A steady beat grid works best for songs with a fixed tempo. For changes in tempo or long rests, use a timed map.
3. Choose **Save video**, select a difficulty and start. The game follows the video playhead, including while it buffers. To refine an existing video, choose its sliders icon and **Load map**. Saving a timing change resets that video's scores.

Hive stores a copy with its timing in the current browser or desktop profile. It stays out of your project, chats and backups. Keep the originals. Clearing site data or closing the temporary pop-out can remove the copy. Use the inline player for a persistent library. To remove a saved copy and its scores, choose the sliders icon, the trash icon and **Confirm removal**. Your original files stay on disk.

### Ask a connected agent to prepare the files

1. In **My videos → Ask an agent**, paste a public HTTPS link without credentials or private parameters. Review the proposed instructions. The game does not fetch the link.
2. Choose **Open draft** in the inline player. Select a connected local agent with access to the files and the necessary tools, review its permissions and send when ready. The draft starts with **Keep here**. If a new-chat draft is already occupied, or you use the pop-out, choose **Copy instructions** and paste into a fresh chat. The local demo can play songs but cannot perform the download.
3. Keep the request’s opening line and unique folder line intact. The agent analyzes the audio, prepares all three difficulties and checks the chart against the final video. It saves `song.webm` or `song.mp4` in the specified folder under `~/Downloads/Hive Rhythm/` and publishes `song.rhythm.json` last. On Windows, `~` means the user profile folder. The agent may need permission to write there.
4. When the local chat finishes, Hive checks the map against the video duration and saves both together. You can leave the Arcade closed. A chat notice tells you when the song is ready in **Rooftop Rhythm → My videos**. Reloading Hive in the same profile resumes pending requests for up to seven days. If the agent needs clarification or has to correct a file, reply in the same chat.

Automatic import runs in the main window of the Hive instance where you sent the task. It reads only regular files with those names for that request. Hive ignores paths in replies and leaves the original files in place. For another machine, an external agent, a different output folder or a temporary pop-out, use **My videos → Add files** and select both files together. You can preview the pair and check the step counts before saving.

YouTube watch links identify a recording. The agent needs a separate creator-authorized download or a file you supply. Hive does not extract streams or put gameplay over the embedded player. See the [YouTube API policies](https://developers.google.com/youtube/terms/developer-policies) and [player requirements](https://developers.google.com/youtube/terms/required-minimum-functionality#overlays-and-frames). The [Spotify Developer Policy](https://developer.spotify.com/policy) rules out using Spotify playback in a game.

### Timing file

Save a UTF-8 file such as `Orbit.rhythm.json` alongside `Orbit.webm`. In this example, hold Left from 0.5 to 1.5 seconds. Normal adds an Up tap halfway through. Hard also asks for Right as the hold starts.

```json
{
  "format": "hive-rhythm-v1",
  "title": "Orbit",
  "bpm": 120,
  "notes": [[500, "L", 1, 1000], [500, "R", 3], [1000, "U", 2], [2000, "D", 1]]
}
```

Each tap gives integer milliseconds from the beginning of the final video, an arrow (`L`, `D`, `U` or `R`) and the minimum level. Append an optional fourth integer for a hold’s **duration** in milliseconds, at least 300. Existing three-value steps still play as taps. Level 1 plays on all difficulties, 2 on Normal and Hard, 3 on Hard only.

Use 60–200 BPM for the count-in and scroll speed. Absolute note times can follow tempo changes. Start at or after zero, sort by start time and leave at least 150 ms between distinct start times. Simultaneous steps use different arrows. Leave at least 150 ms after a tap or the end of a hold before reusing that arrow, and 250 ms after the final tap or tail. Include at least two level 1 steps and at most 4,096 steps total. Use only the fields shown, with an optional single-line title up to 100 characters. The map limit is 256 KiB.

## Floe Fox

Guide the fire fox to the lighthouse. Ice melts behind you. There’s no timer. Choose a mode on the title screen with a click, a tap or the left and right arrow keys. Each mode has its own 24 stages across four seas and saves scores, stars and unlocks separately. Existing progress stays in **Classic**. To switch modes during a run, pause and choose **Main menu**.

- **Classic** moves one tile per key press or swipe. Water blocks the way back. Hold a key to keep hopping, or tap an ice tile in the same row or column to travel to it.
- **Slide** carries you straight ahead until you bump into a solid snowflake block or reach the lighthouse. Look ahead before you move. Without a block to stop you, you’ll fall off the edge, into melted ice or through a gap in a bridge. **Undo** puts you back where you started the slide.
- You can tap a tile in the same row or column to choose a slide direction. The fox glides past junctions, picks up stars and suns along the way, and keeps its direction through portals. You can queue one turn during a slide.
- Use the arrow keys, WASD, a swipe or the on-screen arrows. **Undo** (Z or Backspace) restores one Classic step or a whole slide. **Hint** (H) shows the next move on a perfect route. Gold diamonds mark the path of a slide and a gold outline marks the landing. **Retry** (R) restarts the stage. Press P to pause and see the guide.
- Blue ice takes two crossings to melt. Collect the sun to raise the gold bridge. Purple portals carry you to their twin and work once per pair.
- Reaching the lighthouse unlocks the next stage. Earn 250 points for the finish, 10 per melted layer, 500 for the star and 1,000 for melting every layer. A perfect trail includes the star. **Stage select** lets you revisit unlocked puzzles. Only your best finish per stage counts toward the local total.

## Vault Tanks

Open the gamepad and choose **Vault Tanks**. Each of four vaults has five tabletop missions. Clear every rival to advance. You start with three lives. A single hit knocks out a tank, even from its own returning shot. On a retry, rivals you knocked out and blocks you broke stay gone. Collect the gold coin in three different missions to earn an extra life. The coins are local game pieces with no cash value or wallet connection.

| Controls | Drive | Aim | Fire | Drop mine |
| --- | --- | --- | --- | --- |
| Blue tank | WASD | Mouse | Click or hold | Space or right-click |
| Keyboard alone or purple tank | Arrows | J and L | K | I |
| Standard controller | Left stick | Right stick | RT or A | LT or B |
| Touch | Drag the stick | Tap the board | Tap or hold | Tap Mine |

Select **Two players** to share one device. Blue uses the mouse and WASD. Purple uses the keyboard controls or a connected controller. With two controllers, the first controls blue. You share lives and coins and can hit each other. A knocked-out partner returns in the next mission. You only lose a life when both tanks are out.

- Each tank you control can have five shots and two mines on the board. Your shots cross five blocks per second and bounce once. The dots show your aim and the gold dots preview a bank near a wall. Shoot an incoming shot to cancel it. Shots cross pits, but tanks have to go around.
- Mines break speckled cork blocks. They go off after ten seconds, when hit by a shot, or shortly after a tank approaches. Move clear of the warning circle.
- Score 100 for a direct hit, 200 for a bank shot and 300 for a mine knockout. In two-player runs you share a score and can compare knockout counts at the end.
- Press **P** or select **Pause**. **End run** returns to the title screen. Use the arrows there to start at any mission you reached. Hive saves unlocked missions and separate solo and two-player best scores on this device when storage is available.

Watch the trails. Ordinary shots leave a row of smoke puffs. A flash warns you before a faster shot, then a colored flame follows it. An X on the wood marks a knockout.

| First mission | Rival | What to watch for |
| --- | --- | --- |
| 1 | Red guard | Holds its position and fires one ordinary shot at a time. |
| 2 | Orange rover | Moves around cover while trading shots. |
| 5 | Yellow miner | Leaves mines as it moves and still fires ordinary shots. |
| 6 | Pink sprinter | Fires fast darts that stop at the first wall. |
| 9 | Green banker | Banks fast shots around cover. Its shots can bounce twice. |
| 13 | White phantom | Fades out between shots. Pale tracks give away its position. |
| 15 | Charcoal ace | Fires fast darts and drops mines when it gets close. |

## Pulse Pairs

Enable **Pulse Pairs** under **Settings → Extensions → Games**. Flip two cards to look for identical symbols. A match stays visible. A mismatch turns back over after a short pause, even while a thread needs your input. Use touch, click, or the arrow keys and Enter. Match all six pairs in as few moves as possible. **Shuffle** starts a new deal and resets your score. The optional [Constellations](../examples/extensions/constellations.json) package has four pairs and requests no activity access.

When activity access is on, the stars beside the board reflect the current agent’s color and up to eight active turns. They fade as work finishes. The board and score are independent of agent activity.

## Lock Shift

Click or tap the dial or press Space to start. Tap when the red hand reaches the target. Both modes count down from 100 in the center of the dial. The hand speeds up with each hit. Reach zero to win.

- **Classic** has one yellow dot. Each hit reverses the hand. The rim changes color at 90, 72 and 40 locks left. An early tap or a missed dot ends the round.
- **Sequences** starts with one numbered dot. Every 14 hits the rim changes color and the next group grows by one dot. The five-dot stage starts after 56 hits and lasts until you win. Groups can be shorter at the end of a stage. Hit the numbers in order. Only the next target is yellow. If you see 1, 3, 2, 4 along the sweep, hit 1, pass 3 and hit 2. The hand reverses to reach 3, then reverses again for 4. Tapping a number out of order ends the round.

Press P or select Pause to take a break. Switching games or leaving the window also pauses a run. Resume repeats the current sweep with the same target and count. Choose a different mode between rounds or while paused to start fresh.

## Agent Roll

Tilt the floating course to guide the robot through the green gate before the clock runs out. The camera sweeps in and follows the ball into turns. Tilt to skip the opening sweep. The map shows the whole course, with your position in white and the goal in green. Up always moves toward the top of the map, even on a switchback.

- **Keyboard** — Tilt with WASD or the arrows. Release to coast. Tilt the other way to counter momentum, or hold Space to brake. Press P to pause.
- **Touch or mouse** — Drag from where you press. A small drag gives a gentle tilt. Return to the starting point and hold to brake.
- **Standard gamepad** — Use the left stick and brake with the bottom face button.

Agent Roll opens on **Sky Terrace**. Select the course name before rolling, while paused or after a finish to browse all 32 courses. Filter by group and select a 3D preview to start a fresh attempt. Escape closes the gallery and keeps your current run. **Next course** advances in order after a finish.

- **Classic (1–6)** introduces banked turns, branching routes and moving bridges.
- **Precision drops (7–14)** uses exposed paths one or two tiles across. On Orbit Drop and Clock Tower, roll around either side of the ring and leave the far rim. Follow the gems to a white arrow, slow to a crawl and roll off toward the gold ring below. Brake as you land before turning. The camera rises at the lip, follows you down and fades out the floors overhead. Clock Tower descends 25 metres in five drops.
- **Speedway (15–20)** adds sweeping bends, drops and ramp jumps. Roll forward onto the yellow arrows without braking to boost. Aim before takeoff. Once airborne, the ball follows its launch velocity and gravity until it lands.
- **Glacier (21–26)** marks ice with snowflakes and cyan on the map. Entering ice cuts speed by 28%. The ball then coasts farther and responds less to steering and braking. Start turns early.
- **Hazards (27–32)** marks dangerous tiles with red Xs. Rolling or landing on one costs a fall and restarts the course. Follow the gems for a safe line.

On Cold Start, ease off before the first turn and roll right across the wide platform. Later stages add alternative routes, ramps, narrow switchbacks and orange bridges that carry you sideways. Falling resets only the current stage. The timer waits for the first tilt. Collecting gems is optional and has no effect on account usage. The trophy shows your fastest finish to the millisecond. The gem beside it shows how many coins you collected on that run. A tied time keeps the higher count. Records are local to this device when storage is available. Older records show a dash for the missing count until you match or beat that time.

Gravity pulls less strongly when you roll off a flat ledge. Your horizontal speed carries through the drop, even if you brake. Slow down before leaving the edge and brake on touchdown. Banked curves pull the ball toward their low center. On a moving bridge you can stop and ride sideways, then roll forward or backward onto a fixed landing at any point in the swing. The exposed sides are still open.

Agent Roll uses WebGL 2. Hovering over its tile or focusing it with the keyboard prepares a small offscreen frame when the host has capacity. The opening camera uses the selected frame rate, then slows to 30 fps while waiting for input. The frame control caps rendering at 30 or 60 fps. Heavy CPU load or low available memory lowers the cap to 20. Reduced motion disables scenery motion and visual tilt while keeping the same controls and moving platforms.

## Sound

The speaker and 0–100% volume slider control games using the shared audio system. Pulse Pairs is silent. The initial level is 30%. Click the speaker to mute or restore your level. When local storage is available, the setting survives a reload. Arrow keys adjust the focused slider. Select the course again to steer with arrows.

The browser synthesizes sounds locally. In Floe Fox, the fox plays a melody as it moves. Thick ice, stars, portals, bumps and splashes have distinct sounds. In Agent Roll, wind rushes in at 36 km/h and grows louder with speed. During jumps the rolling sound drops out and the wind continues. Crossing the finish gate plays a chime before the victory tune. Collecting gems, braking and connecting circuit nodes each have their own cue. In Lock Shift a quiet synth loop plays during a run. Each hit adds a snap and a chime that rises in pitch as the locks open. Pausing, changing games or reviewing a request stops active sounds.

## Signal Link

Rotate a tile a quarter turn by clicking or tapping it, or focus it and press Enter or Space. Connect matching ends to light every node from the robot in the top left. Reset repeats the same puzzle. The next networks grow from 4 × 4 to 6 × 6. There is no timer.

## Working alongside an agent

The arcade shows the active count and work mode, preferring the selected running thread. The robot and powered circuit reflect the provider, with mint for Codex, coral for Claude and gold for the demo. Active agents add lights to the skyline.

When a turn finishes during play, **Thread finished** appears in the header. **Waiting for you** takes priority when a thread needs approval or a persistent goal needs input. Keep playing or click the notice to open the thread. Clicking never answers a request. The dock and desktop pop-out show the same notices.

For multiple approvals, Hive shows the selected thread first, followed by its group and then the oldest other request. You can answer in Hive or from a paired device. If the desktop pop-out brings you back to an open editor, Hive waits for you to close it before switching chats. You can still review an approval above the editor.

A lost connection still pauses play, including when the pop-out stops hearing from the main window. Agent Roll resumes a moving ball with a countdown.

Only the selected game mounts. The host passes a provider palette, work mode, active count, frame budget flag and pause signal. Prompts, code, paths, identities and approval actions stay outside those props. All executable implementations ship with Hive. Local JSON packages configure a built-in worker. They cannot add JavaScript, native renderers or new approvals. See the [runtime boundary](extensions.md#runtime-boundary).

## Verification

After building, run `pnpm exec tsx tests/rush-browser.ts --league` to exercise both sports, pause and dock recovery.

Run `pnpm exec tsx --test --test-concurrency=2 tests/rooftop-rhythm.test.ts tests/rhythm-import.test.ts` for rendering, timing, holds, scoring, maps and import permissions. After `pnpm build`, run `pnpm exec tsx tests/rush-browser.ts --rhythm` for keyboard and touch chords, hit positions, motion, audio, local video storage, map changes, drafts and automatic import across a reload. A scripted provider saves a generated test clip and chart in a disposable home. No live account is used.

Run `pnpm exec tsx --test --test-concurrency=2 tests/rush.test.ts tests/aim.test.ts` for keyboard routes, ledge flight, falls, personal records, gate misses, timeouts, circuits, lock timing, Aim Relay mouse movement and the activity boundary. After `pnpm build`, run `pnpm exec tsx tests/rush-browser.ts` with Playwright Chromium installed to exercise the local demo, search, all 32 course previews, switching, lock sweeps, puzzle completion, touch controls and approval handling.

Run `pnpm exec tsx tests/rush-browser.ts --aim` after building to check the library, challenge codes, aiming, pause, docking, results, replay and simulated standings.

Run `pnpm exec tsx tests/rush-browser.ts --pointer` to exercise mouse capture, release and sensitivity through the simulated Windows bridge.

Run `pnpm exec tsx --test tests/floe-fox.test.ts` for perfect routes across all 48 stages, special tiles, undo and saved scores. After `pnpm build`, run `pnpm exec tsx tests/rush-browser.ts --floe` for switching modes, melting ice, collisions, falls, the final stage, touch, thread notices and reduced motion.

Run `pnpm exec tsx --test tests/vault-tanks.test.ts` for Vault Tanks routes, ricochets, scoring, retries, coins and co-op. After `pnpm build`, run `pnpm exec tsx tests/rush-browser.ts --vault` for the gallery, local multiplayer, transitions, uninterrupted play during approval requests, docking, portrait touch controls, reduced motion and replay.

See [Extensions and Arcade verification](verification.md#extensions-and-arcade) for worker failure, package updates, sharing, pop-out recovery, the activity dock and Pulse Pairs.
