/* ============================================================
   nav.js — Sidebar active state management
   Sets .active on the current page's nav link.
   ============================================================ */

(function () {
  const page = window.location.pathname.split('/').pop() || 'index.html';

  document.querySelectorAll('.nav-item').forEach(link => {
    const href = link.getAttribute('href') || '';
    const target = href.split('/').pop();

    // match current page filename
    if (
      (page === 'index.html' && (target === 'index.html' || target === '')) ||
      (page !== 'index.html' && target === page)
    ) {
      link.classList.add('active');
    }
  });
})();
