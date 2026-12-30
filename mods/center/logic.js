// Copyright 2026 João Sá.
// SPDX-License-Identifier: MIT

/**
 * @fileoverview Pure geometry, configuration, and state-machine logic for the
 * `herdr-app-center` desktop mod. Separated from `main.js` so every behavior
 * is testable without GPUI or the Herdr runtime.
 */

/** Shared-store key for persisted user configuration. */
export const CONFIG_SHARED_KEY = 'center.config';

/** Shared-store key for live sentinel-to-controller coordination. */
export const RUNTIME_SHARED_KEY = 'center.runtime';

/** Default centered terminal width in columns (matching tmux-center). */
export const DEFAULT_COLUMNS = 103;

/** Minimum allowed column width. */
export const MIN_COLUMNS = 40;

/** Maximum allowed column width. */
export const MAX_COLUMNS = 300;

/** Column step applied by `center.wider` and `center.narrower`. */
export const STEP_COLUMNS = 10;

/** Minimum allowed explicit pixel width at zoom 1. */
export const MIN_WIDTH_PX = 320;

/** Maximum allowed explicit pixel width at zoom 1. */
export const MAX_WIDTH_PX = 4000;

/** Pixel step applied when an explicit `widthPx` override is active. */
export const STEP_WIDTH_PX = 80;

/** Fallback terminal font size in logical px at zoom 1. */
export const DEFAULT_FONT_SIZE = 14;

/** Fallback terminal cell-width multiplier. */
export const DEFAULT_CELL_WIDTH_MULTIPLIER = 1;

/** Fallback horizontal terminal padding in logical px at zoom 1. */
export const DEFAULT_HORIZONTAL_PADDING = 10;

/** Monospace advance-to-em ratio for JetBrains Mono and Geist Mono. */
export const MONOSPACE_CELL_ASPECT = 0.6;

/** Minimum viewport width delta (px) before sentinel writes a resize update. */
export const VIEWPORT_CHANGE_THRESHOLD_PX = 8;

/** Debounce interval (ms) for subsequent viewport resize updates. */
export const RESIZE_DEBOUNCE_MS = 120;

/** Terminal states that mean the process has exited. */
const ENDED_TERMINAL_STATES = new Set(['exited', 'killed', 'finished']);

/**
 * Clamps a numeric value to an inclusive range.
 * @param {number} value
 * @param {number} minValue
 * @param {number} maxValue
 * @return {number}
 */
function clampNumber(value, minValue, maxValue) {
  return Math.min(maxValue, Math.max(minValue, value));
}

/**
 * Returns whether a value is a finite number strictly greater than zero.
 * @param {*} value
 * @return {boolean}
 */
function isPositiveFinite(value) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

/**
 * Returns whether a value is a non-null plain object.
 * @param {*} value
 * @return {boolean}
 */
function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Normalizes a persisted configuration value into a validated config object.
 * @param {*} rawConfig
 * @return {!{columns: number, widthPx: ?number, autoCenter: boolean}}
 */
export function normalizeConfig(rawConfig) {
  const source = isRecord(rawConfig) ? rawConfig : {};
  const rawColumns = source['columns'];
  const columns = isPositiveFinite(rawColumns)
      ? Math.round(clampNumber(rawColumns, MIN_COLUMNS, MAX_COLUMNS))
      : DEFAULT_COLUMNS;
  const rawWidthPx = source['widthPx'];
  const widthPx = isPositiveFinite(rawWidthPx)
      ? Math.round(clampNumber(rawWidthPx, MIN_WIDTH_PX, MAX_WIDTH_PX))
      : null;
  const autoCenter = source['autoCenter'] === true;
  return {columns, widthPx, autoCenter};
}

/**
 * Normalizes a shared runtime snapshot written by the overlay sentinel.
 * @param {*} rawRuntime
 * @return {!{
 *   token: ?string,
 *   viewportWidth: ?number,
 *   closedToken: ?string,
 * }}
 */
export function normalizeRuntime(rawRuntime) {
  const source = isRecord(rawRuntime) ? rawRuntime : {};
  const token = typeof source['token'] === 'string' ? source['token'] : null;
  const rawViewport = source['viewportWidth'];
  const viewportWidth = isPositiveFinite(rawViewport)
      ? Math.round(rawViewport)
      : null;
  const closedToken = typeof source['closedToken'] === 'string'
      ? source['closedToken']
      : null;
  return {token, viewportWidth, closedToken};
}

