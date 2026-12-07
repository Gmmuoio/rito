// Comportamentos da página. Não precisa mexer aqui: tudo se ajusta pelo HTML.
//
// data-mover            o elemento anda com o scroll (parallax)
//   data-y="90"         quantos pixels ele desliza enquanto atravessa a tela (negativo = sobe)
//   data-giro="8"       quantos graus ele gira no mesmo trecho
//   data-escala="0.06"  quanto ele cresce (0.06 = 6%)
(function () {
  const raiz = document.documentElement;
  const calmo = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const largo = matchMedia('(min-width: 821px)');

  // Textos e cartões aparecem ao entrar na tela, um depois do outro.
  const io = new IntersectionObserver(
    (itens) => itens.forEach((i) => { if (i.isIntersecting) { i.target.classList.add('visto'); io.unobserve(i.target); } }),
    { rootMargin: '0px 0px -8% 0px' }
  );
  document.querySelectorAll('.revela').forEach((el) => {
    const irmaos = [...el.parentElement.children].filter((c) => c.classList.contains('revela'));
    el.style.setProperty('--i', irmaos.indexOf(el));
    io.observe(el);
  });

  const nav = document.querySelector('.nav');
  const topo = document.querySelector('.topo');
  const palco = document.querySelector('.palco');
  const trilho = palco && palco.querySelector('.palco-trilho');
  const escuras = [...document.querySelectorAll('.palco, .contato-painel')];
  const moveis = calmo ? [] : [...document.querySelectorAll('[data-mover]')].map((el) => ({
    el, y: +el.dataset.y || 0, giro: +el.dataset.giro || 0, escala: +el.dataset.escala || 0,
  }));
  if (calmo && palco) palco.classList.add('estatico');

  // A faixa "Como funciona" tem a altura exata para os cartões passarem de ponta a ponta.
  let percurso = 0;
  function medir() {
    if (!palco || calmo || !largo.matches) { if (palco) palco.style.height = ''; percurso = 0; return; }
    const folga = parseFloat(getComputedStyle(trilho).paddingLeft) || 0;
    percurso = Math.max(0, trilho.scrollWidth + folga - innerWidth);
    palco.style.height = `${percurso + innerHeight * 1.15}px`;
  }

  let pedido = false;
  function atualizar() {
    pedido = false;
    const alto = innerHeight;
    const meioNav = nav.offsetHeight / 2;

    nav.classList.toggle('rolou', scrollY > 20);
    nav.classList.toggle('no-escuro', escuras.some((s) => { const r = s.getBoundingClientRect(); return r.top <= meioNav && r.bottom >= meioNav; }));
    raiz.style.setProperty('--rolagem', Math.round(scrollY));

    // Topo: --h vai de 0 a 1 enquanto a página sobe por cima dele.
    if (topo && !calmo) topo.style.setProperty('--h', Math.min(1, scrollY / alto).toFixed(4));

    // Como funciona: os cartões andam para o lado.
    if (palco && percurso) {
      const r = palco.getBoundingClientRect();
      const p = Math.min(1, Math.max(0, -r.top / (r.height - alto)));
      palco.style.setProperty('--p', p.toFixed(4));
      palco.style.setProperty('--desloca', (p * percurso).toFixed(1));
    }

    // Parallax: t vai de -1 (elemento embaixo da tela) a 1 (em cima).
    for (const m of moveis) {
      const r = m.el.parentElement.getBoundingClientRect();
      if (r.bottom < -alto || r.top > alto * 2) continue;
      const t = Math.max(-1.5, Math.min(1.5, (alto / 2 - (r.top + r.height / 2)) / alto));
      m.el.style.transform = `translate3d(0, ${(t * m.y).toFixed(1)}px, 0) rotate(${(t * m.giro).toFixed(2)}deg) scale(${(1 + Math.max(0, t) * m.escala).toFixed(4)})`;
    }
  }
  const pedir = () => { if (!pedido) { pedido = true; requestAnimationFrame(atualizar); } };
  addEventListener('scroll', pedir, { passive: true });
  addEventListener('resize', () => { medir(); pedir(); });
  addEventListener('load', () => { medir(); pedir(); });
  medir();
  atualizar();
})();
