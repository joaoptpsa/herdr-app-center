# Center

An invisible background mod for the Herdr desktop app that centers the active terminal in a
fixed-width column on wide screens, without cloning or editing the shipped `main` layout.

## What you see

- Nothing while inactive: the controller runs in a 1×1 px frameless window (`frame: "none"`)
  marked `keep: true` so `herdr-app` reopens it across restarts.
- Pressing `ctrl-space shift-z` (or choosing **Toggle Center** in the Command Palette) opens a
  frameless full-window dialog overlay (`width: 1`, `height: 1`, `frame: "none"`, `modal: true`)
  that displays the active terminal centered between two equal-weight spacers over the theme's
  `background` color.
- Keyboard focus moves immediately into the centered terminal with no click required, `Escape`
  stays with the terminal program, and pressing `ctrl-space shift-z` again closes the overlay and
  restores focus to the underlying pane.

## How it behaves

- `mods/center/logic.js` owns all width math, overlay spec construction, and state transitions in
  a pure `CenterController` class with no GPUI or `herdr` imports.
- Width defaults to `103` columns and converts to unzoomed logical pixels using
  `settings().font_size`, `settings().terminal_cell_width`, and `settings().terminal_padding[0]`
  so app zoom scales text, padding, and column width together. An explicit `widthPx` in
  `shared("center.config")` overrides the column calculation.
- A 1 px invisible sentinel strip at the top of the overlay measures the live window width via
  `on_size_change` (debounced after the first paint) and reports external overlay closure from its
  `close()` lifecycle hook via `shared("center.runtime")`.
- When the available unzoomed width is less than or equal to the target width, the overlay uses a
  full-width flexible terminal block (`weight: 1`) instead of fixed pixels to prevent horizontal
  clipping.
- On every live `render()`, the controller reconciles against `focused()`, `panes()`,
  `terminals()`, `settings()`, and `shared()`:
  - Switching tabs or spaces closes the stale overlay cleanly.
  - Exiting the centered terminal or closing the overlay externally clears tracked state.
  - With `autoCenter` enabled (`center.auto`), single-pane tabs center automatically; manually
    uncentering opts that tab out until you switch tabs, and splitting a lone pane exits
    auto-center cleanly.
- `close()` uncenters any open overlay if the mod reloads or closes. All side effects are guarded
  with `checking()` so `herdr-app check` stays side-effect-free.

## Built from

- One mod folder, `mods/center/` (`mod.json`, `main.js`, `logic.js`). No layout changes.
- `mod.json`: `place: "none"`, `title: "Center"`, kept 1×1 frameless window overlay, plus
  `palette` entries for `center.toggle`, `center.wider`, `center.narrower`, `center.reset`, and
  `center.auto`.
- `keys.json`: binds `ctrl-space shift-z`, `ctrl-space shift-right`, `ctrl-space shift-left`,
  `ctrl-space shift-r`, and `ctrl-space shift-a` in `global`.
- `herdr` APIs: `checking()`, `closeOverlay()`, `focused()`, `nextCommand()`, `openOverlay()`,
  `panes()`, `props()`, `setShared()`, `settings()`, `shared()`, `terminals()`, `theme()`.

## Why dialog overlay instead of `layout.set` padding

In `herdr-app 0.1.21`, `layout.set` rejects `terminal_padding` updates on shipped layouts like
`main` (`src/window.rs:4101-4108` and `src/layout_sync.rs:265-289`). In contrast, `openOverlay`
with `kind: "dialog"` and a `layout` containing `{ terminal }` immediately focuses that terminal
(`src/window.rs:4628, 4668-4674`), leaves `Escape` with the terminal (`src/window.rs:5784`),
keeps global `keys.json` commands routing to kept window mods (`src/window.rs:1588-1595, 6578`,
`src/terminal.rs:3385-3395`, `src/mods.rs:1022-1035`), auto-closes on terminal exit
(`src/window.rs:2899-2901`), and restores focus on `closeOverlay` (`src/window.rs:4743-4745,
2034-2058`).

## Watch out

- The kept window must be opened once while `herdr-app` is running (`herdr-app do mod.open:center`);
  `herdr-app` then reopens it on subsequent starts via `windows.json`.
- While centered, the full-window dialog covers the app chrome (sidebar and tab bar) in zen-mode
  style; global keybindings (`tab.next`, `space.next`, `center.toggle`, `app.palette`) remain
  active.

## Done when

- `herdr-app check ~/.config/herdr-app/mods/center` passes with zero errors.
- `npm test` passes all unit tests.
- With the kept window open, `herdr-app do center.toggle` (or `ctrl-space shift-z`) centers the
  active terminal with immediate keyboard focus and toggles cleanly back on a second press.
