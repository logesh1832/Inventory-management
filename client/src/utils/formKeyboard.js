/**
 * Keyboard navigation helpers for mouse-free form entry.
 */

const FOCUSABLE_SELECTOR = [
  'input:not([type="hidden"]):not([disabled]):not([tabindex="-1"])',
  'select:not([disabled]):not([tabindex="-1"])',
  'textarea:not([disabled]):not([tabindex="-1"])',
  'button:not([disabled]):not([tabindex="-1"])',
  '[tabindex]:not([tabindex="-1"]):not([disabled])',
].join(', ');

export const getFocusableElements = (container, { includeSkipEnter = false } = {}) => {
  if (!container) return [];
  return Array.from(container.querySelectorAll(FOCUSABLE_SELECTOR)).filter((el) => {
    if (!includeSkipEnter && el.dataset?.skipEnter === 'true') return false;
    if (el.closest('.sr-only') || el.classList.contains('sr-only')) return false;
    const style = window.getComputedStyle(el);
    return style.display !== 'none' && style.visibility !== 'hidden' && (el.offsetWidth > 0 || el.offsetHeight > 0 || el.getClientRects().length > 0);
  });
};

export const focusNextInContainer = (currentEl, container) => {
  const root = container || currentEl?.closest('form');
  if (!root || !currentEl) return false;
  const focusables = getFocusableElements(root);
  const idx = focusables.indexOf(currentEl);
  if (idx >= 0 && idx < focusables.length - 1) {
    focusables[idx + 1].focus();
    return true;
  }
  return false;
};

/**
 * Form-level onKeyDown handler:
 * - Shift+Enter submits the form from anywhere (unless inside a button where Enter submits anyway)
 * - Enter inside <input> (except submit/button/file) or <textarea> advances to next focusable field
 *   (use Alt+Enter inside <textarea> if a newline is needed)
 */
export const handleFormKeyDown = (e, { formRef, onSubmit } = {}) => {
  const target = e.target;
  const tag = target?.tagName;

  if (e.key === 'Enter' && e.shiftKey) {
    // Allow Shift+Enter in textarea? User wants Shift+Enter to save across forms, Alt+Enter for newline.
    e.preventDefault();
    e.stopPropagation();
    if (onSubmit) onSubmit(e);
    else formRef?.current?.requestSubmit();
    return;
  }

  if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey && !e.altKey) {
    if (tag === 'TEXTAREA') {
      e.preventDefault();
      focusNextInContainer(target, formRef?.current || target.closest('form'));
      return;
    }
    if (tag === 'INPUT') {
      const type = (target.type || 'text').toLowerCase();
      if (type !== 'submit' && type !== 'button' && type !== 'file' && type !== 'checkbox' && type !== 'radio') {
        // Don't hijack if caller already handled preventDefault
        if (!e.defaultPrevented) {
          const moved = focusNextInContainer(target, formRef?.current || target.closest('form'));
          if (moved) e.preventDefault();
        }
      }
    }
  }
};
