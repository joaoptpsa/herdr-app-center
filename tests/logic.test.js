// Copyright 2026 João Sá.
// SPDX-License-Identifier: MIT

/**
 * @fileoverview Unit tests for `mods/center/logic.js` covering `center.json`
 * parsing, config precedence, width math, narrow-viewport clamping, overlay
 * specs, commands, multi-pane behavior, auto-center opt-out, and cleanup.
 */

import assert from 'node:assert/strict';
import {describe, it} from 'node:test';
import {CenterController, DEFAULT_COLUMNS, DEFAULT_STEP_COLUMNS, DEFAULT_STEP_WIDTH_PX, MAX_COLUMNS, MAX_STEP_COLUMNS, MAX_STEP_WIDTH_PX, MAX_WIDTH_PX, MIN_COLUMNS, MIN_STEP_COLUMNS, MIN_STEP_WIDTH_PX, MIN_WIDTH_PX, applyWidthOverride, buildCenterOverlaySpec, buildConfigFilePath, columnsToPixels, computeCenterGeometry, normalizeConfig, normalizeConfigOverrides, normalizeFileConfig, normalizeRuntime, parseFileConfig, resolveConfig, resolveTargetTerminal} from '../mods/center/logic.js';

/** Default pixel width for 132 columns with default font settings. */
// 132 * (14 * 0.6 * 1) + 2 * 10 = 1108.8 + 20 = 1128.8 -> ceil = 1129.
const DEFAULT_132_PX = 1129;

/**
 * Creates a standard Herdr snapshot fixture for controller tests.
 * @param {!Object=} overrides
 * @return {!Object}
 */
function makeSnapshot(overrides = {}) {
  return {
    focused: {
      space: 's1',
      tab: 'tab1',
      pane: 'p1',
      terminal: 't1',
      shown: null,
    },
    panes: [
      {pane: 'p1', terminal: 't1', tab: 'tab1', focused: true},
    ],
    terminals: [
      {address: 't1', state: 'live'},
    ],
    settings: {
      font_size: 14,
      terminal_cell_width: 1,
      terminal_padding: [10, 6],
      zoom: 1,
    },
    fileConfig: {},
    config: {},
    runtime: {token: null, viewportWidth: 1920, closedToken: null},
    ...overrides,
  };
}

/**
 * Applies open effects returned by the controller using synthetic IDs.
 * @param {!CenterController} controller
 * @param {!Array<!Object>} effects
 * @param {string=} prefix
 * @return {!Array<!Object>}
 */
function applyOpenEffects(controller, effects, prefix = 'ov') {
  let index = 0;
  for (const effect of effects) {
    if (effect.type === 'open') {
      index += 1;
      controller.markOpened(`${prefix}-${index}`, effect.meta);
    }
  }
  return effects;
}