/**
 * Converts a target terminal column count into unzoomed logical pixels.
 *
 * Matches `herdr-app` `src/terminal.rs` `grid_size`: both `terminal_padding`
 * and layout `size.px` are multiplied by `zoom` by the host, so computing at
 * zoom 1 preserves the target column count across `app.zoom_in`/`app.zoom_out`.
 *
 * @param {number} columns
 * @param {?Object=} appSettings
 * @return {number}
 */
export function columnsToPixels(columns, appSettings = null) {
  const settingsObject = isRecord(appSettings) ? appSettings : {};
  const fontSize = isPositiveFinite(settingsObject['font_size'])
      ? settingsObject['font_size']
      : DEFAULT_FONT_SIZE;
  const rawCellWidth = settingsObject['terminal_cell_width'];
  const cellWidthMultiplier = isPositiveFinite(rawCellWidth)
      ? clampNumber(rawCellWidth, 0.8, 2)
      : DEFAULT_CELL_WIDTH_MULTIPLIER;
  const paddingArray = Array.isArray(settingsObject['terminal_padding'])
      ? settingsObject['terminal_padding']
      : null;
  const rawHorizontalPadding = paddingArray ? paddingArray[0] : null;
  const horizontalPadding = typeof rawHorizontalPadding === 'number' &&
          Number.isFinite(rawHorizontalPadding) &&
          rawHorizontalPadding >= 0
      ? rawHorizontalPadding
      : DEFAULT_HORIZONTAL_PADDING;
  const cellWidth = fontSize * MONOSPACE_CELL_ASPECT * cellWidthMultiplier;
  const rawPixels = columns * cellWidth + 2 * horizontalPadding;
  return Math.max(MIN_WIDTH_PX, Math.ceil(rawPixels));
}

/**
 * Calculates the centered layout geometry for the current config and viewport.
 * @param {!{columns: number, widthPx: ?number, autoCenter: boolean}} config
 * @param {?Object=} appSettings
 * @param {?number=} viewportWidth Logical viewport width in pixels.
 * @return {!{
 *   mode: string,
 *   targetPx: number,
 *   desiredPx: number,
 *   clamped: boolean,
 * }}
 */
export function computeCenterGeometry(
    config, appSettings = null, viewportWidth = null) {
  const settingsObject = isRecord(appSettings) ? appSettings : {};
  const desiredPx = config.widthPx !== null
      ? Math.round(clampNumber(config.widthPx, MIN_WIDTH_PX, MAX_WIDTH_PX))
      : columnsToPixels(config.columns, settingsObject);
  const zoom = isPositiveFinite(settingsObject['zoom'])
      ? settingsObject['zoom']
      : 1;
  const availableUnzoomedPx = isPositiveFinite(viewportWidth)
      ? Math.floor(viewportWidth / zoom)
      : null;
  if (availableUnzoomedPx !== null && availableUnzoomedPx <= desiredPx) {
    return {
      mode: 'full',
      targetPx: Math.max(1, availableUnzoomedPx),
      desiredPx,
      clamped: true,
    };
  }
  return {
    mode: 'centered',
    targetPx: desiredPx,
    desiredPx,
    clamped: false,
  };
}

/**
 * Builds the `openOverlay` dialog specification that centers a terminal.
 *
 * Uses `kind: 'dialog'` with `frame: 'none'` and `width: 1, height: 1` so
 * `herdr-app` immediately gives keyboard focus to the terminal block, passes
 * Escape straight to the terminal, keeps global `keys.json` bindings active,
 * and restores focus to the underlying pane when closed.
 *
 * @param {string} terminalId
 * @param {!{mode: string, targetPx: number}} geometry
 * @param {string} token Unique instance token for external-close tracking.
 * @return {!Object}
 */
export function buildCenterOverlaySpec(terminalId, geometry, token) {
  const sentinelBlock = {
    type: 'block',
    size: {px: 1},
    background: 'background',
    content: {
      mod: 'center',
      props: {role: 'sentinel', token},
    },
  };
  const bodyNode = geometry.mode === 'full'
      ? {
          type: 'block',
          size: {weight: 1},
          background: 'background',
          content: {terminal: terminalId},
        }
      : {
          type: 'row',
          size: {weight: 1},
          background: 'background',
          children: [
            {type: 'row', size: {weight: 1}, children: []},
            {
              type: 'block',
              size: {px: geometry.targetPx},
              content: {terminal: terminalId},
            },
            {type: 'row', size: {weight: 1}, children: []},
          ],
        };
  return {
    kind: 'dialog',
    frame: 'none',
    modal: true,
    width: 1,
    height: 1,
    layout: {
      type: 'column',
      background: 'background',
      children: [sentinelBlock, bodyNode],
    },
  };
}

