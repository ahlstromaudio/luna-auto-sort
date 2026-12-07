// Session Prep: the first-run tour. A few steps, each pointing at one part of the window, with
// Back, Next and Skip. Shown once (settings.tutorialSeen), and again from the ? button or
// Settings > Help. The steps are plain data (tested against index.html); `create` draws them.
(() => {
  /** Each step: `target` is an element id (none: a centered card), `tab` the view to show. */
  const STEPS = [
    {
      title: 'Welcome to Session Prep',
      text: 'Session Prep gets a mix session ready: it starts the session from your template, brings the stems in, sorts them into your folders, and can set clip gain, tempo and key and tidy the names. Here is a one-minute tour.',
    },
    {
      target: 'tab-newmix',
      tab: 'newmix',
      title: 'New Mix',
      text: 'Start a mix in one go: pick your mix template, type the artist and song, choose the stems, and press Create mix. Session Prep makes the session, imports and sorts the stems, sets the tempo and key, and saves it.',
    },
    {
      target: 'tab-import',
      tab: 'import',
      title: 'Import',
      text: 'Bring stems into the session that is open. Each file is checked first: fake stereo, audio on one side only, L/R pairs, silent files, duplicates. You choose how each one comes in.',
    },
    {
      target: 'tab-sort',
      tab: 'sort',
      title: 'Tracks',
      text: 'Every track, the instrument it was taken for, and the folder it will go to. Change either one if it is wrong; Session Prep can learn a keyword from your fix. Sort moves them all as one undo step.',
    },
    {
      target: 'preset',
      tab: 'sort',
      title: 'Presets',
      text: 'A preset holds the rules for which folder gets what. On the Presets tab, "Build from this session\'s folders" turns your template into one. On New Mix you can attach a preset to each template.',
    },
    {
      target: 'autoLabel',
      tab: 'sort',
      title: 'Auto-sort',
      text: 'With this on, tracks you bring in with LUNA\'s own import or by dragging onto the timeline are sorted as soon as LUNA has analyzed them, and cleaned up and gain staged when those are switched on.',
    },
    {
      target: 'tab-settings',
      tab: 'settings',
      title: 'Settings',
      text: 'Gain staging (off until you switch it on), name cleanup, track order inside folders, and what happens to tempo and key after a sort.',
    },
    {
      target: 'help',
      title: "That's it",
      text: 'Press ? to take this tour again, or use Settings > Help.',
    },
  ];

  /**
   * The tour over the page. `showTab(name)` switches views; `onDone()` runs when the tour ends
   * (finished or skipped). -> { start(), stop(), running }.
   */
  function create({ showTab = () => {}, onDone = () => {}, doc = document } = {}) {
    let i = 0;
    let root = null;
    let ring = null;
    let card = null;
    const keys = (e) => {
      if (e.key === 'Escape') stop();
      else if (e.key === 'ArrowRight' || e.key === 'Enter') go(i + 1);
      else if (e.key === 'ArrowLeft') go(i - 1);
      else return;
      e.preventDefault();
    };
    const place = () => {
      const step = STEPS[i];
      const el = step.target ? doc.getElementById(step.target) : null;
      const W = doc.documentElement.clientWidth;
      const H = doc.documentElement.clientHeight;
      card.style.maxWidth = `${Math.min(380, W - 24)}px`;
      if (!el || !el.getClientRects().length) {
        ring.hidden = true;
        root.classList.add('dim');
        card.style.left = `${Math.max(12, (W - card.offsetWidth) / 2)}px`;
        card.style.top = `${Math.max(12, (H - card.offsetHeight) / 2)}px`;
        return;
      }
      root.classList.remove('dim');
      const r = el.getBoundingClientRect();
      const pad = 4;
      ring.hidden = false;
      Object.assign(ring.style, { left: `${r.left - pad}px`, top: `${r.top - pad}px`, width: `${r.width + pad * 2}px`, height: `${r.height + pad * 2}px` });
      const below = r.bottom + 12;
      const top = below + card.offsetHeight <= H - 8 ? below : Math.max(8, r.top - 12 - card.offsetHeight);
      card.style.top = `${top}px`;
      card.style.left = `${Math.min(Math.max(12, r.left), W - card.offsetWidth - 12)}px`;
    };
    function go(n) {
      if (n >= STEPS.length) return stop();
      i = Math.max(0, n);
      const step = STEPS[i];
      if (step.tab) showTab(step.tab);
      card.querySelector('.tour-count').textContent = `${i + 1} of ${STEPS.length}`;
      card.querySelector('.tour-title').textContent = step.title;
      card.querySelector('.tour-text').textContent = step.text;
      card.querySelector('.tour-back').hidden = i === 0;
      card.querySelector('.tour-skip').hidden = i === STEPS.length - 1;
      const next = card.querySelector('.tour-next');
      next.textContent = i === STEPS.length - 1 ? 'Done' : i === 0 ? 'Show me' : 'Next';
      place();
      next.focus();
    }
    function start() {
      if (root) return go(0);
      root = doc.createElement('div');
      root.id = 'tour';
      root.setAttribute('role', 'dialog');
      root.setAttribute('aria-modal', 'true');
      root.setAttribute('aria-labelledby', 'tourTitle');
      ring = doc.createElement('div');
      ring.className = 'tour-ring';
      card = doc.createElement('div');
      card.className = 'tour-card';
      card.innerHTML = '<div class="tour-count"></div><div class="tour-title" id="tourTitle"></div><p class="tour-text"></p>' +
        '<div class="row"><button class="tour-skip">Skip tour</button><span class="tour-gap"></span><button class="tour-back">Back</button><button class="tour-next primary">Next</button></div>';
      card.querySelector('.tour-skip').onclick = () => stop();
      card.querySelector('.tour-back').onclick = () => go(i - 1);
      card.querySelector('.tour-next').onclick = () => go(i + 1);
      const shade = doc.createElement('div');
      shade.className = 'tour-shade';
      root.append(shade, ring, card);
      doc.body.appendChild(root);
      doc.addEventListener('keydown', keys, true);
      addEventListener('resize', place);
      go(0);
    }
    function stop() {
      if (!root) return;
      doc.removeEventListener('keydown', keys, true);
      removeEventListener('resize', place);
      root.remove();
      root = null;
      showTab('sort');
      onDone();
    }
    return { start, stop, get running() { return !!root; } };
  }

  globalThis.Tutorial = { STEPS, create };
})();