describe('buildConfigFilePath and parseFileConfig', () => {
  it('joins center.json cleanly onto appHome paths', () => {
    assert.equal(
        buildConfigFilePath('/home/user/.config/herdr-app'),
        '/home/user/.config/herdr-app/center.json');
    assert.equal(
        buildConfigFilePath('/home/user/.config/herdr-app///'),
        '/home/user/.config/herdr-app/center.json');
    assert.equal(buildConfigFilePath(''), null);
    assert.equal(buildConfigFilePath(null), null);
  });

  it('parses valid center.json, clamps bounds, and ignores unknown keys',
      () => {
        const parsed = parseFileConfig(JSON.stringify({
          columns: 144,
          widthPx: null,
          autoCenter: true,
          stepColumns: 12,
          stepWidthPx: 100,
          unknownKey: 'ignored',
        }));
        assert.deepEqual(parsed, {
          columns: 144,
          widthPx: null,
          autoCenter: true,
          stepColumns: 12,
          stepWidthPx: 100,
        });

        const clampedLow = parseFileConfig(JSON.stringify({
          columns: 10,
          widthPx: 100,
          stepColumns: 0.4,
          stepWidthPx: 2,
        }));
        assert.deepEqual(clampedLow, {
          columns: MIN_COLUMNS,
          widthPx: MIN_WIDTH_PX,
          stepColumns: MIN_STEP_COLUMNS,
          stepWidthPx: MIN_STEP_WIDTH_PX,
        });

        const clampedHigh = parseFileConfig(JSON.stringify({
          columns: 999,
          widthPx: 9999,
          stepColumns: 500,
          stepWidthPx: 5000,
        }));
        assert.deepEqual(clampedHigh, {
          columns: MAX_COLUMNS,
          widthPx: MAX_WIDTH_PX,
          stepColumns: MAX_STEP_COLUMNS,
          stepWidthPx: MAX_STEP_WIDTH_PX,
        });
      });

  it('falls back safely on absent, empty, invalid, or wrong-typed JSON', () => {
    assert.deepEqual(parseFileConfig(null), {});
    assert.deepEqual(parseFileConfig(''), {});
    assert.deepEqual(parseFileConfig('   '), {});
    assert.deepEqual(parseFileConfig('{not valid json'), {});
    assert.deepEqual(parseFileConfig('[]'), {});
    assert.deepEqual(parseFileConfig('123'), {});
    assert.deepEqual(
        parseFileConfig(JSON.stringify({
          columns: -5,
          widthPx: 'wide',
          autoCenter: 'yes',
          stepColumns: 0,
          stepWidthPx: false,
        })),
        {});
  });

  it('supports partial center.json overrides', () => {
    assert.deepEqual(
        parseFileConfig(JSON.stringify({columns: 100})),
        {columns: 100});
    assert.deepEqual(
        parseFileConfig(JSON.stringify({widthPx: 1100, stepWidthPx: 60})),
        {widthPx: 1100, stepWidthPx: 60});
  });
});

describe('normalizeConfig, resolveConfig, and normalizeRuntime', () => {
  it('defaults to 132 columns and safe step values for invalid inputs', () => {
    assert.equal(DEFAULT_COLUMNS, 132);
    assert.deepEqual(normalizeConfig(null), {
      columns: 132,
      widthPx: null,
      autoCenter: false,
      stepColumns: DEFAULT_STEP_COLUMNS,
      stepWidthPx: DEFAULT_STEP_WIDTH_PX,
    });
    assert.deepEqual(normalizeConfig({columns: -5, widthPx: 'bad'}), {
      columns: 132,
      widthPx: null,
      autoCenter: false,
      stepColumns: DEFAULT_STEP_COLUMNS,
      stepWidthPx: DEFAULT_STEP_WIDTH_PX,
    });
    assert.deepEqual(normalizeRuntime(undefined), {
      token: null,
      viewportWidth: null,
      closedToken: null,
    });
  });

  it('layers defaults < center.json < interactive shared overrides', () => {
    const fileConfig = normalizeFileConfig({
      columns: 150,
      autoCenter: true,
      stepColumns: 15,
      stepWidthPx: 120,
    });
    assert.deepEqual(resolveConfig(fileConfig, null), {
      columns: 150,
      widthPx: null,
      autoCenter: true,
      stepColumns: 15,
      stepWidthPx: 120,
    });

    // Interactive override only replaces the keys it sets.
    assert.deepEqual(resolveConfig(fileConfig, {columns: 165}), {
      columns: 165,
      widthPx: null,
      autoCenter: true,
      stepColumns: 15,
      stepWidthPx: 120,
    });

    // Non-override keys and null widthPx in shared state do not clobber file.
    const fileWithPx = normalizeFileConfig({widthPx: 960, stepColumns: 20});
    assert.deepEqual(
        normalizeConfigOverrides({
          widthPx: null,
          stepColumns: 5,
          autoCenter: true,
        }),
        {autoCenter: true});
    assert.deepEqual(
        resolveConfig(fileWithPx, {
          widthPx: null,
          stepColumns: 5,
          autoCenter: true,
        }),
        {
          columns: 132,
          widthPx: 960,
          autoCenter: true,
          stepColumns: 20,
          stepWidthPx: DEFAULT_STEP_WIDTH_PX,
        });
  });
});

