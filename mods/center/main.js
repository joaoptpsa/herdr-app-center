// Copyright 2026 João Sá.
// SPDX-License-Identifier: MIT

/**
 * @fileoverview Herdr desktop mod that centers the active terminal on wide
 * screens using a frameless dialog overlay without modifying shipped layouts.
 */

import {View, div} from 'gpui-kit';
import {appHome, checking, closeOverlay, focused, nextCommand, openOverlay, panes, props, readTextFile, setShared, settings, shared, terminals, theme} from 'herdr';
import {CONFIG_SHARED_KEY, CenterController, RESIZE_DEBOUNCE_MS, RUNTIME_SHARED_KEY, VIEWPORT_CHANGE_THRESHOLD_PX, buildConfigFilePath, normalizeRuntime, parseFileConfig} from './logic.js';

/**
 * Mod entry point serving both the invisible kept controller window and the
 * 1 px viewport/lifecycle sentinel inside the centered dialog overlay.
 * @extends {View}
 */
export default class CenterMod extends View {
  /**
   * Initializes all view fields before `init()` runs.
   * @param {?Object=} initialProps
   */
  constructor(initialProps) {
    super(initialProps);
    /** @type {string} */
    this.role_ = 'controller';
    /** @type {?string} */
    this.token_ = null;
    /** @type {!CenterController} */
    this.controller_ = new CenterController(Date.now().toString(36));
    /** @type {!Object} */
    this.fileConfig_ = {};
    /** @type {?number} */
    this.lastViewportWidth_ = null;
    /** @type {number} */
    this.resizeSequence_ = 0;
    /** @type {boolean} */
    this.closed_ = false;
  }

  /**
   * Starts the command loop for the controller copy, or prepares the sentinel.
   * @override
   * @param {?Object} initialProps
   * @param {!Object} cx
   */
  init(initialProps, cx) {
    const resolvedProps = initialProps || props() || {};
    this.role_ = resolvedProps.role === 'sentinel' ? 'sentinel' : 'controller';
    this.token_ = typeof resolvedProps.token === 'string'
        ? resolvedProps.token
        : null;
    this.closed_ = false;
    if (checking() || this.role_ !== 'controller') {
      return;
    }
    const existingRuntime = normalizeRuntime(shared(RUNTIME_SHARED_KEY));
    setShared(RUNTIME_SHARED_KEY, {
      token: null,
      viewportWidth: existingRuntime.viewportWidth,
      closedToken: null,
    });
    cx.spawn(async () => {
      await this.reloadFileConfig_();
      if (this.closed_) {
        return;
      }
      const initialSnapshot = this.readSnapshot_();
      const initialEffects = this.controller_.reconcile(initialSnapshot);
      this.applyEffects_(initialEffects);
      for (;;) {
        const command = await nextCommand();
        if (this.closed_) {
          return;
        }
        await this.reloadFileConfig_();
        if (this.closed_) {
          return;
        }
        const snapshot = this.readSnapshot_();
        const effects = this.controller_.handleCommand(command, snapshot);
        this.applyEffects_(effects);
      }
    });
  }

  /**
   * Reloads `${appHome()}/center.json`, falling back to `{}` when absent or
   * invalid. Guarded so `readTextFile` never runs under `herdr-app check`.
   * @return {!Promise<void>}
   */
  async reloadFileConfig_() {
    if (checking()) {
      return;
    }
    const configPath = buildConfigFilePath(appHome());
    if (!configPath) {
      this.fileConfig_ = {};
      return;
    }
    try {
      const rawText = await readTextFile(configPath);
      this.fileConfig_ = parseFileConfig(rawText);
    } catch (error) {
      this.fileConfig_ = {};
    }
  }

  /**
   * Reads every live Herdr snapshot needed for controller reconciliation.
   * @return {!Object}
   */
  readSnapshot_() {
    return {
      focused: focused(),
      panes: panes(),
      terminals: terminals(),
      settings: settings(),
      fileConfig: this.fileConfig_,
      config: shared(CONFIG_SHARED_KEY),
      runtime: shared(RUNTIME_SHARED_KEY),
    };
  }

  /**
   * Executes declarative effects returned by `CenterController`.
   * @param {!Array<!Object>} effects
   */
  applyEffects_(effects) {
    for (const effect of effects) {
      if (effect.type === 'saveConfig') {
        setShared(CONFIG_SHARED_KEY, effect.config);
        continue;
      }
      if (effect.type === 'close') {
        closeOverlay(effect.overlayId);
        continue;
      }
      if (effect.type === 'open') {
        const overlayId = openOverlay(effect.spec);
        this.controller_.markOpened(overlayId, effect.meta);
      }
    }
  }

  /**
   * Publishes measured viewport width from the sentinel strip with debouncing.
   * @param {!{width: number, height: number}} size
   * @param {!Object} cx
   */
  handleSentinelSize_(size, cx) {
    if (checking() || this.closed_) {
      return;
    }
    const measuredWidth = Math.round(size.width);
    if (!Number.isFinite(measuredWidth) || measuredWidth <= 0) {
      return;
    }
    if (this.lastViewportWidth_ === null) {
      this.publishViewportWidth_(measuredWidth);
      return;
    }
    const delta = Math.abs(measuredWidth - this.lastViewportWidth_);
    if (delta < VIEWPORT_CHANGE_THRESHOLD_PX) {
      return;
    }
    this.resizeSequence_ += 1;
    const sequence = this.resizeSequence_;
    cx.timer.after(RESIZE_DEBOUNCE_MS, () => {
      if (this.closed_ || sequence !== this.resizeSequence_) {
        return;
      }
      this.publishViewportWidth_(measuredWidth);
    });
  }

  /**
   * Writes the measured viewport width to shared runtime state.
   * @param {number} measuredWidth
   */
  publishViewportWidth_(measuredWidth) {
    this.lastViewportWidth_ = measuredWidth;
    const current = normalizeRuntime(shared(RUNTIME_SHARED_KEY));
    setShared(RUNTIME_SHARED_KEY, {
      token: this.token_,
      viewportWidth: measuredWidth,
      closedToken: current.closedToken,
    });
  }

  /**
   * Cleans up any active centered overlay or notifies controller on exit.
   * @override
   * @return {!Promise<void>}
   */
  async close() {
    if (checking() || this.closed_) {
      return;
    }
    this.closed_ = true;
    if (this.role_ === 'sentinel') {
      const current = normalizeRuntime(shared(RUNTIME_SHARED_KEY));
      setShared(RUNTIME_SHARED_KEY, {
        token: current.token,
        viewportWidth: current.viewportWidth,
        closedToken: this.token_,
      });
      return;
    }
    this.applyEffects_(this.controller_.cleanup());
  }

  /**
   * Renders the invisible controller or the 1 px viewport sentinel strip.
   * @override
   * @return {!Object}
   */
  render() {
    if (checking()) {
      return div();
    }
    if (this.role_ === 'sentinel') {
      const colors = theme();
      return div()
          .id('center-sentinel')
          .w_full()
          .h_full()
          .bg(colors.background)
          .on_size_change((size, cx) => this.handleSentinelSize_(size, cx));
    }
    const snapshot = this.readSnapshot_();
    const effects = this.controller_.reconcile(snapshot);
    this.applyEffects_(effects);
    return div();
  }
}
