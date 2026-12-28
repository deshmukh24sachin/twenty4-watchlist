// ==========================================================================
// twenty4 — View Router & Transition Manager
// Provides smooth Landing <-> Tab and Tab <-> Tab transitions with hooks
// ready for future complex animated pages (View Transitions / CSS / GSAP).
// ==========================================================================

export class TransitionManager {
  constructor(stageEl) {
    this.stageEl = stageEl;
    this.hooks = { before: [], after: [] };
  }

  onBefore(fn) {
    this.hooks.before.push(fn);
  }

  onAfter(fn) {
    this.hooks.after.push(fn);
  }

  applyPreset(preset) {
    document.body.dataset.transitionPreset = preset || 'fade-slide';
  }

  /**
   * Perform a view transition between Landing and Tab or Tab and Tab.
   * @param {string} direction - 'forward' | 'back' | 'left' | 'right'
   * @param {Function} renderFn - Synchronous DOM update function
   */
  navigate(direction, renderFn) {
    const preset = document.body.dataset.transitionPreset || 'fade-slide';
    this.hooks.before.forEach(fn => fn({ direction, preset }));

    const runWithCssFallback = () => {
      renderFn();
      if (preset !== 'none' && this.stageEl) {
        this.stageEl.classList.remove(
          'view-enter-forward',
          'view-enter-back',
          'view-enter-left',
          'view-enter-right'
        );
        // Trigger reflow so animation replays cleanly
        void this.stageEl.offsetWidth;
        this.stageEl.classList.add(`view-enter-${direction}`);
      }
      this.hooks.after.forEach(fn => fn({ direction, preset }));
    };

    if (preset !== 'none' && typeof document.startViewTransition === 'function') {
      try {
        const vt = document.startViewTransition(() => {
          renderFn();
        });
        vt.finished.finally(() => {
          this.hooks.after.forEach(fn => fn({ direction, preset }));
        });
        return;
      } catch {
        // Fallback to CSS keyframe transition
      }
    }

    runWithCssFallback();
  }
}