describe('columnsToPixels and computeCenterGeometry', () => {
  it('converts 132 columns using font_size, cell width, and padding', () => {
    const pixels = columnsToPixels(DEFAULT_COLUMNS, {
      font_size: 14,
      terminal_cell_width: 1,
      terminal_padding: [10, 6],
    });
    assert.equal(pixels, DEFAULT_132_PX);
  });

  it('respects terminal_cell_width clamping and custom padding', () => {
    const widerCell = columnsToPixels(100, {
      font_size: 15,
      terminal_cell_width: 1.2,
      terminal_padding: [6, 18],
    });
    // 100 * (15 * 0.6 * 1.2) + 12 = 1092
    assert.equal(widerCell, 1092);

    const clampedHigh = columnsToPixels(100, {
      font_size: 10,
      terminal_cell_width: 5,
      terminal_padding: [0, 0],
    });
    // Multiplier clamps to 2.0: 100 * (10 * 0.6 * 2) = 1200
    assert.equal(clampedHigh, 1200);
  });

  it('returns centered mode on wide screens and clamps on narrow ones', () => {
    const config = normalizeConfig({columns: DEFAULT_COLUMNS});
    const appSettings = {
      font_size: 14,
      terminal_cell_width: 1,
      terminal_padding: [10, 6],
      zoom: 1,
    };

    const wide = computeCenterGeometry(config, appSettings, 1920);
    assert.deepEqual(wide, {
      mode: 'centered',
      targetPx: DEFAULT_132_PX,
      desiredPx: DEFAULT_132_PX,
      clamped: false,
    });

    const narrow = computeCenterGeometry(config, appSettings, 720);
    assert.deepEqual(narrow, {
      mode: 'full',
      targetPx: 720,
      desiredPx: DEFAULT_132_PX,
      clamped: true,
    });
  });

  it('accounts for app zoom when comparing against viewport width', () => {
    const config = normalizeConfig({columns: DEFAULT_COLUMNS});
    const zoomed = {
      font_size: 14,
      terminal_cell_width: 1,
      terminal_padding: [10, 6],
      zoom: 2,
    };
    // 1600 logical px / zoom 2 = 800 unzoomed px <= 1129 desired -> clamped.
    const geometry = computeCenterGeometry(config, zoomed, 1600);
    assert.equal(geometry.mode, 'full');
    assert.equal(geometry.clamped, true);
    assert.equal(geometry.targetPx, 800);
  });

  it('honors explicit widthPx override over columns', () => {
    const config = normalizeConfig({columns: DEFAULT_COLUMNS, widthPx: 960});
    const geometry = computeCenterGeometry(config, {zoom: 1}, 2560);
    assert.equal(geometry.mode, 'centered');
    assert.equal(geometry.targetPx, 960);
    assert.equal(geometry.desiredPx, 960);
  });
});

describe('buildCenterOverlaySpec', () => {
  it('builds a frameless full-window dialog with spacers and sentinel', () => {
    const spec = buildCenterOverlaySpec(
        't7', {mode: 'centered', targetPx: DEFAULT_132_PX}, 'tok-1');
    assert.equal(spec.kind, 'dialog');
    assert.equal(spec.frame, 'none');
    assert.equal(spec.modal, true);
    assert.equal(spec.width, 1);
    assert.equal(spec.height, 1);
    assert.equal(spec.layout.type, 'column');
    assert.equal(spec.layout.children.length, 2);

    const sentinel = spec.layout.children[0];
    assert.deepEqual(sentinel.content, {
      mod: 'center',
      props: {role: 'sentinel', token: 'tok-1'},
    });

    const row = spec.layout.children[1];
    assert.equal(row.type, 'row');
    assert.equal(row.children.length, 3);
    assert.deepEqual(row.children[0], {
      type: 'row',
      size: {weight: 1},
      children: [],
    });
    assert.deepEqual(row.children[1], {
      type: 'block',
      size: {px: DEFAULT_132_PX},
      content: {terminal: 't7'},
    });
    assert.deepEqual(row.children[2], {
      type: 'row',
      size: {weight: 1},
      children: [],
    });
  });

  it('builds a full-width flexible terminal block when clamped', () => {
    const spec = buildCenterOverlaySpec(
        't7', {mode: 'full', targetPx: 700}, 'tok-2');
    const body = spec.layout.children[1];
    assert.deepEqual(body, {
      type: 'block',
      size: {weight: 1},
      background: 'background',
      content: {terminal: 't7'},
    });
  });
});

