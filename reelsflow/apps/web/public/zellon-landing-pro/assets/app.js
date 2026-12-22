(() => {
  'use strict';
  const root = document.documentElement;
  const buttons = [...document.querySelectorAll('[data-theme-control]')];
  function applyTheme(theme) {
    root.dataset.theme = theme;
    buttons.forEach(button=>{
      const label = theme === 'dark' ? button.dataset.light : button.dataset.dark;
      button.setAttribute('aria-label',label);
      button.setAttribute('aria-pressed',String(theme==='dark'));
      button.textContent = button.classList.contains('mobile-theme') ? label : (theme === 'dark' ? '☀' : '☾');
    });
  }
  let preference = 'dark';
  try { preference = localStorage.getItem('zellon-landing-theme') || 'dark'; } catch {}
  applyTheme(preference === 'dark' ? 'dark' : 'light');
  buttons.forEach(button=>button.addEventListener('click', () => {
    const next = root.dataset.theme === 'dark' ? 'light' : 'dark';
    applyTheme(next);
    try { localStorage.setItem('zellon-landing-theme', next); } catch {}
  }));
  const tabs = [...document.querySelectorAll('[role="tab"]')];
  const panel = document.getElementById('demo-panel');
  const title = document.getElementById('demo-title');
  const content = document.getElementById('demo-copy');
  const image = document.getElementById('demo-image');
  function activate(tab, focus = false) {
    tabs.forEach(t => {t.setAttribute('aria-selected', String(t === tab)); t.tabIndex = t === tab ? 0 : -1;});
    panel.setAttribute('aria-labelledby',tab.id);
    title.textContent=tab.dataset.title;
    content.textContent=tab.dataset.copy;
    image.alt=tab.dataset.alt;
    image.src=tab.dataset.src;
    document.getElementById('screen-label').textContent=tab.dataset.name;
    if(focus)tab.focus();
  }
  tabs.forEach((tab,i)=>{
    tab.addEventListener('click',()=>activate(tab));
    tab.addEventListener('keydown',e=>{
      let n;
      if(e.key==='ArrowRight'||e.key==='ArrowDown')n=(i+1)%tabs.length;
      else if(e.key==='ArrowLeft'||e.key==='ArrowUp')n=(i-1+tabs.length)%tabs.length;
      else if(e.key==='Home')n=0;
      else if(e.key==='End')n=tabs.length-1;
      else return;
      e.preventDefault();activate(tabs[n],true);
    });
  });
  // The manual preview variant never logs, assigns or persists a visitor.
  if(new URLSearchParams(location.search).get('variant') === 'b'){
    const headline=document.querySelector('[data-experiment="hero_headline"]');
    if(headline){document.getElementById('hero-first').textContent=headline.dataset.variantBFirst;document.getElementById('hero-second').textContent=headline.dataset.variantBSecond;}
  }
  document.querySelectorAll('[data-show-tab]').forEach(link=>{
    link.addEventListener('click',()=>{
      const tab=document.getElementById('tab-'+link.dataset.showTab);
      if(tab){activate(tab);requestAnimationFrame(()=>tab.focus({preventScroll:true}));}
    });
  });
  const stage = document.querySelector('[data-tilt]');
  const motion = matchMedia('(prefers-reduced-motion: no-preference) and (pointer: fine)');
  if (stage) {
    let raf = null;
    const frame = stage.querySelector('.hero-frame');
    const reset = () => {
      if (raf !== null) cancelAnimationFrame(raf);
      raf = null;
      frame.style.removeProperty('--tilt-x');
      frame.style.removeProperty('--tilt-y');
    };
    stage.addEventListener('pointermove', e => {
      if (!motion.matches || e.pointerType === 'touch') return;
      if (raf !== null) cancelAnimationFrame(raf);
      const bounds = stage.getBoundingClientRect();
      const x = (e.clientX - bounds.left) / bounds.width - .5;
      const y = (e.clientY - bounds.top) / bounds.height - .5;
      raf = requestAnimationFrame(() => {
        frame.style.setProperty('--tilt-x', (-y * 5).toFixed(2) + 'deg');
        frame.style.setProperty('--tilt-y', (x * 7).toFixed(2) + 'deg');
        raf = null;
      });
    }, {passive:true});
    stage.addEventListener('pointerleave', reset);
    motion.addEventListener?.('change', reset);
  }
  // Native modal adds readable full-screen image inspection and native Escape/focus handling.
  const dialog = document.getElementById('image-dialog');
  const dialogImage = document.getElementById('dialog-image');
  const dialogTitle = document.getElementById('dialog-title');
  let trigger = null;
  document.querySelectorAll('[data-zoom]').forEach(button => button.addEventListener('click', () => {
    const source = document.getElementById(button.dataset.zoom);
    if (!source || !dialog?.showModal) return;
    trigger = button;
    dialogImage.src = source.src;
    dialogImage.alt = source.alt;
    dialogTitle.textContent = source.alt;
    dialog.showModal();
    dialog.querySelector('.dialog-close').focus();
  }));
  dialog?.querySelector('.dialog-close').addEventListener('click', () => dialog.close());
  dialog?.addEventListener('click', e => {
    if (e.target !== dialog) return;
    const r = dialog.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) dialog.close();
  });
  dialog?.addEventListener('close', () => {trigger?.focus();trigger=null;});
  const menu=document.querySelector('.mobile-menu');
  menu?.querySelectorAll('a').forEach(a=>a.addEventListener('click',()=>{menu.open=false;}));
  menu?.addEventListener('keydown',e=>{if(e.key==='Escape'){menu.open=false;menu.querySelector('summary')?.focus();}});
})();
