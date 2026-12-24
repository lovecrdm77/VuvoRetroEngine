'use strict';
// Run in the player WebView with a disposable test game. Return every button's
// coordinates so a host can also compare orientations and restored modes.
module.exports = function checkKeyboard() {
  const root = document.getElementById('console'), keyboard = document.getElementById('keyboard');
  const keys = document.getElementById('keys');
  const positions = () => Object.fromEntries([...root.querySelectorAll('.wing [data-key],.wing [data-dpad],.wing [data-stick],.deck button')]
    .filter(b => !b.hidden && b.offsetWidth).map(b => {
      const r = b.getBoundingClientRect();
      return [b.dataset.key || b.id || 'dpad',[r.x,r.y,r.width,r.height]];
    }));
  const initial = positions(), steps = [];
  if (keys.hidden) return {initial,steps};
  for (let i=0;i<10;i++) {
    for (const mode of ['few','full','pad']) {
      keys.click();
      if (RetroKeyboard.mode() !== mode) throw Error('expected '+mode);
      // Flush layout at each transition, including the hidden pad.
      keyboard.getBoundingClientRect();
    }
    const now = positions();
    const delta = Math.max(...Object.entries(initial).flatMap(([name,rect]) => rect.map((n,j) => Math.abs(n-now[name][j]))));
    if (delta > 1 || Object.keys(initial).length !== Object.keys(now).length) throw Error('pad moved '+delta);
    steps.push(delta);
  }
  return {initial,steps};
};