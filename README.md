# herdr-app-center

Centers the active terminal in a fixed-width column on wide screens in the [Herdr](https://herdr.dev) desktop app without cloning the shipped `main` layout.

Inspired by `BlackDogg101/tmux-center`. It makes no network requests and reads no files; it only reads Herdr's focus, pane, terminal, and settings state and manages a frameless dialog overlay.

## Requirements

The Herdr desktop app (`herdr-app`) 0.1.21 or later.

## Install

```sh
git clone https://github.com/joaoptpsa/herdr-app-center.git
mkdir -p ~/.config/herdr-app/mods
cp -r herdr-app-center/mods/center ~/.config/herdr-app/mods/
herdr-app check ~/.config/herdr-app/mods/center
```

When `HERDR_APP_HOME` is set, use `$HERDR_APP_HOME` in place of `~/.config/herdr-app`.

Add the bindings from `keys.json` to the `global` object in `~/.config/herdr-app/keys.json`:

```json
"ctrl-space shift-z": "center.toggle",
"ctrl-space shift-right": "center.wider",
"ctrl-space shift-left": "center.narrower",
"ctrl-space shift-r": "center.reset",
"ctrl-space shift-a": "center.auto"
```

Because `center` runs in an invisible kept window, open it once while `herdr-app` is running (the app reopens it on future starts):

```sh
herdr-app do mod.open:center
```

Press `ctrl-space shift-z` (or run `herdr-app do center.toggle`) to center the focused terminal, and press it again to return to your normal pane layout.

## Commands

Every command is available from `keys.json`, `herdr-app do`, and the Command Palette (`ctrl-shift-p`):

| Command | Action |
| --- | --- |
| `center.toggle` | Toggle centering for the focused terminal |
| `center.off` | Uncenter the active terminal |
| `center.wider` | Increase centered width by 10 columns (or 80 px with explicit `widthPx`) |
| `center.narrower` | Decrease centered width by 10 columns (or 80 px with explicit `widthPx`) |
| `center.reset` | Reset centered width to the default 103 columns |
| `center.auto` | Toggle automatic centering for single-pane tabs |

## Configuration

Settings persist in Herdr's shared store under `center.config` (`~/.config/herdr-app/shared.json`):

```json
{
  "columns": 103,
  "widthPx": null,
  "autoCenter": false
}
```

- `columns`: target width in terminal columns (default `103`, clamped to `40..300`), converted to unzoomed logical pixels from `settings().font_size`, `settings().terminal_cell_width`, and `settings().terminal_padding[0]`.
- `widthPx`: optional explicit unzoomed pixel width (`320..4000`) that overrides `columns`.
- `autoCenter`: when `true`, automatically centers lone terminal panes; uncentering a tab opts that tab out until you switch tabs.

## Tests

```sh
npm test
```

`RECIPE.md` describes the mod internals and `herdr-app` overlay behavior in full.
