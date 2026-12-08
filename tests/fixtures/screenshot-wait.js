(async () => {
  if (typeof session === 'undefined' || !session || displayOrder.length < 9) return false;
  /* The first-run tour opens once preferences load; the screenshot shows the window without it. */
  if (document.getElementById('tour')) { tour().stop(); return false; }
  if (!settings.tutorialSeen) return false;
  if (!window.__s) {
    window.__s = 1;
    await session.buses.membersReady?.();
    $('fromSession').click();
    const p = settings.presets[settings.presets.length - 1];
    p.name = 'Ahlstrom Audio Mix 2026';
    renderPresetPicker();
    choosePreset(p.name);
    showTab('sort');
    await refreshSong({ force: true });
    $('song').open = false;
    render();
    await new Promise(r => setTimeout(r, 1200));
    say('');
    window.__done = 1;
  }
  return !!window.__done;
})()
