// Integração com o app: a landing grava o mesmo cookie de idioma que o Zellon AI lê (zellon_locale),
// para que cadastro, login e o próprio "/" abram no idioma escolhido aqui. Só pt-BR, en ou es.
(() => {
  'use strict';
  const ok = ['pt-BR', 'en', 'es'];
  const set = (lang) => {
    if (!ok.includes(lang)) return;
    document.cookie = 'zellon_locale=' + lang + '; path=/; max-age=31536000; samesite=lax' + (location.protocol === 'https:' ? '; secure' : '');
  };
  set(document.documentElement.lang);
  document.querySelectorAll('a[hreflang]').forEach((a) => a.addEventListener('click', () => set(a.getAttribute('hreflang'))));
})();