/**
 * Resolves the focused terminal and its surrounding space/tab context.
 * @param {?Object} focusedState
 * @param {!Array<!Object>} allPanes
 * @return {?{terminal: string, pane: ?string, tab: string, space: string}}
 */
export function resolveTargetTerminal(focusedState, allPanes) {
  if (!isRecord(focusedState)) {
    return null;
  }
  const space = typeof focusedState['space'] === 'string'
      ? focusedState['space']
      : null;
  const tab = typeof focusedState['tab'] === 'string'
      ? focusedState['tab']
      : null;
  if (!space || !tab) {
    return null;
  }
  const shown = typeof focusedState['shown'] === 'string'
      ? focusedState['shown']
      : null;
  const directTerminal = typeof focusedState['terminal'] === 'string'
      ? focusedState['terminal']
      : null;
  const directPane = typeof focusedState['pane'] === 'string'
      ? focusedState['pane']
      : null;
  if (shown || directTerminal) {
    return {
      terminal: shown || directTerminal,
      pane: directPane,
      tab,
      space,
    };
  }
  const fallbackPane = allPanes.find(
      (pane) => isRecord(pane) && pane['tab'] === tab &&
          pane['focused'] === true && typeof pane['terminal'] === 'string');
  if (!fallbackPane) {
    return null;
  }
  return {
    terminal: fallbackPane['terminal'],
    pane: typeof fallbackPane['pane'] === 'string'
        ? fallbackPane['pane']
        : null,
    tab,
    space,
  };
}

/**
 * Counts how many panes belong to a given tab.
 * @param {!Array<!Object>} allPanes
 * @param {string} tabId
 * @return {number}
 */
export function countTabPanes(allPanes, tabId) {
  let count = 0;
  for (const pane of allPanes) {
    if (isRecord(pane) && pane['tab'] === tabId) {
      count += 1;
    }
  }
  return count;
}

/**
 * Returns whether a terminal address is still live in panes or core terminals.
 * @param {string} terminalId
 * @param {!Array<!Object>} allPanes
 * @param {!Array<!Object>} allTerminals
 * @return {boolean}
 */
export function isTerminalAlive(terminalId, allPanes, allTerminals) {
  const hasMatchingTerminal = allTerminals.some((term) => {
    if (!isRecord(term) || term['address'] !== terminalId) {
      return false;
    }
    const state = typeof term['state'] === 'string' ? term['state'] : '';
    return !ENDED_TERMINAL_STATES.has(state);
  });
  if (hasMatchingTerminal) {
    return true;
  }
  if (allTerminals.length > 0) {
    return false;
  }
  return allPanes.some(
      (pane) => isRecord(pane) && pane['terminal'] === terminalId);
}

/**
 * Returns whether auto-center should engage for the currently focused tab.
 * @param {!{columns: number, widthPx: ?number, autoCenter: boolean}} config
 * @param {?Object} focusedState
 * @param {!Array<!Object>} allPanes
 * @param {?string} optedOutTab
 * @return {boolean}
 */
export function shouldAutoCenter(
    config, focusedState, allPanes, optedOutTab) {
  if (!config.autoCenter) {
    return false;
  }
  if (!isRecord(focusedState) || typeof focusedState['pane'] !== 'string') {
    return false;
  }
  const target = resolveTargetTerminal(focusedState, allPanes);
  if (!target) {
    return false;
  }
  if (target.tab === optedOutTab) {
    return false;
  }
  return countTabPanes(allPanes, target.tab) === 1;
}

/**
 * Returns a new normalized config with its width adjusted or reset.
 * @param {!{columns: number, widthPx: ?number, autoCenter: boolean}} config
 * @param {string} action One of `'wider'`, `'narrower'`, `'reset'`.
 * @return {!{columns: number, widthPx: ?number, autoCenter: boolean}}
 */
