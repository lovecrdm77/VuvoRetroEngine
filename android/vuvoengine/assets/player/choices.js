// One listbox for the library and the player's modal dialog.
(() => {
  'use strict';
  let active, serial = 0;
  function close(focus = false) {
    if (!active) return false;
    const {button,list} = active;
    active = null;
    list.hidden = true;
    button.setAttribute('aria-expanded','false');
    if (focus && button.isConnected) button.focus({preventScroll:true});
    return true;
  }
  function focusOption(option) {
    if (!option) return;
    const list = option.parentNode;
    option.focus({preventScroll:true});
    if (option.offsetTop < list.scrollTop) list.scrollTop = option.offsetTop;
    else if (option.offsetTop + option.offsetHeight > list.scrollTop + list.clientHeight)
      list.scrollTop = option.offsetTop + option.offsetHeight - list.clientHeight;
  }
  function bind(button,list) {
    list.id ||= 'choices-'+(++serial);
    button.type = 'button';
    button.classList.add('picker');
    button.setAttribute('aria-haspopup','listbox');
    button.setAttribute('aria-expanded','false');
    button.setAttribute('aria-controls',list.id);
    list.classList.add('pickList');
    list.setAttribute('role','listbox');
    list.hidden = true;
    function open() {
      close();
      const parent = button.closest('dialog') || document.body;
      if (list.parentNode !== parent) parent.append(list);
      active = {button,list};
      const r = button.getBoundingClientRect();
      const height = window.visualViewport?.height || innerHeight, width = window.visualViewport?.width || innerWidth;
      const room = height-r.bottom-10, above = r.top-10;
      list.hidden = false;
      Object.assign(list.style,{width:'max-content',minWidth:Math.min(width-12,r.width+16)+'px',maxWidth:(width-12)+'px',maxHeight:'none'});
      const up = list.offsetHeight > room && above > room;
      Object.assign(list.style,{left:Math.max(6,Math.min(r.left,width-6-list.offsetWidth))+'px',
        maxHeight:Math.max(0,up?above:room)+'px',top:up?'auto':r.bottom+4+'px',bottom:up?innerHeight-r.top+4+'px':'auto'});
      button.setAttribute('aria-expanded','true');
      focusOption(list.querySelector('[aria-selected=true]') || list.firstElementChild);
    }
    button.onclick = () => active?.button === button ? close(true) : open();
    button.onkeydown = e => {
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); open(); }
    };
    list.onkeydown = e => {
      const options = [...list.children], i = options.indexOf(e.target), n = options.length;
      const next = {ArrowDown:(i+1)%n,ArrowUp:(i+n-1)%n,Home:0,End:n-1}[e.key];
      if (next !== undefined) { e.preventDefault(); focusOption(options[next]); }
      if (e.key === 'Tab') close(true);
    };
    return open;
  }
  function create(label,choices,value,change) {
    const button = document.createElement('button'), list = document.createElement('div');
    const text = document.createElement('span');
    button.append(text);
    list.setAttribute('aria-label',label);
    bind(button,list);
    function set(v) {
      button.value = v;
      for (const b of list.children) {
        const selected = b.value === button.value;
        b.setAttribute('aria-selected',String(selected));
        if (selected) text.textContent = b.textContent;
      }
      button.setAttribute('aria-label',label+' · '+text.textContent);
    }
    for (const [v,name] of choices) {
      const b = document.createElement('button');
      b.type = 'button';
      b.setAttribute('role','option');
      b.tabIndex = -1;
      b.textContent = name;
      b.value = v;
      b.onclick = () => {
        close(true);
        if (b.value === button.value) return;
        const previous = button.value;
        const result = change(b.value);
        if (result === false) return;
        set(b.value);
        Promise.resolve(result).then(ok => { if (ok === false && button.value === b.value) set(previous); });
      };
      list.append(b);
    }
    set(value);
    return button;
  }
  for (const type of ['pointerdown','focusin','scroll']) addEventListener(type,e => {
    if (active && !active.list.contains(e.target) && !active.button.contains(e.target)) close();
  },true);
  for (const type of ['resize','blur']) addEventListener(type,() => close());
  addEventListener('keydown',e => {
    if (e.key === 'Escape' && close(true)) { e.preventDefault(); e.stopImmediatePropagation(); }
  },true);
  function clear() {
    close();
    for (const list of document.querySelectorAll('dialog > .pickList')) list.remove();
  }
  globalThis.RetroChoices = Object.freeze({create,bind,close,clear});
})();