describe('resolveTargetTerminal and applyWidthOverride', () => {
  it('prefers shown replacement terminal and falls back to panes()', () => {
    const shownTarget = resolveTargetTerminal(
        {space: 's1', tab: 'tab1', pane: 'p1', terminal: 't1', shown: 't9'},
        []);
    assert.equal(shownTarget.terminal, 't9');

    const fallbackTarget = resolveTargetTerminal(
        {space: 's1', tab: 'tab1', pane: null, terminal: null, shown: null},
        [{pane: 'p1', terminal: 't1', tab: 'tab1', focused: true}]);
    assert.equal(fallbackTarget.terminal, 't1');

    const modPaneTarget = resolveTargetTerminal(
        {space: 's1', tab: 'tab1', pane: 'p2', terminal: null, shown: null},
        [{pane: 'p2', terminal: null, tab: 'tab1', focused: true}]);
    assert.equal(modPaneTarget, null);
  });

  it('steps using configured step sizes and clears width overrides on reset',
      () => {
        const fileConfig = normalizeFileConfig({
          columns: 140,
          stepColumns: 12,
          stepWidthPx: 60,
        });
        const initial = resolveConfig(fileConfig, {});
        const wider = applyWidthOverride(initial, {}, 'wider');
        assert.deepEqual(wider, {columns: 152});

        const afterWider = resolveConfig(fileConfig, wider);
        const narrower = applyWidthOverride(afterWider, wider, 'narrower');
        assert.deepEqual(narrower, {columns: 140});

        const customPxFile = normalizeFileConfig({
          widthPx: 900,
          stepWidthPx: 60,
        });
        const pxEffective = resolveConfig(customPxFile, {autoCenter: true});
        assert.deepEqual(
            applyWidthOverride(pxEffective, {autoCenter: true}, 'wider'),
            {autoCenter: true, widthPx: 960});
        assert.deepEqual(
            applyWidthOverride(pxEffective, {autoCenter: true}, 'narrower'),
            {autoCenter: true, widthPx: 840});
        assert.deepEqual(
            applyWidthOverride(
                pxEffective, {autoCenter: true, widthPx: 960}, 'reset'),
            {autoCenter: true});
      });
});

