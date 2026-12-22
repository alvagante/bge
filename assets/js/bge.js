(() => {
  // Header: stato "scrolled" per ombra e sfondo pieno
  const header = document.querySelector('.site-header');
  if (header) {
    const onScroll = () => header.classList.toggle('is-scrolled', window.scrollY > 8);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
  }

  // Player della puntata: parte dal minuto scelto con un capitolo o con #t=<secondi>.
  // Se non è attivo (es. bloccato dal consenso cookie) i capitoli restano link a YouTube.
  const player = document.querySelector('.detail-hero iframe.video');
  const chapters = [...document.querySelectorAll('[data-chapter]')];
  const playFrom = seconds => {
    if (!player || !player.src.startsWith('https://www.youtube.com/embed/')) return false;
    const url = new URL(player.src);
    url.searchParams.set('start', seconds);
    url.searchParams.set('autoplay', '1');
    // replace() evita di aggiungere una voce alla cronologia a ogni salto
    player.contentWindow.location.replace(url.href);
    chapters.forEach(c => c.removeAttribute('aria-current'));
    const current = chapters.filter(c => Number(c.dataset.chapter) <= seconds).pop();
    if (current) current.setAttribute('aria-current', 'true');
    player.closest('.video-frame').scrollIntoView({ behavior: 'smooth', block: 'start' });
    return true;
  };
  chapters.forEach(link => link.addEventListener('click', e => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    if (playFrom(Number(link.dataset.chapter))) e.preventDefault();
  }));
  const playFromHash = () => {
    const match = location.hash.match(/^#t=(\d+)$/);
    if (match) playFrom(Number(match[1]));
  };
  playFromHash();
  window.addEventListener('hashchange', playFromHash);

  // Filtro testuale per le liste (episodi, geek)
  const norm = s => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

  document.querySelectorAll('[data-filter-input]').forEach(input => {
    const scope = document.querySelector(input.dataset.filterInput);
    if (!scope) return;
    const items = [...scope.querySelectorAll('[data-filter-item]')];
    const groups = [...scope.querySelectorAll('[data-filter-group]')];
    const counter = input.dataset.filterCount && document.querySelector(input.dataset.filterCount);
    const empty = scope.querySelector('[data-filter-empty]');
    const texts = new Map(items.map(i => [i, norm(i.textContent)]));

    const run = () => {
      const terms = norm(input.value).split(/\s+/).filter(Boolean);
      let shown = 0;
      items.forEach(i => {
        const ok = terms.every(t => texts.get(i).includes(t));
        i.hidden = !ok;
        if (ok) shown++;
      });
      groups.forEach(g => { g.hidden = !g.querySelector('[data-filter-item]:not([hidden])'); });
      if (counter) counter.textContent = shown;
      if (empty) empty.hidden = shown > 0;
    };

    input.addEventListener('input', run);

    // "/" porta il focus sulla ricerca, Esc la svuota
    document.addEventListener('keydown', e => {
      if (e.key === '/' && document.activeElement !== input && !/input|textarea/i.test(document.activeElement.tagName)) {
        e.preventDefault();
        input.focus();
      } else if (e.key === 'Escape' && document.activeElement === input) {
        input.value = '';
        run();
      }
    });
  });
})();