export function adjustConfigWidth(config, action) {
  if (action === 'reset') {
    return {
      columns: DEFAULT_COLUMNS,
      widthPx: null,
      autoCenter: config.autoCenter,
    };
  }
  const sign = action === 'wider' ? 1 : -1;
  if (config.widthPx !== null) {
    const nextPx = clampNumber(
        config.widthPx + sign * STEP_WIDTH_PX, MIN_WIDTH_PX, MAX_WIDTH_PX);
    return {
      columns: config.columns,
      widthPx: Math.round(nextPx),
      autoCenter: config.autoCenter,
    };
  }
  const nextColumns = clampNumber(
      config.columns + sign * STEP_COLUMNS, MIN_COLUMNS, MAX_COLUMNS);
  return {
    columns: Math.round(nextColumns),
    widthPx: null,
    autoCenter: config.autoCenter,
  };
}

/**
 * Returns whether a width update warrants re-opening the active overlay.
 * @param {!{mode: string, targetPx: number}} currentOverlay
 * @param {!{mode: string, targetPx: number}} nextGeometry
 * @return {boolean}
 */
export function needsOverlayResize(currentOverlay, nextGeometry) {
  if (currentOverlay.mode !== nextGeometry.mode) {
    return true;
  }
  if (nextGeometry.mode === 'full') {
    return false;
  }
  return Math.abs(currentOverlay.targetPx - nextGeometry.targetPx) >= 1;
}

/**
 * Pure state machine driving centered-terminal overlays for `herdr-app`.
 */
export class CenterController {
  /**
   * Initializes controller state with a session-unique token prefix.
   * @param {string=} sessionPrefix
   */
  constructor(sessionPrefix = 'center') {
    /** @type {string} */
    this.sessionPrefix_ = sessionPrefix;
    /** @type {number} */
    this.tokenCounter_ = 0;
    /** @type {?Object} */
    this.activeOverlay = null;
    /** @type {?string} */
    this.optedOutTab = null;
    /** @type {?number} */
    this.viewportWidth = null;
  }

  /**
   * Generates the next unique overlay sentinel token.
   * @return {string}
   */
  nextToken_() {
    this.tokenCounter_ += 1;
    return `${this.sessionPrefix_}-${this.tokenCounter_}`;
  }

  /**
   * Syncs viewport width and clears `activeOverlay` if closed externally.
   * @param {!{token: ?string, viewportWidth: ?number, closedToken: ?string}}
   *     runtime
   * @param {!Array<!Object>} allPanes
   * @param {!Array<!Object>} allTerminals
   */
  syncFromRuntime_(runtime, allPanes, allTerminals) {
    if (runtime.viewportWidth !== null) {
      this.viewportWidth = runtime.viewportWidth;
    }
    if (!this.activeOverlay) {
      return;
    }
    if (runtime.closedToken !== this.activeOverlay.token) {
      return;
    }
    const previous = this.activeOverlay;
    this.activeOverlay = null;
    if (isTerminalAlive(previous.terminal, allPanes, allTerminals)) {
      this.optedOutTab = previous.tab;
    }
  }

  /**
   * Records the host-assigned overlay ID returned by `openOverlay`.
   * @param {string} overlayId
   * @param {!Object} metadata
   */
  markOpened(overlayId, metadata) {
    this.activeOverlay = {
      overlayId,
      token: metadata.token,
      terminal: metadata.terminal,
      pane: metadata.pane,
      tab: metadata.tab,
      space: metadata.space,
      mode: metadata.mode,
      targetPx: metadata.targetPx,
      auto: metadata.auto,
    };
  }

  /**
   * Builds open effects for a target terminal and geometry.
   * @param {!{terminal: string, pane: ?string, tab: string, space: string}}
   *     target
   * @param {!{mode: string, targetPx: number}} geometry
   * @param {boolean} isAuto
   * @return {!Object}
   */
  createOpenEffect_(target, geometry, isAuto) {
    const token = this.nextToken_();
    const spec = buildCenterOverlaySpec(target.terminal, geometry, token);
    return {
      type: 'open',
      spec,
      meta: {
        token,
        terminal: target.terminal,
        pane: target.pane,
        tab: target.tab,
        space: target.space,
        mode: geometry.mode,
        targetPx: geometry.targetPx,
        auto: isAuto,
      },
    };
  }

