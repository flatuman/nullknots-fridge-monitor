import { NULLKNOTS_NAME, NULLKNOTS_URL } from '../../../src/shared/brand';

/** Hardcoded product credit. Not configurable and not loaded from Settings. */
export function SiteFooter() {
  return (
    <footer class="nk-footer">
      <a href={NULLKNOTS_URL} target="_blank" rel="noopener noreferrer">
        <img src="/brand/nullknots-footer.svg" alt={NULLKNOTS_NAME} />
        <span>Developed by {NULLKNOTS_NAME}</span>
        <span class="nk-footer__url">nullknots.com</span>
      </a>
    </footer>
  );
}
