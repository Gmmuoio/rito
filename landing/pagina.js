// Comportamentos da página, preenchimento por config.js e envio do formulário para a API do Rito.
//
// data-mover            o elemento anda com o scroll (parallax)
//   data-y="90"         quantos pixels ele desliza enquanto atravessa a tela (negativo = sobe)
//   data-giro="8"       quantos graus ele gira no mesmo trecho
//   data-escala="0.06"  quanto ele cresce (0.06 = 6%)
(function () {
  const cfg = window.RITO_LANDING || null;

  // Aplica os dados (config.js e, se houver, o que o escritório preencheu no painel) nos elementos marcados
  // com data-cfg*. O que não vier preenchido fica como está no HTML.
  function aplicar(dados) {
    if (!dados) return;
    document.querySelectorAll('[data-cfg]').forEach((el) => {
      const valor = dados[el.dataset.cfg];
      if (typeof valor === 'string' && valor.trim()) el.textContent = valor;
    });
    // título do topo: quebra de linha vira <br> e *palavra* vira o itálico cobre (sem HTML vindo de fora)
    document.querySelectorAll('[data-cfg-titulo]').forEach((el) => {
      const valor = dados[el.dataset.cfgTitulo];
      if (typeof valor !== 'string' || !valor.trim()) return;
      el.textContent = '';
      valor.split('\n').forEach((linha, i) => {
        if (i) el.appendChild(document.createElement('br'));
        linha.split(/(\*[^*]+\*)/).forEach((parte) => {
          if (/^\*[^*]+\*$/.test(parte)) { const em = document.createElement('em'); em.textContent = parte.slice(1, -1); el.appendChild(em); }
          else if (parte) el.appendChild(document.createTextNode(parte));
        });
      });
    });
    document.querySelectorAll('[data-cfg-citacao]').forEach((el) => {
      const valor = dados[el.dataset.cfgCitacao];
      if (typeof valor === 'string' && valor.trim()) el.textContent = `“${valor.replace(/^["“]+|["”]+$/g, '')}”`;
    });
    if (Array.isArray(dados.duvidas) && dados.duvidas.length) {
      document.querySelectorAll('[data-cfg-duvidas]').forEach((lista) => {
        lista.textContent = '';
        dados.duvidas.forEach((d, i) => {
          const det = document.createElement('details');
          det.className = 'revela visto';
          if (i === 0) det.open = true;
          const sum = document.createElement('summary');
          const n = document.createElement('span');
          n.textContent = String(i + 1).padStart(2, '0');
          sum.append(n, document.createTextNode(d.pergunta));
          const p = document.createElement('p');
          p.textContent = d.resposta;
          det.append(sum, p);
          lista.appendChild(det);
        });
      });
    }
    if (dados.whatsapp) {
      const numero = String(dados.whatsapp).replace(/\D/g, '');
      if (numero) {
        document.querySelectorAll('[data-cfg-wa]').forEach((el) => {
          const msg = encodeURIComponent(el.dataset.cfgWa || 'Olá, vi seu site e gostaria de conversar.');
          el.setAttribute('href', `https://wa.me/${numero}?text=${msg}`);
        });
      }
    }
    if (dados.email) {
      document.querySelectorAll('[data-cfg-mailto]').forEach((el) => {
        el.setAttribute('href', `mailto:${dados.email}`);
      });
    }
    if (dados.telefoneLink) {
      document.querySelectorAll('[data-cfg-tel]').forEach((el) => {
        el.setAttribute('href', `tel:${dados.telefoneLink}`);
      });
    }
  }
  aplicar(cfg);

  // Textos e fotos preenchidos no painel (Configurações › Site): GET /api/publico/site/:conta.
  // ?conta=ID no endereço (a landing servida junto com o painel) ou contaId + apiUrl em config.js.
  const contaNaUrl = new URLSearchParams(location.search).get('conta');
  const contaValidaUrl = /^\d{1,9}$/.test(String(contaNaUrl || '')) ? contaNaUrl : null;
  const contaSite = contaValidaUrl || cfg?.contaId;
  const baseSite = contaValidaUrl ? '' : String(cfg?.apiUrl || '').replace(/\/+$/, '');
  if (cfg && contaValidaUrl) { cfg.contaId = Number(contaValidaUrl); cfg.apiUrl = location.origin; }
  if (contaValidaUrl) {
    document.querySelectorAll('a[href]').forEach((a) => {
      const href = a.getAttribute('href') || '';
      if (/^(index\.html|privacidade\.html)(#.*)?$/.test(href)) {
        const [arq, hash] = href.split('#');
        a.setAttribute('href', `${arq}?conta=${encodeURIComponent(contaValidaUrl)}${hash ? `#${hash}` : ''}`);
      }
    });
  }
  if (contaSite) {
    fetch(`${baseSite}/api/publico/site/${encodeURIComponent(String(contaSite))}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((site) => {
        if (!site) return;
        aplicar(site.dados);
        Object.entries(site.fotos || {}).forEach(([slot, url]) => {
          const endereco = `${baseSite}${url}`;
          document.querySelectorAll(`img[data-foto="${slot}"]`).forEach((img) => { img.src = endereco; });
          document.querySelectorAll(`source[data-foto="${slot}"]`).forEach((src) => { src.srcset = endereco; });
        });
      })
      .catch(() => { /* sem API: a página fica com o conteúdo do HTML e do config.js */ });
  }

  // Formulário "Fale conosco" → POST /api/publico/contato/:contaId
  const form = document.getElementById('form-contato');
  if (form) {
    const status = document.getElementById('contato-status');
    const botao = document.getElementById('contato-enviar');
    const mostrar = (tipo, texto) => {
      if (!status) return;
      status.className = `contato-status ${tipo}`;
      status.textContent = texto;
    };

    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const dados = new FormData(form);
      const nome = String(dados.get('nome') || '').trim();
      const telefone = String(dados.get('telefone') || '').trim();
      const email = String(dados.get('email') || '').trim();
      const area = String(dados.get('area') || '').trim();
      const textoLivre = String(dados.get('mensagem') || '').trim();
      const site = String(dados.get('site') || '');
      const lgpd = form.querySelector('#contato-lgpd')?.checked;

      if (!nome) return mostrar('erro', 'Informe seu nome.');
      if (!telefone && !email) return mostrar('erro', 'Informe um telefone ou e-mail para o escritório responder.');
      if (!textoLivre) return mostrar('erro', 'Escreva uma breve mensagem.');
      if (!lgpd) return mostrar('erro', 'Confirme o consentimento com a Política de Privacidade para enviar.');

      const apiUrl = String(cfg?.apiUrl || '').replace(/\/+$/, '');
      const contaId = cfg?.contaId;
      if (!apiUrl || !contaId) {
        return mostrar(
          'aviso',
          'Formulário pronto: configure apiUrl e contaId em landing/config.js para enviar ao painel (ou use WhatsApp/e-mail ao lado).'
        );
      }

      const mensagem = area ? `[${area}] ${textoLivre}` : textoLivre;
      if (botao) botao.disabled = true;
      mostrar('', 'Enviando mensagem...');

      try {
        const res = await fetch(`${apiUrl}/api/publico/contato/${encodeURIComponent(String(contaId))}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            nome,
            telefone: telefone || undefined,
            email: email || undefined,
            mensagem,
            site,
            consentimento: true,
            politica_versao: '2026-12',
          }),
        });
        const corpo = await res.json().catch(() => null);
        if (!res.ok) {
          throw new Error(corpo?.erro || `Não foi possível enviar agora (HTTP ${res.status}).`);
        }
        form.reset();
        mostrar('ok', corpo?.mensagem || 'Mensagem enviada. O escritório vai responder pelo contato informado.');
      } catch (err) {
        mostrar('erro', err instanceof Error ? err.message : 'Falha de conexão. Tente pelo WhatsApp ou e-mail.');
      } finally {
        if (botao) botao.disabled = false;
      }
    });
  }

  // Animações e scroll da landing (só roda quando há elementos na página)
  const raiz = document.documentElement;
  const calmo = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const largo = matchMedia('(min-width: 821px)');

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
    if (nav && topo) {
      const meioNav = nav.offsetHeight / 2;
      nav.classList.toggle('rolou', scrollY > 20);
      nav.classList.toggle('no-escuro', escuras.some((s) => { const r = s.getBoundingClientRect(); return r.top <= meioNav && r.bottom >= meioNav; }));
    }
    raiz.style.setProperty('--rolagem', Math.round(scrollY));

    if (topo && !calmo) topo.style.setProperty('--h', Math.min(1, scrollY / alto).toFixed(4));

    if (palco && percurso) {
      const r = palco.getBoundingClientRect();
      const p = Math.min(1, Math.max(0, -r.top / (r.height - alto)));
      palco.style.setProperty('--p', p.toFixed(4));
      palco.style.setProperty('--desloca', (p * percurso).toFixed(1));
    }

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