  /**
   * Builds close-and-reopen effects for the active overlay with new geometry.
   * @param {!{mode: string, targetPx: number}} nextGeometry
   * @return {!Array<!Object>}
   */
  rebuildActiveOverlay_(nextGeometry) {
    const current = this.activeOverlay;
    if (!current) {
      return [];
    }
    const oldOverlayId = current.overlayId;
    this.activeOverlay = null;
    return [
      {type: 'close', overlayId: oldOverlayId},
      this.createOpenEffect_(
          {
            terminal: current.terminal,
            pane: current.pane,
            tab: current.tab,
            space: current.space,
          },
          nextGeometry,
          current.auto),
    ];
  }

  /**
   * Handles `center.toggle` for the current snapshot.
   * @param {!{columns: number, widthPx: ?number, autoCenter: boolean}} config
   * @param {?Object} focusedState
   * @param {!Array<!Object>} allPanes
   * @param {?Object} appSettings
   * @return {!Array<!Object>}
   */
  handleToggle_(config, focusedState, allPanes, appSettings) {
    if (this.activeOverlay) {
      return this.closeActive_(true);
    }
    const target = resolveTargetTerminal(focusedState, allPanes);
    if (!target) {
      return [];
    }
    if (this.optedOutTab === target.tab) {
      this.optedOutTab = null;
    }
    const geometry = computeCenterGeometry(
        config, appSettings, this.viewportWidth);
    return [this.createOpenEffect_(target, geometry, false)];
  }

  /**
   * Handles `center.wider`, `center.narrower`, and `center.reset`.
   * @param {string} command
   * @param {!{columns: number, widthPx: ?number, autoCenter: boolean}} config
   * @param {?Object} appSettings
   * @return {!Array<!Object>}
   */
  handleWidthCommand_(command, config, appSettings) {
    const nextConfig = adjustConfigWidth(config, command);
    const effects = [{type: 'saveConfig', config: nextConfig}];
    if (!this.activeOverlay) {
      return effects;
    }
    const nextGeometry = computeCenterGeometry(
        nextConfig, appSettings, this.viewportWidth);
    if (!needsOverlayResize(this.activeOverlay, nextGeometry)) {
      return effects;
    }
    effects.push(...this.rebuildActiveOverlay_(nextGeometry));
    return effects;
  }

  /**
   * Handles `center.auto` by toggling auto-center and syncing the active tab.
   * @param {!{columns: number, widthPx: ?number, autoCenter: boolean}} config
   * @param {?Object} focusedState
   * @param {!Array<!Object>} allPanes
   * @param {?Object} appSettings
   * @return {!Array<!Object>}
   */
  handleAutoCommand_(config, focusedState, allPanes, appSettings) {
    const nextConfig = {
      columns: config.columns,
      widthPx: config.widthPx,
      autoCenter: !config.autoCenter,
    };
    this.optedOutTab = null;
    const effects = [{type: 'saveConfig', config: nextConfig}];
    if (!nextConfig.autoCenter && this.activeOverlay &&
        this.activeOverlay.auto) {
      effects.push(...this.closeActive_(false));
      return effects;
    }
    if (!nextConfig.autoCenter || this.activeOverlay) {
      return effects;
    }
    const target = this.resolveAutoTarget_(nextConfig, focusedState, allPanes);
    if (!target) {
      return effects;
    }
    const geometry = computeCenterGeometry(
        nextConfig, appSettings, this.viewportWidth);
    effects.push(this.createOpenEffect_(target, geometry, true));
    return effects;
  }

  /**
   * Resolves the target terminal when auto-center should open on this tab.
   * @param {!{columns: number, widthPx: ?number, autoCenter: boolean}} config
   * @param {?Object} focusedState
   * @param {!Array<!Object>} allPanes
   * @return {?{terminal: string, pane: ?string, tab: string, space: string}}
   */
  resolveAutoTarget_(config, focusedState, allPanes) {
    if (!shouldAutoCenter(config, focusedState, allPanes, this.optedOutTab)) {
      return null;
    }
    return resolveTargetTerminal(focusedState, allPanes);
  }