describe('CenterController commands and lifecycle', () => {
  it('toggles centering on and off with the 132-column default', () => {
    const controller = new CenterController('test');
    const snapshot = makeSnapshot();

    const openEffects = applyOpenEffects(
        controller, controller.handleCommand('toggle', snapshot));
    assert.equal(openEffects.length, 1);
    assert.equal(openEffects[0].type, 'open');
    assert.equal(controller.activeOverlay.terminal, 't1');
    assert.equal(controller.activeOverlay.targetPx, DEFAULT_132_PX);

    const closeEffects = controller.handleCommand('toggle', snapshot);
    assert.deepEqual(closeEffects, [{type: 'close', overlayId: 'ov-1'}]);
    assert.equal(controller.activeOverlay, null);
  });

  it('uses center.json config and resets interactive overrides back to it',
      () => {
        const controller = new CenterController('test');
        const fileConfig = {columns: 150, stepColumns: 15};
        const expected150Px = columnsToPixels(150, makeSnapshot().settings);
        const expected165Px = columnsToPixels(165, makeSnapshot().settings);

        const initialSnap = makeSnapshot({fileConfig, config: {}});
        applyOpenEffects(
            controller, controller.handleCommand('toggle', initialSnap));
        assert.equal(controller.activeOverlay.targetPx, expected150Px);

        // Wider writes only the interactive columns override, not autoCenter.
        const widerEffects = applyOpenEffects(
            controller,
            controller.handleCommand('wider', initialSnap),
            'ov-w');
        assert.equal(widerEffects[0].type, 'saveConfig');
        assert.deepEqual(widerEffects[0].config, {columns: 165});
        assert.equal(controller.activeOverlay.targetPx, expected165Px);

        // Reset clears interactive width override and returns to 150 columns.
        const withOverride = makeSnapshot({
          fileConfig,
          config: widerEffects[0].config,
        });
        const resetEffects = applyOpenEffects(
            controller,
            controller.handleCommand('reset', withOverride),
            'ov-r');
        assert.equal(resetEffects[0].type, 'saveConfig');
        assert.deepEqual(resetEffects[0].config, {});
        assert.equal(controller.activeOverlay.targetPx, expected150Px);

        // Editing center.json to a new width takes effect on next command.
        const editedFileSnap = makeSnapshot({
          fileConfig: {columns: 100},
          config: resetEffects[0].config,
        });
        controller.handleCommand('toggle', editedFileSnap);
        applyOpenEffects(
            controller,
            controller.handleCommand('toggle', editedFileSnap),
            'ov-edit');
        assert.equal(
            controller.activeOverlay.targetPx,
            columnsToPixels(100, editedFileSnap.settings));
      });

  it('resets back to center.json widthPx and preserves interactive autoCenter',
      () => {
        const controller = new CenterController('test');
        const fileConfig = {widthPx: 920, stepWidthPx: 40};
        const snap = makeSnapshot({fileConfig, config: {autoCenter: true}});

        applyOpenEffects(controller, controller.handleCommand('toggle', snap));
        assert.equal(controller.activeOverlay.targetPx, 920);

        const widerEffects = applyOpenEffects(
            controller, controller.handleCommand('wider', snap), 'px-w');
        assert.deepEqual(
            widerEffects[0].config, {autoCenter: true, widthPx: 960});
        assert.equal(controller.activeOverlay.targetPx, 960);

        const resetEffects = applyOpenEffects(
            controller,
            controller.handleCommand(
                'reset',
                makeSnapshot({fileConfig, config: widerEffects[0].config})),
            'px-r');
        assert.deepEqual(resetEffects[0].config, {autoCenter: true});
        assert.equal(controller.activeOverlay.targetPx, 920);
      });

  it('handles multi-pane manual toggle without altering splits', () => {
    const controller = new CenterController('test');
    const multiPane = makeSnapshot({
      panes: [
        {pane: 'p1', terminal: 't1', tab: 'tab1', focused: true},
        {pane: 'p2', terminal: 't2', tab: 'tab1', focused: false},
      ],
      terminals: [
        {address: 't1', state: 'live'},
        {address: 't2', state: 'live'},
      ],
    });

    const openEffects = applyOpenEffects(
        controller, controller.handleCommand('toggle', multiPane));
    assert.equal(openEffects.length, 1);
    assert.equal(openEffects[0].type, 'open');
    assert.equal(controller.activeOverlay.auto, false);

    // Reconcile keeps manually centered multi-pane overlay open.
    const steadyEffects = controller.reconcile(multiPane);
    assert.deepEqual(steadyEffects, []);
  });

  it('rebuilds open overlay on wider, narrower, and reset without center.json',
      () => {
        const controller = new CenterController('test');
        const snapshot = makeSnapshot();
        applyOpenEffects(
            controller, controller.handleCommand('toggle', snapshot));

        const widerEffects = applyOpenEffects(
            controller, controller.handleCommand('wider', snapshot), 'ov-w');
        assert.equal(widerEffects[0].type, 'saveConfig');
        assert.deepEqual(widerEffects[0].config, {columns: 142});
        assert.equal(widerEffects[1].type, 'close');
        assert.equal(widerEffects[1].overlayId, 'ov-1');
        assert.equal(widerEffects[2].type, 'open');
        assert.ok(controller.activeOverlay.targetPx > DEFAULT_132_PX);

        const widenedSnapshot = makeSnapshot({config: widerEffects[0].config});
        const resetEffects = applyOpenEffects(
            controller,
            controller.handleCommand('reset', widenedSnapshot),
            'r');
        assert.equal(resetEffects[0].type, 'saveConfig');
        assert.deepEqual(resetEffects[0].config, {});
        assert.equal(controller.activeOverlay.targetPx, DEFAULT_132_PX);
      });

  it('auto-centers lone panes from center.json and respects tab opt-out',
      () => {
        const controller = new CenterController('test');
        const autoSnapshot = makeSnapshot({
          fileConfig: {autoCenter: true},
          config: {},
        });

        const autoEffects = applyOpenEffects(
            controller, controller.reconcile(autoSnapshot));
        assert.equal(autoEffects.length, 1);
        assert.equal(autoEffects[0].type, 'open');
        assert.equal(controller.activeOverlay.auto, true);

        // Manual toggle off opts out tab1 so reconcile does not re-open it.
        const offEffects = controller.handleCommand('toggle', autoSnapshot);
        assert.deepEqual(offEffects, [{type: 'close', overlayId: 'ov-1'}]);
        assert.deepEqual(controller.reconcile(autoSnapshot), []);

        // Switching to another lone-pane tab clears opt-out and centers it.
        const tab2Snapshot = makeSnapshot({
          focused: {
            space: 's1',
            tab: 'tab2',
            pane: 'p2',
            terminal: 't2',
            shown: null,
          },
          panes: [
            {pane: 'p1', terminal: 't1', tab: 'tab1', focused: false},
            {pane: 'p2', terminal: 't2', tab: 'tab2', focused: true},
          ],
          terminals: [
            {address: 't1', state: 'live'},
            {address: 't2', state: 'live'},
          ],
          fileConfig: {autoCenter: true},
          config: {},
        });
        const tab2Effects = applyOpenEffects(
            controller, controller.reconcile(tab2Snapshot), 'tab2');
        assert.equal(tab2Effects.length, 1);
        assert.equal(tab2Effects[0].type, 'open');
        assert.equal(controller.activeOverlay.terminal, 't2');
        assert.equal(controller.optedOutTab, null);
      });

  it('exits auto-center when a lone pane is split into two panes', () => {
    const controller = new CenterController('test');
    const snapshot = makeSnapshot();
    const autoEffects = applyOpenEffects(
        controller, controller.handleCommand('auto', snapshot));
    assert.equal(autoEffects[0].type, 'saveConfig');
    assert.deepEqual(autoEffects[0].config, {autoCenter: true});
    assert.equal(autoEffects[1].type, 'open');

    const splitSnapshot = makeSnapshot({
      config: autoEffects[0].config,
      panes: [
        {pane: 'p1', terminal: 't1', tab: 'tab1', focused: true},
        {pane: 'p2', terminal: 't2', tab: 'tab1', focused: false},
      ],
      terminals: [
        {address: 't1', state: 'live'},
        {address: 't2', state: 'live'},
      ],
    });
    const reconcileEffects = controller.reconcile(splitSnapshot);
    assert.deepEqual(reconcileEffects, [{type: 'close', overlayId: 'ov-1'}]);
    assert.equal(controller.activeOverlay, null);
  });

  it('closes stale overlay on tab switch, space switch, and terminal exit',
      () => {
        const controller = new CenterController('test');
        const snapshot = makeSnapshot();
        applyOpenEffects(
            controller, controller.handleCommand('toggle', snapshot));

        // Tab switch closes overlay.
        const switchedTab = makeSnapshot({
          focused: {
            space: 's1',
            tab: 'tab2',
            pane: 'p2',
            terminal: 't2',
            shown: null,
          },
          panes: [
            {pane: 'p1', terminal: 't1', tab: 'tab1', focused: false},
            {pane: 'p2', terminal: 't2', tab: 'tab2', focused: true},
          ],
          terminals: [
            {address: 't1', state: 'live'},
            {address: 't2', state: 'live'},
          ],
        });
        assert.deepEqual(
            controller.reconcile(switchedTab),
            [{type: 'close', overlayId: 'ov-1'}]);

        // Space switch closes overlay.
        applyOpenEffects(
            controller, controller.handleCommand('toggle', snapshot), 'sp');
        const switchedSpace = makeSnapshot({
          focused: {
            space: 's2',
            tab: 'tab1',
            pane: 'p1',
            terminal: 't1',
            shown: null,
          },
        });
        assert.deepEqual(
            controller.reconcile(switchedSpace),
            [{type: 'close', overlayId: 'sp-1'}]);

        // Terminal exit closes overlay.
        applyOpenEffects(
            controller, controller.handleCommand('toggle', snapshot), 'ex');
        const exitedTerminal = makeSnapshot({
          panes: [],
          terminals: [{address: 't1', state: 'exited'}],
        });
        assert.deepEqual(
            controller.reconcile(exitedTerminal),
            [{type: 'close', overlayId: 'ex-1'}]);
      });

  it('recovers immediately when overlay is closed externally before toggle',
      () => {
        const controller = new CenterController('test');
        const snapshot = makeSnapshot();
        applyOpenEffects(
            controller, controller.handleCommand('toggle', snapshot));
        const closedToken = controller.activeOverlay.token;

        // Sentinel wrote closedToken when user ran overlay.close.
        const afterExternalClose = makeSnapshot({
          runtime: {token: closedToken, viewportWidth: 1920, closedToken},
        });
        const nextToggle = applyOpenEffects(
            controller,
            controller.handleCommand('toggle', afterExternalClose),
            'reopen');
        assert.equal(nextToggle.length, 1);
        assert.equal(nextToggle[0].type, 'open');
        assert.equal(controller.activeOverlay.overlayId, 'reopen-1');
      });

  it('rebuilds only when viewport crosses wide/narrow threshold', () => {
    const controller = new CenterController('test');
    const wide = makeSnapshot({
      runtime: {token: null, viewportWidth: 2560, closedToken: null},
    });
    applyOpenEffects(controller, controller.handleCommand('toggle', wide));
    assert.equal(controller.activeOverlay.mode, 'centered');

    // Still wide (1920 > 1129): flex spacers handle it with zero rebuild.
    const stillWide = makeSnapshot({
      runtime: {token: null, viewportWidth: 1920, closedToken: null},
    });
    assert.deepEqual(controller.reconcile(stillWide), []);

    // Narrow (720 <= 1129): switches to full-width flexible mode.
    const narrow = makeSnapshot({
      runtime: {token: null, viewportWidth: 720, closedToken: null},
    });
    const toNarrow = applyOpenEffects(
        controller, controller.reconcile(narrow), 'narrow');
    assert.equal(toNarrow.length, 2);
    assert.equal(toNarrow[0].type, 'close');
    assert.equal(toNarrow[1].type, 'open');
    assert.equal(controller.activeOverlay.mode, 'full');

    // Widening back above 1129 restores centered mode.
    const backWide = applyOpenEffects(
        controller, controller.reconcile(stillWide), 'wide');
    assert.equal(backWide.length, 2);
    assert.equal(controller.activeOverlay.mode, 'centered');
  });

  it('closes active overlay on off and controller cleanup()', () => {
    const controller = new CenterController('test');
    const snapshot = makeSnapshot();

    assert.deepEqual(controller.handleCommand('off', snapshot), []);

    applyOpenEffects(controller, controller.handleCommand('toggle', snapshot));
    assert.deepEqual(
        controller.handleCommand('off', snapshot),
        [{type: 'close', overlayId: 'ov-1'}]);

    applyOpenEffects(
        controller, controller.handleCommand('toggle', snapshot), 'cl');
    assert.deepEqual(
        controller.cleanup(),
        [{type: 'close', overlayId: 'cl-1'}]);
    assert.equal(controller.activeOverlay, null);
  });

  it('rebuilds open overlay when font_size changes and ignores empty focus',
      () => {
        const controller = new CenterController('test');
        const emptyFocus = makeSnapshot({focused: null, panes: []});
        assert.deepEqual(controller.handleCommand('toggle', emptyFocus), []);

        const snapshot = makeSnapshot();
        applyOpenEffects(
            controller, controller.handleCommand('toggle', snapshot));
        assert.equal(controller.activeOverlay.targetPx, DEFAULT_132_PX);

        const largerFont = makeSnapshot({
          settings: {
            font_size: 18,
            terminal_cell_width: 1,
            terminal_padding: [10, 6],
            zoom: 1,
          },
        });
        const resizeEffects = applyOpenEffects(
            controller, controller.reconcile(largerFont), 'font');
        assert.equal(resizeEffects.length, 2);
        assert.equal(resizeEffects[0].type, 'close');
        assert.equal(resizeEffects[1].type, 'open');
        assert.ok(controller.activeOverlay.targetPx > DEFAULT_132_PX);
      });

  it('closes auto-opened overlay when auto is toggled off', () => {
    const controller = new CenterController('test');
    const snapshot = makeSnapshot();
    const enableEffects = applyOpenEffects(
        controller, controller.handleCommand('auto', snapshot));
    assert.deepEqual(enableEffects[0].config, {autoCenter: true});
    assert.equal(controller.activeOverlay.auto, true);

    const disableEffects = controller.handleCommand(
        'auto', makeSnapshot({config: enableEffects[0].config}));
    assert.deepEqual(disableEffects[0].config, {autoCenter: false});
    assert.deepEqual(disableEffects[1], {type: 'close', overlayId: 'ov-1'});
    assert.equal(controller.activeOverlay, null);
  });

  it('closes first on auto-center tab switch with stale overlay focus', () => {
    const controller = new CenterController('test');
    const autoConfig = {autoCenter: true};
    const tab1 = makeSnapshot({config: autoConfig});
    applyOpenEffects(controller, controller.reconcile(tab1), 'tab1');
    assert.equal(controller.activeOverlay.terminal, 't1');

    // Exact herdr-app publish_model payload while o1 is still open on tab2:
    // pane is null and terminal still names o1's terminal t1.
    const staleSwitchToTab2 = makeSnapshot({
      focused: {
        space: 's1',
        tab: 'tab2',
        pane: null,
        terminal: 't1',
        shown: null,
      },
      panes: [
        {pane: 'p1', terminal: 't1', tab: 'tab1', focused: false},
        {pane: 'p2', terminal: 't2', tab: 'tab2', focused: false},
      ],
      terminals: [
        {address: 't1', state: 'live'},
        {address: 't2', state: 'live'},
      ],
      config: autoConfig,
    });
    const step1 = controller.reconcile(staleSwitchToTab2);
    assert.deepEqual(step1, [{type: 'close', overlayId: 'tab1-1'}]);
    assert.equal(controller.activeOverlay, null);

    // After remove_overlay restores focus, tab2's real pane publishes.
    const realFocusTab2 = makeSnapshot({
      focused: {
        space: 's1',
        tab: 'tab2',
        pane: 'p2',
        terminal: 't2',
        shown: null,
      },
      panes: [
        {pane: 'p1', terminal: 't1', tab: 'tab1', focused: false},
        {pane: 'p2', terminal: 't2', tab: 'tab2', focused: true},
      ],
      terminals: [
        {address: 't1', state: 'live'},
        {address: 't2', state: 'live'},
      ],
      config: autoConfig,
    });
    const step2 = applyOpenEffects(
        controller, controller.reconcile(realFocusTab2), 'tab2');
    assert.equal(step2.length, 1);
    assert.equal(step2[0].type, 'open');
    assert.equal(controller.activeOverlay.terminal, 't2');

    // Switching to a mod-only tab closes tab2's overlay and skips re-opening.
    const staleSwitchToModTab = makeSnapshot({
      focused: {
        space: 's1',
        tab: 'tab3',
        pane: null,
        terminal: 't2',
        shown: null,
      },
      panes: [
        {pane: 'p1', terminal: 't1', tab: 'tab1', focused: false},
        {pane: 'p2', terminal: 't2', tab: 'tab2', focused: false},
        {pane: 'p3', terminal: null, mod: 'files', tab: 'tab3', focused: false},
      ],
      terminals: [
        {address: 't1', state: 'live'},
        {address: 't2', state: 'live'},
      ],
      config: autoConfig,
    });
    assert.deepEqual(
        controller.reconcile(staleSwitchToModTab),
        [{type: 'close', overlayId: 'tab2-1'}]);

    const realFocusModTab = makeSnapshot({
      focused: {
        space: 's1',
        tab: 'tab3',
        pane: 'p3',
        terminal: null,
        shown: null,
      },
      panes: [
        {pane: 'p1', terminal: 't1', tab: 'tab1', focused: false},
        {pane: 'p2', terminal: 't2', tab: 'tab2', focused: false},
        {pane: 'p3', terminal: null, mod: 'files', tab: 'tab3', focused: true},
      ],
      terminals: [
        {address: 't1', state: 'live'},
        {address: 't2', state: 'live'},
      ],
      config: autoConfig,
    });
    assert.deepEqual(controller.reconcile(realFocusModTab), []);
    assert.equal(controller.activeOverlay, null);
  });
});
