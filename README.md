# herdr-app-center

Centers the active terminal in a fixed-width column on wide screens in the [Herdr](https://herdr.dev) desktop app without cloning the shipped `main` layout.

Inspired by `BlackDogg101/tmux-center`. It makes no network requests and only reads `~/.config/herdr-app/center.json` if present, along with Herdr's focus, pane, terminal, and settings state, to manage a frameless dialog overlay.

## Requirements

The Herdr desktop app (`herdr-app`) 0.1.21 or later.

## Install

```bash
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

`herdr-app do mod.open:center`

Press `ctrl-space shift-z` (or run `herdr-app do center.toggle`) to center the focused terminal, and press it again to return to your normal pane layout.

## Commands

Every command is available from `keys.json`, `herdr-app do`, and the Command Palette (`ctrl-shift-p`):

| Command | Action |
| --- | --- |
| `center.toggle` | Toggle centering for the focused terminal |
| `center.off` | Uncenter the active terminal |
| `center.wider` | Increase centered width by `stepColumns` (or `stepWidthPx` with explicit `widthPx`) |
| `center.narrower` | Decrease centered width by `stepColumns` (or `stepWidthPx` with explicit `widthPx`) |
| `center.reset` | Reset centered width to the value in `center.json` (or default `132` columns) |
| `center.auto` | Toggle automatic centering for single-pane tabs |

## Configuration

Create `~/.config/herdr-app/center.json` (or `$HERDR_APP_HOME/center.json`; copy from [center.example.json](center.example.json)). All fields are optional, and invalid or unknown values fall back safely to defaults:

```json
{
  "columns": 132,
  "widthPx": null,
  "autoCenter": false,
  "stepColumns": 10,
  "stepWidthPx": 80
}
```

| Field | Default | Range | Description |
| --- | --- | --- | --- |
| `columns` | `132` | `40..300` | Target width in terminal columns, converted to unzoomed logical pixels from `settings().font_size`, `settings().terminal_cell_width`, and `settings().terminal_padding[0]` |
| `widthPx` | `null` | `320..4000` | Optional explicit unzoomed pixel width that overrides `columns` |
| `autoCenter` | `false` | boolean | Automatically center lone terminal panes; uncentering opts that tab out until you switch tabs |
| `stepColumns` | `10` | `1..100` | Column increment used by `center.wider` and `center.narrower` |
| `stepWidthPx` | `80` | `10..500` | Pixel increment used by `center.wider` and `center.narrower` when `widthPx` is set |

### Precedence and Live Reload

Settings resolve in this order, from lowest to highest priority:

1. Built-in defaults (`132` columns, `stepColumns: 10`, `stepWidthPx: 80`, `widthPx: null`, `autoCenter: false`)
2. Declarative user config in `~/.config/herdr-app/center.json` (or `$HERDR_APP_HOME/center.json`)
3. Interactive overrides saved to Herdr's shared store under `center.config` (`~/.config/herdr-app/shared.json`) when you run `center.wider`, `center.narrower`, or `center.auto`

The mod re-reads `center.json` on startup and before every command, so edits take effect on the next `center.toggle` or `center.reset` without restarting `herdr-app`. Running `center.reset` clears interactive width overrides and returns to the width configured in `center.json` (or `132` columns if unset).

## Tests

Run `npm test` to execute the unit test suite.

[RECIPE.md](RECIPE.md) describes the mod internals and `herdr-app` overlay behavior in full.