  /**
   * Handles a `center.<command>` invocation and returns host effects to apply.
   * @param {string} command
   * @param {!Object} snapshot
   * @return {!Array<!Object>}
   */
  handleCommand(command, snapshot) {
    const config = normalizeConfig(snapshot.config);
    const runtime = normalizeRuntime(snapshot.runtime);
    const allPanes = Array.isArray(snapshot.panes) ? snapshot.panes : [];
    const allTerminals = Array.isArray(snapshot.terminals)
        ? snapshot.terminals
        : [];
    const focusedState = snapshot.focused || null;
    const appSettings = snapshot.settings || null;
    this.syncFromRuntime_(runtime, allPanes, allTerminals);

    if (command === 'off') {
      return this.closeActive_(true);
    }
    if (command === 'toggle') {
      return this.handleToggle_(config, focusedState, allPanes, appSettings);
    }
    if (command === 'wider' || command === 'narrower' || command === 'reset') {
      return this.handleWidthCommand_(command, config, appSettings);
    }
    if (command === 'auto') {
      return this.handleAutoCommand_(
          config, focusedState, allPanes, appSettings);
    }
    return [];
  }

  /**
   * Reconciles an open centered overlay against terminal, tab, and size state.
   * @param {!{columns: number, widthPx: ?number, autoCenter: boolean}} config
   * @param {?string} focusedTab
   * @param {?string} focusedSpace
   * @param {!Array<!Object>} allPanes
   * @param {!Array<!Object>} allTerminals
   * @param {?Object} appSettings
   * @return {!Array<!Object>}
   */
  reconcileActive_(
      config, focusedTab, focusedSpace, allPanes, allTerminals, appSettings) {
    if (!this.activeOverlay) {
      return [];
    }
    const terminalDead = !isTerminalAlive(
        this.activeOverlay.terminal, allPanes, allTerminals);
    const contextChanged = focusedTab === null || focusedSpace === null ||
        focusedTab !== this.activeOverlay.tab ||
        focusedSpace !== this.activeOverlay.space;
    const autoSplit = this.activeOverlay.auto &&
        countTabPanes(allPanes, this.activeOverlay.tab) !== 1;
    if (terminalDead || contextChanged || autoSplit) {
      return this.closeActive_(false);
    }
    const nextGeometry = computeCenterGeometry(
        config, appSettings, this.viewportWidth);
    if (!needsOverlayResize(this.activeOverlay, nextGeometry)) {
      return [];
    }
    return this.rebuildActiveOverlay_(nextGeometry);
  }

  /**
   * Reconciles overlay state against live workspace, settings, and resize data.
   * @param {!Object} snapshot
   * @return {!Array<!Object>}
   */
  reconcile(snapshot) {
    const config = normalizeConfig(snapshot.config);
    const runtime = normalizeRuntime(snapshot.runtime);
    const allPanes = Array.isArray(snapshot.panes) ? snapshot.panes : [];
    const allTerminals = Array.isArray(snapshot.terminals)
        ? snapshot.terminals
        : [];
    const focusedState = snapshot.focused || null;
    const appSettings = snapshot.settings || null;
    this.syncFromRuntime_(runtime, allPanes, allTerminals);

    const focusedTab = isRecord(focusedState) &&
            typeof focusedState['tab'] === 'string'
        ? focusedState['tab']
        : null;
    const focusedSpace = isRecord(focusedState) &&
            typeof focusedState['space'] === 'string'
        ? focusedState['space']
        : null;

    if (this.optedOutTab !== null && focusedTab !== null &&
        focusedTab !== this.optedOutTab) {
      this.optedOutTab = null;
    }

    const effects = this.reconcileActive_(
        config, focusedTab, focusedSpace, allPanes, allTerminals, appSettings);
    if (this.activeOverlay || effects.length > 0) {
      return effects;
    }

    const target = this.resolveAutoTarget_(config, focusedState, allPanes);
    if (!target) {
      return effects;
    }
    const geometry = computeCenterGeometry(
        config, appSettings, this.viewportWidth);
    effects.push(this.createOpenEffect_(target, geometry, true));
    return effects;
  }

  /**
   * Produces cleanup effects when the controller mod closes or reloads.
   * @return {!Array<!Object>}
   */
  cleanup() {
    return this.closeActive_(false);
  }

  /**
   * Clears `activeOverlay` and returns a close effect if one was open.
   * @param {boolean} markOptOut Whether to opt the tab out of auto-center.
   * @return {!Array<!Object>}
   */
  closeActive_(markOptOut) {
    if (!this.activeOverlay) {
      return [];
    }
    const previous = this.activeOverlay;
    this.activeOverlay = null;
    if (markOptOut) {
      this.optedOutTab = previous.tab;
    }
    return [{type: 'close', overlayId: previous.overlayId}];
  }
}
