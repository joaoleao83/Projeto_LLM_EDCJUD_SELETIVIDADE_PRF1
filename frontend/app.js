/**
 * app.js — EDCJUD1 Seletividade · Triagem IA
 *
 * Organização:
 *   1. Configuração e utilitários de autenticação
 *   2. Login / logout
 *   3. Navegação entre painéis
 *   4. Filtros: setor, pasta, etiquetas, tipo de documento
 *   5. Health check
 *   6. Painel Configuração
 *   7. Painel Meu Perfil
 *   8. Painel Tarefas (busca e seleção de NUPs)
 *   9. Painel Gemini (envio, resultados, avaliação, exportação)
 *  10. Carregar / salvar prompts em .txt
 *  11. Inicialização
 */

'use strict';

// =============================================================================
// 1. Configuração e utilitários de autenticação
// =============================================================================

// Em produção (Firebase Hosting), a env var é injetada no deploy.
// Localmente, usa o servidor Flask direto.
const API_BASE = window.__ENV__?.API_BASE || 'http://127.0.0.1:5001';

const getToken   = ()  => localStorage.getItem('sapiens_token') || '';
const setToken   = (t) => localStorage.setItem('sapiens_token', t);
const clearToken = ()  => localStorage.removeItem('sapiens_token');

// ── Renovação automática de token ──────────────────────────────────────────
const TOKEN_REFRESH_INTERVAL = 45 * 60 * 1000; // 45 minutos
let refreshTimerId = null;

async function refreshToken() {
  if (!getToken()) return;
  try {
    const res = await fetch(`${API_BASE}/refresh-token`, {
      method: 'POST',
      headers: authHeaders(),
    });
    if (res.ok) {
      const data = await res.json();
      if (data.token) {
        setToken(data.token);
        console.log('Token renovado automaticamente.');
      }
    } else if (res.status === 401) {
      // Token expirou antes do refresh — forçar novo login
      stopTokenRefresh();
      clearToken();
      showLogin();
    }
  } catch (e) {
    console.warn('Falha ao renovar token:', e.message);
  }
}

function startTokenRefresh() {
  stopTokenRefresh();
  refreshTimerId = setInterval(refreshToken, TOKEN_REFRESH_INTERVAL);
}

function stopTokenRefresh() {
  if (refreshTimerId) { clearInterval(refreshTimerId); refreshTimerId = null; }
}

/** Retorna os headers padrão com Authorization Bearer. */
function authHeaders() {
  return { 'Content-Type': 'application/json', 'Authorization': `Bearer ${getToken()}` };
}

/** Escapa caracteres HTML para evitar XSS ao inserir texto no DOM. */
function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/** Exibe conteúdo em uma result-box. type: '' | 'success' | 'error' */
function showResult(boxId, content, type = '') {
  const box = document.getElementById(boxId);
  box.className = 'result-box visible' + (type ? ` ${type}` : '');
  box.textContent = typeof content === 'string' ? content : JSON.stringify(content, null, 2);
}

/** Alterna o estado de loading de um botão. */
function setLoading(btnId, loading) {
  const btn = document.getElementById(btnId);
  if (loading) {
    btn._orig    = btn.innerHTML;
    btn.innerHTML = `<span class="spinner"></span>Aguarde...`;
    btn.disabled  = true;
  } else {
    btn.innerHTML = btn._orig || btn.innerHTML;
    btn.disabled  = false;
  }
}

// =============================================================================
// 2. Login / logout
// =============================================================================

const loginOverlay = document.getElementById('login-overlay');
const loginForm    = document.getElementById('login-form');
const totpForm     = document.getElementById('totp-form');

// Estado do fluxo 2FA
let _authChallenge       = '';
let _authAttemptsRemain  = 3;

function showApp()   { loginOverlay.style.display = 'none'; loadUserProfile(); }
function showLogin() {
  loginOverlay.style.display = 'flex';
  loginForm.style.display    = 'block';
  totpForm.style.display     = 'none';
  _authChallenge = '';
}
function showTotp() {
  loginForm.style.display = 'none';
  totpForm.style.display  = 'block';
  document.getElementById('totp-code').value = '';
  document.getElementById('totp-error').textContent = '';
  document.getElementById('totp-code').focus();
  _updateAttemptsLabel();
}

function _updateAttemptsLabel() {
  const el = document.getElementById('totp-attempts');
  if (_authAttemptsRemain < 3) {
    el.textContent = `Tentativas restantes: ${_authAttemptsRemain}`;
  } else {
    el.textContent = '';
  }
}

/** Inicialização: valida token salvo ou exibe tela de login. */
(async function init() {
  if (getToken()) {
    try {
      const res = await fetch(`${API_BASE}/me`, { headers: authHeaders() });
      if (res.ok) { showApp(); checkHealth(); loadFilters(); startTokenRefresh(); return; }
    } catch { /* token inválido ou API offline */ }
    clearToken();
  }
  showLogin();
})();

// ── Etapa 1: Usuário e Senha ──────────────────────────────────────────────

document.getElementById('login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const username = document.getElementById('login-username').value.trim();
  const password = document.getElementById('login-password').value;
  const errBox   = document.getElementById('login-error');
  const btn      = document.getElementById('btn-login');

  errBox.textContent = '';
  btn._orig     = btn.innerHTML;
  btn.innerHTML = `<span class="spinner"></span>Entrando...`;
  btn.disabled  = true;

  try {
    const res  = await fetch(`${API_BASE}/authenticate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
    const data = await res.json();

    if (res.ok && data.totpRequired) {
      // 2FA: precisa do código TOTP
      _authChallenge      = data.challenge;
      _authAttemptsRemain = data.attemptsRemaining || 3;
      localStorage.setItem('sapiens_username', username);
      showTotp();
    } else if (res.ok && data.token) {
      // Fallback: autenticação sem 2FA (compatibilidade)
      setToken(data.token);
      localStorage.setItem('sapiens_username', username);
      showApp();
      checkHealth();
      loadFilters();
      startTokenRefresh();
    } else {
      errBox.textContent = data.error || 'Erro ao autenticar.';
    }
  } catch (err) {
    errBox.textContent = `Erro de conexão: ${err.message}`;
  } finally {
    btn.innerHTML = btn._orig;
    btn.disabled  = false;
  }
});

// ── Etapa 2: Código TOTP ──────────────────────────────────────────────────

document.getElementById('totp-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const code   = document.getElementById('totp-code').value.trim();
  const errBox = document.getElementById('totp-error');
  const btn    = document.getElementById('btn-totp');

  if (!code || code.length !== 6) {
    errBox.textContent = 'Digite o código de 6 dígitos.';
    return;
  }

  errBox.textContent = '';
  btn._orig     = btn.innerHTML;
  btn.innerHTML = `<span class="spinner"></span>Verificando...`;
  btn.disabled  = true;

  try {
    const res  = await fetch(`${API_BASE}/authenticate/totp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ challenge: _authChallenge, code }),
    });
    const data = await res.json();

    if (res.ok && data.token) {
      setToken(data.token);
      showApp();
      checkHealth();
      loadFilters();
      startTokenRefresh();
    } else {
      _authAttemptsRemain = Math.max(0, _authAttemptsRemain - 1);
      _updateAttemptsLabel();
      if (_authAttemptsRemain <= 0) {
        errBox.textContent = 'Tentativas esgotadas. Tente novamente do início.';
        setTimeout(() => showLogin(), 2000);
      } else {
        errBox.textContent = data.error || 'Código inválido.';
      }
      document.getElementById('totp-code').value = '';
      document.getElementById('totp-code').focus();
    }
  } catch (err) {
    errBox.textContent = `Erro de conexão: ${err.message}`;
  } finally {
    btn.innerHTML = btn._orig;
    btn.disabled  = false;
  }
});

// Botão voltar na tela TOTP
document.getElementById('btn-totp-back').addEventListener('click', () => {
  showLogin();
});

document.getElementById('btn-logout').addEventListener('click', () => {
  stopTokenRefresh();
  clearToken();
  localStorage.removeItem('sapiens_username');
  localStorage.removeItem('sapiens_nome');
  filtersLoaded = false;
  showLogin();
});

// =============================================================================
// 3. Navegação entre painéis
// =============================================================================

document.querySelectorAll('nav button').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('nav button').forEach(b => b.classList.remove('active'));
    document.querySelectorAll('.panel').forEach(p => p.classList.remove('active'));
    btn.classList.add('active');
    document.getElementById(btn.dataset.panel).classList.add('active');
  });
});

/** Navega diretamente para o painel Gemini. */
function goToGeminiPanel() {
  document.querySelectorAll('nav button').forEach(b => b.classList.remove('active'));
  document.querySelectorAll('.panel').forEach(p => p.classList.remove('active'));
  document.querySelector('[data-panel="panel-gemini"]').classList.add('active');
  document.getElementById('panel-gemini').classList.add('active');
}

// =============================================================================
// 4. Filtros: setor, pasta, etiquetas, tipo de documento
// =============================================================================

let filtersLoaded = false;
let allSetores    = [];

/** Carrega setores, pastas e etiquetas em paralelo (executado uma única vez). */
async function loadFilters() {
  if (filtersLoaded) return;
  try {
    const [filtersRes, etiquetasRes] = await Promise.all([
      fetch(`${API_BASE}/getFilters`,   { headers: authHeaders() }),
      fetch(`${API_BASE}/getEtiquetas`, { headers: authHeaders() }),
    ]);

    if (filtersRes.ok) {
      const data = await filtersRes.json();
      buildMultiselect('setor', data.setores, 'Todos os setores');
      buildMultiselect('pasta', data.pastas,  'Todas as pastas');
    } else {
      document.getElementById('ms-setor-label').textContent = 'Todos os setores';
      document.getElementById('ms-pasta-label').textContent = 'Todas as pastas';
      document.getElementById('ms-setor-list').innerHTML = '<span class="etiqueta-loading">Nenhum setor.</span>';
      document.getElementById('ms-pasta-list').innerHTML = '<span class="etiqueta-loading">Nenhuma pasta.</span>';
    }

    if (etiquetasRes.ok) {
      const data   = await etiquetasRes.json();
      const grupos = [
        { key: 'usuario', id: 'etiquetas-usuario' },
        { key: 'setor',   id: 'etiquetas-setor'   },
        { key: 'unidade', id: 'etiquetas-unidade'  },
        { key: 'orgao',   id: 'etiquetas-orgao'    },
      ];
      for (const g of grupos) {
        const container = document.getElementById(g.id);
        const lista     = data[g.key] || [];
        container.innerHTML = lista.length
          ? lista.map(e => `<label class="etiqueta-item" data-id="${e.id}">
              <input type="checkbox" value="${e.id}" /><span>${escapeHtml(e.nome)}</span>
            </label>`).join('')
          : '<span class="etiqueta-loading">Nenhuma etiqueta.</span>';
      }
    }

    filtersLoaded = true;
  } catch { /* silencioso — filtros são opcionais */ }
}

/**
 * Constrói um multiselect genérico (setor / pasta).
 * @param {string} key       - Identificador (setor | pasta)
 * @param {string[]} items   - Lista de valores
 * @param {string} placeholder
 */
function buildMultiselect(key, items, placeholder) {
  if (key === 'setor') allSetores = items;

  const list  = document.getElementById(`ms-${key}-list`);
  const allCb = document.getElementById(`ms-${key}-all`);
  const label = document.getElementById(`ms-${key}-label`);

  list.innerHTML = items.map(nome =>
    `<label class="etiqueta-item">
      <input type="checkbox" value="${escapeHtml(nome)}" /><span>${escapeHtml(nome)}</span>
    </label>`
  ).join('');

  const updateLabel = () => {
    const checked = [...list.querySelectorAll('input:checked')].map(i => i.value);
    label.textContent = checked.length === 0          ? placeholder
      : checked.length === items.length               ? 'Todos selecionados'
      : `${checked.length} selecionado(s)`;
    allCb.checked       = checked.length === items.length;
    allCb.indeterminate = checked.length > 0 && checked.length < items.length;
  };

  list.querySelectorAll('input').forEach(cb => cb.addEventListener('change', updateLabel));
  allCb.addEventListener('change', () => {
    list.querySelectorAll('input').forEach(cb => { cb.checked = allCb.checked; });
    updateLabel();
  });

  label.textContent = placeholder;
}

/** Retorna os valores selecionados de um multiselect genérico. */
function getMultiselectValues(key) {
  return [...document.querySelectorAll(`#ms-${key}-list input:checked`)].map(i => i.value);
}

// Fechar dropdowns ao clicar fora
document.addEventListener('click', (e) => {
  ['setor', 'pasta', 'tipodoc'].forEach(key => {
    const ms = document.getElementById(`ms-${key}`);
    if (ms && !ms.contains(e.target)) {
      document.getElementById(`ms-${key}-dropdown`).style.display = 'none';
      document.getElementById(`ms-${key}-toggle`).querySelector('.grupo-arrow').textContent = '▸';
    }
  });
});

// Toggle dos dropdowns de setor e pasta
['setor', 'pasta'].forEach(key => {
  document.getElementById(`ms-${key}-toggle`).addEventListener('click', () => {
    const dd    = document.getElementById(`ms-${key}-dropdown`);
    const arrow = document.getElementById(`ms-${key}-toggle`).querySelector('.grupo-arrow');
    const open  = dd.style.display !== 'none';
    dd.style.display  = open ? 'none' : 'block';
    arrow.textContent = open ? '▸' : '▾';
  });
});

// Toggle dos acordeões de etiquetas
document.querySelectorAll('.etiqueta-grupo-header').forEach(btn => {
  btn.addEventListener('click', () => {
    const body  = document.getElementById(btn.dataset.grupo);
    const arrow = btn.querySelector('.grupo-arrow');
    const open  = body.style.display !== 'none';
    body.style.display = open ? 'none' : 'flex';
    arrow.textContent  = open ? '▸' : '▾';
  });
});

// ── Tipo de documento (multiselect com busca e tags fixas) ─────────────────

let tipoDocumentoLoaded = false;

/** Carrega os tipos de documento do backend (lazy, executado uma única vez). */
async function loadTipoDocumento() {
  if (tipoDocumentoLoaded) return;
  try {
    const res = await fetch(`${API_BASE}/getTipoDocumento`, { headers: authHeaders() });
    if (!res.ok) return;
    buildTipoDocMultiselect(await res.json());
    tipoDocumentoLoaded = true;
  } catch { /* silencioso */ }
}

/**
 * Constrói o multiselect de tipo de documento.
 * Estado centralizado em um Set<string> de nomes selecionados.
 * A lista é re-renderizada a cada mudança sem perder o estado.
 *
 * @param {{ id: number, nome: string }[]} items
 */
function buildTipoDocMultiselect(items) {
  const list         = document.getElementById('ms-tipodoc-list');
  const allCb        = document.getElementById('ms-tipodoc-all');
  const label        = document.getElementById('ms-tipodoc-label');
  const searchInput  = document.getElementById('ms-tipodoc-search');
  const selectedArea = document.getElementById('ms-tipodoc-selected-area');

  const selected = new Set(); // Set<string> de nomes selecionados

  /** Renderiza as tags fixas dos itens selecionados no topo do dropdown. */
  const renderSelectedArea = () => {
    if (selected.size === 0) {
      selectedArea.style.display = 'none';
      selectedArea.innerHTML     = '';
      return;
    }
    selectedArea.style.display = 'flex';
    selectedArea.innerHTML = [...selected].map(nome =>
      `<span class="tipodoc-tag">${escapeHtml(nome)}
        <button type="button" data-nome="${escapeHtml(nome)}" title="Remover">×</button>
      </span>`
    ).join('');
    selectedArea.querySelectorAll('button[data-nome]').forEach(btn => {
      btn.addEventListener('click', () => { selected.delete(btn.dataset.nome); syncAll(); });
    });
  };

  /** Re-renderiza a lista filtrada, preservando o estado de seleção. */
  const renderList = () => {
    const q        = searchInput.value.toLowerCase();
    const filtered = q ? items.filter(t => t.nome.toLowerCase().includes(q)) : items;
    list.innerHTML = filtered.map(t =>
      `<label class="etiqueta-item${selected.has(t.nome) ? ' checked' : ''}">
        <input type="checkbox" value="${escapeHtml(t.nome)}"${selected.has(t.nome) ? ' checked' : ''} />
        <span>${escapeHtml(t.nome)}</span>
      </label>`
    ).join('');
    list.querySelectorAll('input').forEach(cb => {
      cb.addEventListener('change', () => {
        cb.checked ? selected.add(cb.value) : selected.delete(cb.value);
        syncAll();
      });
    });
  };

  /** Sincroniza lista, tags e label após qualquer mudança de estado. */
  const syncAll = () => {
    renderList();
    renderSelectedArea();
    label.textContent = selected.size === 0 ? 'Todos os tipos' : `${selected.size} selecionado(s)`;
    const inputs  = list.querySelectorAll('input');
    const checked = [...inputs].filter(i => i.checked).length;
    allCb.checked       = inputs.length > 0 && checked === inputs.length;
    allCb.indeterminate = checked > 0 && checked < inputs.length;
  };

  // "Selecionar todos" age apenas sobre os itens visíveis no filtro atual
  allCb.addEventListener('change', () => {
    const q       = searchInput.value.toLowerCase();
    const visible = q ? items.filter(t => t.nome.toLowerCase().includes(q)) : items;
    visible.forEach(t => { allCb.checked ? selected.add(t.nome) : selected.delete(t.nome); });
    syncAll();
  });

  searchInput.addEventListener('input', () => syncAll());

  // Expõe o Set para getTipoDocumentoNomes()
  buildTipoDocMultiselect._selected = selected;
  syncAll();
}

/** Retorna os nomes de tipos de documento selecionados. */
function getTipoDocumentoNomes() {
  const sel = buildTipoDocMultiselect._selected;
  return sel ? [...sel] : [];
}

document.getElementById('ms-tipodoc-toggle').addEventListener('click', () => {
  const dd    = document.getElementById('ms-tipodoc-dropdown');
  const arrow = document.getElementById('ms-tipodoc-toggle').querySelector('.grupo-arrow');
  const open  = dd.style.display !== 'none';
  dd.style.display  = open ? 'none' : 'block';
  arrow.textContent = open ? '▸' : '▾';
  if (!open) loadTipoDocumento(); // carrega sob demanda
});

// =============================================================================
// 5. Health check
// =============================================================================

/** Verifica o status da API e atualiza o indicador no header. */
async function checkHealth() {
  const dot = document.getElementById('status-dot');
  const lbl = document.getElementById('status-label');
  try {
    const res  = await fetch(`${API_BASE}/health`);
    const data = await res.json();
    const ok   = data.status === 'ok';
    dot.classList.toggle('online', ok);
    lbl.textContent = ok ? 'API online' : 'API offline';
    return data;
  } catch {
    dot.classList.remove('online');
    lbl.textContent = 'API offline';
    return null;
  }
}

// =============================================================================
// 6. Painel Configuração
// =============================================================================

// Exibe o nome do usuário logado na sessão
(function renderSessionInfo() {
  const nome = localStorage.getItem('sapiens_nome') || localStorage.getItem('sapiens_username') || '—';
  const el   = document.getElementById('session-info');
  if (el) el.textContent = `Logado como: ${nome}`;
})();

document.getElementById('check-health').addEventListener('click', async () => {
  setLoading('check-health', true);
  const data = await checkHealth();
  setLoading('check-health', false);

  if (data) {
    const box = document.getElementById('health-result');
    box.className = 'result-box visible success';
    box.innerHTML = `<div class="info-grid">
      <div class="info-item"><div class="key">Status</div><div class="val">${data.status}</div></div>
      <div class="info-item"><div class="key">Modelo padrão</div><div class="val">${data.default_model || '—'}</div></div>
      <div class="info-item"><div class="key">Gemini configurado</div><div class="val">${data.gemini_configured ? 'Sim' : 'Não'}</div></div>
      <div class="info-item"><div class="key">Cache de tokens</div><div class="val">${data.token_cache_size ?? '—'} entrada(s)</div></div>
      <div class="info-item"><div class="key">Cache de NUPs</div><div class="val">${data.nup_cache_size ?? '—'} entrada(s)</div></div>
    </div>`;
  } else {
    showResult('health-result', 'Não foi possível conectar à API.', 'error');
  }
});

// =============================================================================
// 7. Painel Meu Perfil
// =============================================================================

/** Carrega e exibe as informações do usuário autenticado. */
async function loadUserProfile() {
  const box = document.getElementById('me-result');
  box.className = 'result-box visible';
  box.innerHTML = `<span style="color:#64748b;font-size:0.85rem">Carregando...</span>`;
  try {
    const res  = await fetch(`${API_BASE}/me`, { headers: authHeaders() });
    const data = await res.json();
    if (!res.ok) { showResult('me-result', data, 'error'); return; }

    const info = data.user_info || data;
    if (info.nome) localStorage.setItem('sapiens_nome', info.nome);

    box.className = 'result-box visible success';
    box.innerHTML = `<div class="info-grid">${
      Object.entries(info).map(([k, v]) =>
        `<div class="info-item">
          <div class="key">${escapeHtml(k)}</div>
          <div class="val">${escapeHtml(JSON.stringify(v))}</div>
        </div>`
      ).join('')
    }</div>`;
  } catch (e) {
    showResult('me-result', `Erro: ${e.message}`, 'error');
  }
}

// =============================================================================
// 8. Painel Tarefas
// =============================================================================

// Estado compartilhado com o painel Gemini
let allNups      = [];
let selectedNups = new Set();
let nupCnjMap    = {};   // NUP → número CNJ
let nupTaskIdMap = {};   // NUP → id da tarefa

// Estado acumulado da tabela de avaliação (persiste entre processamentos)
// Cada entrada: { nup, data, eval: { certo, esperada, impacto } }
let evalAccumulated = [];

/** Atualiza o contador e a exibição de NUPs no painel Gemini. */
function updateSelectionUI() {
  const count = selectedNups.size;
  document.getElementById('selection-counter').textContent = `${count} selecionado(s)`;
  document.getElementById('btn-go-gemini').disabled = count === 0;

  document.querySelectorAll('.nup-check-item').forEach(item => {
    const nup = item.dataset.nup;
    item.classList.toggle('selected', selectedNups.has(nup));
  });

  renderSelectedNupsInGemini();
}

/** Renderiza as tags de NUPs selecionados no painel Gemini. */
function renderSelectedNupsInGemini() {
  const display = document.getElementById('selected-nups-display');
  if (selectedNups.size === 0) {
    display.innerHTML = `<div class="no-nups-warning">
      ⚠ Nenhum NUP selecionado. Vá até o painel <strong>Tarefas</strong>, busque as tarefas e selecione os NUPs que deseja processar.
    </div>`;
    return;
  }
  const tags = [...selectedNups].map(nup => `<span class="tag selected-tag">${escapeHtml(nup)}</span>`).join('');
  display.innerHTML = `<div class="selected-nups-header">${selectedNups.size} NUP(s) selecionado(s) para processamento:</div>
    <div class="tag-list">${tags}</div>`;
}

document.getElementById('btn-get-tasks').addEventListener('click', async () => {
  setLoading('btn-get-tasks', true);

  const setores     = getMultiselectValues('setor');
  const pastas      = getMultiselectValues('pasta');
  const obs         = document.getElementById('observacao').value.trim();
  const etiquetaIds = [...document.querySelectorAll('#etiquetas-grupos input:checked')]
    .map(cb => parseInt(cb.value));

  // Produto cartesiano setor × pasta para cobrir todas as combinações
  const setorList = setores.length ? setores : [null];
  const pastaList = pastas.length  ? pastas  : [null];
  const combos    = setorList.flatMap(s => pastaList.map(p => ({ setor: s, pasta: p })));

  try {
    const responses = await Promise.all(combos.map(({ setor, pasta }) => {
      const body = {};
      if (setor)              body.setor_responsavel_nome = setor;
      if (pasta)              body.folder_nome            = pasta;
      if (obs)                body.observacao             = obs;
      if (etiquetaIds.length) body.etiqueta_ids           = etiquetaIds;
      return fetch(`${API_BASE}/getTasks`, {
        method: 'POST', headers: authHeaders(), body: JSON.stringify(body),
      }).then(r => r.json());
    }));

    setLoading('btn-get-tasks', false);

    // Deduplica por NUP
    const seen = new Set();
    const data = [];
    for (const res of responses) {
      if (!Array.isArray(res)) continue;
      for (const item of res) {
        const nup = typeof item === 'object' ? item.nup : item;
        if (nup && !seen.has(nup)) { seen.add(nup); data.push(item); }
      }
    }

    const box = document.getElementById('tasks-result');
    box.className = 'result-box visible success';

    if (data.length === 0) {
      box.textContent = 'Nenhuma tarefa encontrada.';
      document.getElementById('nup-selection-card').style.display = 'none';
      return;
    }

    box.textContent = `${data.length} NUP(s) encontrado(s). Selecione abaixo os que deseja processar.`;

    // Atualiza estado global
    allNups      = data.map(item => (typeof item === 'object' ? item.nup : item));
    nupCnjMap    = {};
    nupTaskIdMap = {};
    data.forEach(item => {
      if (typeof item === 'object') {
        nupCnjMap[item.nup]    = item.cnj || '';
        nupTaskIdMap[item.nup] = item.id  || '';
      }
    });
    selectedNups.clear();

    // Renderiza checklist
    const checklist = document.getElementById('nup-checklist');
    checklist.innerHTML = data.map(item => {
      const nup = typeof item === 'object' ? item.nup : item;
      const cnj = (typeof item === 'object' ? item.cnj        : '') || '';
      const obs = (typeof item === 'object' ? item.observacao : '') || '';
      const id  = (typeof item === 'object' ? item.id         : '') || '';
      return `<div class="nup-check-item" data-nup="${escapeHtml(nup)}">
        <div class="nup-check-info">
          <span class="nup-check-nup">${escapeHtml(nup)}</span>
          ${cnj ? `<span class="nup-check-meta">CNJ: ${escapeHtml(cnj)}</span>` : ''}
          ${id  ? `<span class="nup-check-meta">Tarefa: ${escapeHtml(String(id))}</span>` : ''}
          ${obs ? `<span class="nup-check-obs">${escapeHtml(obs)}</span>` : ''}
        </div>
      </div>`;
    }).join('');

    checklist.querySelectorAll('.nup-check-item').forEach(item => {
      item.addEventListener('click', () => {
        const nup = item.dataset.nup;
        selectedNups.has(nup) ? selectedNups.delete(nup) : selectedNups.add(nup);
        updateSelectionUI();
      });
    });

    document.getElementById('nup-selection-card').style.display = 'block';
    updateSelectionUI();

  } catch (e) {
    setLoading('btn-get-tasks', false);
    showResult('tasks-result', `Erro: ${e.message}`, 'error');
  }
});

document.getElementById('btn-select-all').addEventListener('click', () => {
  allNups.forEach(nup => selectedNups.add(nup));
  updateSelectionUI();
});

document.getElementById('btn-clear-selection').addEventListener('click', () => {
  selectedNups.clear();
  updateSelectionUI();
});

document.getElementById('nup-filter').addEventListener('input', () => {
  const q = document.getElementById('nup-filter').value.trim().toLowerCase();
  document.querySelectorAll('.nup-check-item').forEach(item => {
    item.style.display = item.dataset.nup.toLowerCase().includes(q) ? '' : 'none';
  });
});

document.getElementById('btn-go-gemini').addEventListener('click', () => {
  goToGeminiPanel();
  // Garante que a seção de NUPs está visível (compatibilidade com possível modo conteúdo)
  const nupSection = document.getElementById('nup-section');
  if (nupSection) nupSection.style.display = 'block';
});

// =============================================================================
// 9. Painel Gemini
// =============================================================================

/**
 * Rótulos de seletividade DCJUD1.
 * Usados no select "Resposta Esperada" da tabela de avaliação.
 */
const ROTULOS_SELETIVIDADE = [
  'SENTENÇA PGTO PFE',
  'SENTENÇA PGTO CONTRÁRIA',
  'SENTENÇA PRESCRIÇÃO FAVORÁVEL',
  'SENTENÇA PRESCRIÇÃO CONTRÁRIA',
  'SENTENÇA TEMA 1184',
  'SENTENÇA DESISTÊNCIA DA AÇÃO',
  'SENTENÇA ABANDONO DA CAUSA',
  'SENTENÇA DE CANCELAMENTO CDA',
  'SENTENÇA DE PRÉ-EXECUÇÃO ACOLHIDA',
  'SENTENÇA ÓBITO',
  'SENTENÇA OUTRAS',
  'MANIFESTAÇÃO DE PRESCRIÇÃO SEM SENTENÇA',
  'APRESENTAR CONTRARRAZÕES',
  'MANIFESTAR TEMA 1184 STF',
  'MANIFESTAR PRESCRIÇÃO INTERCORRENTE',
  'MANIFESTAR EXCEÇÃO DE PRÉ-EXECUTIVIDADE',
  'MANIFESTAR PAGAMENTO',
  'MANIFESTAR PARCELAMENTO',
  'MANIFESTAR DOCUMENTOS DA CEF',
  'MANIFESTAR PETIÇÃO DA PARTE EXECUTADA',
  'PROCESSO SUSPENSO PELO ART. 40 COM MANIFESTAÇÃO FAVORÁVEL',
  'PROCESSO SUSPENSO PELO ART. 40 SEM MANIFESTAÇÃO FAVORÁVEL',
  'PROCESSO SUSPENSO POR TRANSAÇÃO OU PARCELAMENTO COM MANIFESTAÇÃO FAVORÁVEL',
  'PROCESSO SUSPENSO POR TRANSAÇÃO OU PARCELAMENTO SEM MANIFESTAÇÃO FAVORÁVEL',
  'PROCESSO SUSPENSO POR MOTIVOS DIVERSOS COM MANIFESTAÇÃO FAVORÁVEL',
  'PROCESSO SUSPENSO POR MOTIVOS DIVERSOS SEM MANIFESTAÇÃO FAVORÁVEL',
  'PEDIDO DE SUSPENSÃO FORMULADO SEM APRECIAÇÃO JUDICIAL',
  'VERIFICAR PARCELAMENTO FORMALIZADO OU EM FORMALIZAÇÃO',
  'VERIFICAR BLOQUEIO DE VALORES',
  'ADOTAR PROVIDÊNCIAS ADMINISTRATIVAS',
  'VERIFICAR GARANTIA ÚTIL',
  'PETICIONAR SUSPENSÃO ART. 40',
];

document.getElementById('btn-send-gemini').addEventListener('click', async () => {
  const prompt       = document.getElementById('gemini-prompt').value.trim();
  const systemPrompt = document.getElementById('gemini-system').value.trim();
  const model        = document.getElementById('gemini-model').value;
  const temperature  = parseFloat(document.getElementById('gemini-temp').value);
  const maxTokens    = parseInt(document.getElementById('gemini-tokens').value);
  const topP         = parseFloat(document.getElementById('gemini-top-p').value);
  const orderDir     = document.getElementById('gemini-order').value;
  const docLimit     = parseInt(document.getElementById('gemini-doc-limit').value);

  if (!prompt) {
    showResult('gemini-result', 'O campo "Prompt" é obrigatório.', 'error');
    return;
  }
  if (selectedNups.size === 0) {
    showResult('gemini-result', '⚠ Nenhum NUP selecionado. Vá ao painel Tarefas e selecione os NUPs antes de enviar.', 'error');
    return;
  }

  // Payload base (sem NUP — adicionado por iteração)
  const baseBody = { prompt, model, temperature, top_p: topP, max_tokens: maxTokens };
  if (systemPrompt) baseBody.system_prompt = systemPrompt;

  // Filtros de documento
  const tipoNomes = getTipoDocumentoNomes();
  if (tipoNomes.length) baseBody.tipo_documento_nomes = tipoNomes;

  const descricaoRaw = document.getElementById('gemini-descricao').value;
  const descricoes   = descricaoRaw.split('\n').map(s => s.trim()).filter(Boolean);
  if (descricoes.length) baseBody.descricoes = descricoes;

  const descricaoOutrosRaw = document.getElementById('gemini-descricao-outros').value;
  const descricoesOutros   = descricaoOutrosRaw.split('\n').map(s => s.trim()).filter(Boolean);
  if (descricoesOutros.length) baseBody.descricoes_outros = descricoesOutros;

  const nupsToProcess = [...selectedNups];
  const resultBox     = document.getElementById('gemini-result');
  const btnSend       = document.getElementById('btn-send-gemini');

  resultBox.className = 'result-box visible';
  resultBox.innerHTML = `<div style="color:#64748b;font-size:0.8rem">Processando ${nupsToProcess.length} NUP(s)...</div>`;
  btnSend._orig     = btnSend.innerHTML;
  btnSend.innerHTML = `<span class="spinner"></span>Processando...`;
  btnSend.disabled  = true;

  const results = [];

  for (let i = 0; i < nupsToProcess.length; i++) {
    const nup = nupsToProcess[i];
    resultBox.innerHTML = `<div style="color:#64748b;font-size:0.8rem">Processando NUP ${i + 1} de ${nupsToProcess.length}: ${escapeHtml(nup)}...</div>`;

    try {
      const body = { ...baseBody, nup, order_direction: orderDir, document_limit: docLimit };
      const res  = await fetch(`${API_BASE}/sendgemini`, {
        method: 'POST', headers: authHeaders(), body: JSON.stringify(body),
      });
      const data = await res.json();
      results.push(res.ok ? { nup, data } : { nup, error: data.error || 'Erro desconhecido' });
    } catch (e) {
      results.push({ nup, error: e.message });
    }
  }

  btnSend.innerHTML = btnSend._orig;
  btnSend.disabled  = false;

  // Renderiza resultados
  resultBox.className = 'result-box visible success';
  resultBox.innerHTML = results.map(r => {
    if (r.error) {
      return `<div class="nup-result-block error-block">
        <div class="nup-result-header">❌ ${escapeHtml(r.nup)}</div>
        <div class="nup-result-error">${escapeHtml(r.error)}</div>
      </div>`;
    }
    const d    = r.data;
    const meta = [
      d.documents_processed ? `${d.documents_processed} doc(s)` : null,
      `Modelo: ${escapeHtml(d.model)}`,
      `Em: ${escapeHtml(d.timestamp)}`,
    ].filter(Boolean).join(' · ');
    return `<div class="nup-result-block">
      <div class="nup-result-header">✓ ${escapeHtml(r.nup)}</div>
      <div class="nup-result-meta">${meta}</div>
      <div class="nup-result-body">${escapeHtml(d.response)}</div>
    </div>`;
  }).join('');

  renderEvalTable(results);
});

// ── Tabela de avaliação ────────────────────────────────────────────────────

/**
 * Renderiza a tabela de avaliação dos resultados do Gemini.
 * Acumula resultados: NUPs novos são adicionados, existentes têm a resposta atualizada.
 * Avaliações manuais (certo/errado, esperada, impacto) são preservadas.
 *
 * @param {{ nup: string, data?: object, error?: string }[]} results
 */
function renderEvalTable(results) {
  const successResults = results.filter(r => !r.error);
  if (successResults.length === 0) return;

  // Salvar avaliações manuais existentes antes de recriar a tabela
  evalAccumulated.forEach(entry => {
    const nupKey = entry.nup.replace(/[^a-zA-Z0-9]/g, '_');
    const certoEl    = document.getElementById(`eval-certo-${nupKey}`);
    const esperadaEl = document.getElementById(`eval-esperada-${nupKey}`);
    const impactoEl  = document.getElementById(`eval-impacto-${nupKey}`);
    if (certoEl)    entry.eval.certo    = certoEl.value;
    if (esperadaEl) entry.eval.esperada = esperadaEl.value;
    if (impactoEl)  entry.eval.impacto  = impactoEl.value;
  });

  // Merge: atualizar existentes ou adicionar novos
  for (const r of successResults) {
    const existing = evalAccumulated.find(e => e.nup === r.nup);
    if (existing) {
      existing.data = r.data;  // atualiza resposta do Gemini
    } else {
      evalAccumulated.push({ nup: r.nup, data: r.data, eval: { certo: 'Certo', esperada: '', impacto: '' } });
    }
  }

  // Remover seção anterior e recriar
  document.getElementById('eval-section')?.remove();

  const userName = localStorage.getItem('sapiens_nome') || localStorage.getItem('sapiens_username') || '—';
  const section  = document.createElement('div');
  section.id        = 'eval-section';
  section.className = 'card eval-section';

  const rotuloOptions = ROTULOS_SELETIVIDADE
    .map(r => `<option value="${escapeHtml(r)}">${escapeHtml(r)}</option>`)
    .join('');

  const rows = evalAccumulated.map(entry => {
    const nupKey = entry.nup.replace(/[^a-zA-Z0-9]/g, '_');
    const cnj = nupCnjMap[entry.nup] || '';
    const ev  = entry.eval;
    return `<tr data-nup="${escapeHtml(entry.nup)}">
      <td class="eval-cell">${escapeHtml(entry.nup)}</td>
      <td class="eval-cell">${escapeHtml(cnj)}</td>
      <td class="eval-cell eval-response">${escapeHtml(entry.data.response)}</td>
      <td class="eval-cell">
        <select class="eval-select" id="eval-certo-${nupKey}">
          <option value="">—</option>
          <option value="Certo"${ev.certo === 'Certo' ? ' selected' : ''}>Certo</option>
          <option value="Errado"${ev.certo === 'Errado' ? ' selected' : ''}>Errado</option>
        </select>
      </td>
      <td class="eval-cell">
        <select class="eval-select eval-select-rotulo" id="eval-esperada-${nupKey}">
          <option value="">— selecione —</option>
          ${rotuloOptions.replace(
            `value="${escapeHtml(ev.esperada)}"`,
            `value="${escapeHtml(ev.esperada)}" selected`
          )}
        </select>
      </td>
      <td class="eval-cell">
        <select class="eval-select" id="eval-impacto-${nupKey}">
          <option value="">—</option>
          <option value="Leve"${ev.impacto === 'Leve' ? ' selected' : ''}>Leve</option>
          <option value="Médio"${ev.impacto === 'Médio' ? ' selected' : ''}>Médio</option>
          <option value="Grave"${ev.impacto === 'Grave' ? ' selected' : ''}>Grave</option>
        </select>
      </td>
    </tr>`;
  }).join('');

  section.innerHTML = `
    <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:0.5rem;margin-bottom:1rem">
      <h2 style="margin:0">Avaliação dos Resultados (${evalAccumulated.length} NUPs)</h2>
      <div style="display:flex;gap:0.5rem;flex-wrap:wrap;align-items:center">
        <label style="font-size:0.82rem;display:flex;align-items:center;gap:0.3rem;color:#94a3b8;cursor:pointer">
          <input type="checkbox" id="obs-append-mode" checked />
          Acrescentar à observação existente
        </label>
        <button class="btn secondary" id="btn-clear-eval">🗑 Limpar Avaliação</button>
        <button class="btn secondary" id="btn-update-obs">📝 Atualizar Observações</button>
        <button class="btn" id="btn-export-excel">⬇ Exportar Excel</button>
      </div>
    </div>
    <div id="update-obs-status"></div>
    <div class="eval-table-wrap">
      <table class="eval-table">
        <thead>
          <tr>
            <th>NUP</th><th>Número CNJ</th><th>Resposta Gemini</th>
            <th>Certo ou Errado</th><th>Resposta Esperada</th><th>Impacto Gerado</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    </div>`;

  document.getElementById('gemini-result').insertAdjacentElement('afterend', section);

  // ── Limpar avaliação ────────────────────────────────────────────────────
  section.querySelector('#btn-clear-eval').addEventListener('click', () => {
    evalAccumulated = [];
    document.getElementById('eval-section')?.remove();
  });

  // ── Exportar Excel ──────────────────────────────────────────────────────
  section.querySelector('#btn-export-excel').addEventListener('click', () => {
    // Salvar estado atual dos selects antes de exportar
    evalAccumulated.forEach(entry => {
      const nupKey = entry.nup.replace(/[^a-zA-Z0-9]/g, '_');
      entry.eval.certo    = document.getElementById(`eval-certo-${nupKey}`)?.value || '';
      entry.eval.esperada = document.getElementById(`eval-esperada-${nupKey}`)?.value || '';
      entry.eval.impacto  = document.getElementById(`eval-impacto-${nupKey}`)?.value || '';
    });
    exportExcel(evalAccumulated, userName, getMultiselectValues('setor'));
  });

  // ── Atualizar observações ───────────────────────────────────────────────
  section.querySelector('#btn-update-obs').addEventListener('click', async () => {
    const btn    = section.querySelector('#btn-update-obs');
    const status = section.querySelector('#update-obs-status');
    const appendMode = section.querySelector('#obs-append-mode')?.checked ?? true;
    btn.disabled  = true;
    btn.innerHTML = `<span class="spinner"></span>Atualizando...`;
    status.innerHTML = '';

    const ok = [], erros = [];

    for (const entry of evalAccumulated) {
      const taskId = nupTaskIdMap[entry.nup];
      if (!taskId) { erros.push(`${entry.nup}: ID da tarefa não encontrado`); continue; }
      try {
        const textoComPrefixo = `TRIAGEM IA - ${entry.data.response}`;
        const res  = await fetch(`${API_BASE}/updateObservacao`, {
          method: 'POST', headers: authHeaders(),
          body: JSON.stringify({ task_id: taskId, texto: textoComPrefixo, append: appendMode }),
        });
        const data = await res.json();
        res.ok ? ok.push(entry.nup) : erros.push(`${entry.nup}: ${data.error || 'Erro desconhecido'}`);
      } catch (e) {
        erros.push(`${entry.nup}: ${e.message}`);
      }
    }

    btn.disabled  = false;
    btn.innerHTML = '📝 Atualizar Observações';

    const lines = [];
    if (ok.length)    lines.push(`<span style="color:#22c55e">✓ ${ok.length} tarefa(s) atualizada(s): ${ok.join(', ')}</span>`);
    if (erros.length) lines.push(`<span style="color:#fca5a5">✗ ${erros.length} erro(s):<br>${erros.map(escapeHtml).join('<br>')}</span>`);
    status.innerHTML = `<div style="font-size:0.82rem;margin-bottom:0.75rem;line-height:1.6">${lines.join('<br>')}</div>`;
  });
}

// ── Exportação Excel ───────────────────────────────────────────────────────

/**
 * Exporta os resultados da avaliação para um arquivo .xlsx.
 *
 * @param {object[]} results         - Resultados com sucesso
 * @param {string}   userName        - Nome do usuário logado
 * @param {string[]} setoresSelecionados
 */
function exportExcel(results, userName, setoresSelecionados = []) {
  const XLSX = window.XLSX;
  if (!XLSX) { alert('Biblioteca XLSX não carregada.'); return; }

  const wb           = XLSX.utils.book_new();
  const dataHoje     = new Date().toLocaleDateString('pt-BR');
  const setoresTexto = setoresSelecionados.length ? setoresSelecionados.join(', ') : allSetores.join(', ');
  const nupsList     = results.map(r => r.nup).join(', ');

  const sheetData = [
    ['Usuário:', userName],
    ['Data:', dataHoje],
    ['Setores:', setoresTexto],
    ['NUPs Selecionados:', nupsList],
    [],
    ['NUP', 'Número CNJ', 'Resposta Gemini', 'Certo ou Errado', 'Resposta Esperada', 'Impacto Gerado'],
  ];

  results.forEach(entry => {
    const nupKey = entry.nup.replace(/[^a-zA-Z0-9]/g, '_');
    sheetData.push([
      entry.nup,
      nupCnjMap[entry.nup] || '',
      entry.data.response,
      entry.eval?.certo    || document.getElementById(`eval-certo-${nupKey}`)?.value    || '',
      entry.eval?.esperada || document.getElementById(`eval-esperada-${nupKey}`)?.value || '',
      entry.eval?.impacto  || document.getElementById(`eval-impacto-${nupKey}`)?.value  || '',
    ]);
  });

  const ws = XLSX.utils.aoa_to_sheet(sheetData);
  ws['!cols'] = [{ wch: 24 }, { wch: 24 }, { wch: 60 }, { wch: 16 }, { wch: 40 }, { wch: 40 }];

  XLSX.utils.book_append_sheet(wb, ws, 'EDCJUD1 Seletividade');

  const nomeArquivo = (userName || 'usuario').replace(/\s+/g, '_');
  const dataISO     = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(wb, `triagem_ia_${nomeArquivo}_${dataISO}.xlsx`);
}

// =============================================================================
// 10. Carregar / salvar prompts em .txt
// =============================================================================

/**
 * Configura os botões de carregar e salvar para um par de prompt/textarea.
 *
 * @param {string} btnLoadId     - ID do botão "Carregar"
 * @param {string} btnSaveId     - ID do botão "Salvar"
 * @param {string} fileInputId   - ID do input[type=file] oculto
 * @param {string} textareaId    - ID do textarea alvo
 * @param {string} defaultFilename - Nome padrão sugerido ao salvar
 */
function setupPromptFilePair(btnLoadId, btnSaveId, fileInputId, textareaId, defaultFilename) {
  const btnLoad   = document.getElementById(btnLoadId);
  const btnSave   = document.getElementById(btnSaveId);
  const fileInput = document.getElementById(fileInputId);
  const textarea  = document.getElementById(textareaId);

  btnLoad.addEventListener('click', () => fileInput.click());

  fileInput.addEventListener('change', () => {
    const file = fileInput.files[0];
    if (!file) return;
    const reader  = new FileReader();
    reader.onload = e => { textarea.value = e.target.result; };
    reader.readAsText(file, 'UTF-8');
    fileInput.value = '';
  });

  btnSave.addEventListener('click', () => {
    const text = textarea.value;
    if (!text.trim()) return;
    const nome     = prompt('Nome do arquivo:', defaultFilename);
    if (!nome) return;
    const filename = nome.endsWith('.md') ? nome : nome + '.md';
    const blob     = new Blob([text], { type: 'text/markdown;charset=utf-8' });
    const a        = document.createElement('a');
    a.href         = URL.createObjectURL(blob);
    a.download     = filename;
    a.click();
    URL.revokeObjectURL(a.href);
  });
}

setupPromptFilePair('btn-prompt-load', 'btn-prompt-save', 'input-prompt-file', 'gemini-prompt', 'prompt.md');
setupPromptFilePair('btn-system-load', 'btn-system-save', 'input-system-file', 'gemini-system', 'system_prompt.md');

// =============================================================================
// 11. Inicialização
// =============================================================================

// Prompt padrão de seletividade DCJUD1
const DEFAULT_PROMPT = `A SAÍDA DEVE RETORNAR apenas UMA ÚNICA EXPRESSÃO: um rótulo, nada mais que isso.

Analise internamente cada item na ordem de prioridade abaixo. Ao encontrar o PRIMEIRO item aplicável, retorne APENAS o rótulo correspondente, sem justificativa.

1) Caso haja sentença proferida ou trânsito em julgado, verifique as seguintes situações:
1.1) SENTENÇA PGTO PFE: Caso seja sentença de extinção por pagamento com manifestação FAVORÁVEL da exequente.
1.2) SENTENÇA PGTO CONTRÁRIA: Caso seja sentença de extinção por pagamento com manifestação CONTRÁRIA da exequente.
1.3) SENTENÇA PRESCRIÇÃO FAVORÁVEL: Caso haja sentença de extinção por prescrição com manifestação FAVORÁVEL da exequente.
1.4) SENTENÇA PRESCRIÇÃO CONTRÁRIA: Caso haja sentença de extinção por prescrição com manifestação CONTRÁRIA da exequente.
1.5) SENTENÇA TEMA 1184: Caso haja sentença de extinção por ausência de interesse de agir, com base no Tema 1184 do STF, regulamentado pela Resolução CNJ nº 547/2024.
1.6) SENTENÇA DESISTÊNCIA DA AÇÃO: Caso haja sentença de extinção por desistência da ação.
1.7) SENTENÇA ABANDONO DA CAUSA: Caso haja sentença de extinção por abandono da causa.
1.8) SENTENÇA DE CANCELAMENTO CDA: Caso haja uma sentença de extinção do processo por cancelamento da Certidão da Dívida Ativa (CDA).
1.9) SENTENÇA DE PRÉ-EXECUTIVIDADE ACOLHIDA: Caso haja sentença acolhendo a exceção de pré-executividade suscitada pela parte.
1.10) SENTENÇA ÓBITO: Caso haja sentença de extinção do processo por óbito da parte executada.
1.11) SENTENÇA OUTRAS: Caso haja sentença em outras situações.
2) MANIFESTAÇÃO DE PRESCRIÇÃO SEM SENTENÇA: Caso haja manifestação da parte exequente informando não haver causa suspensiva ou interruptiva da prescrição, sem haver sentença no processo.
3) APRESENTAR CONTRARRAZÕES: Caso haja intimação, ato ordinatório, despacho judicial ou decisão judicial determinando a apresentação de contrarrazões.
4) MANIFESTAR TEMA 1184 STF: Caso haja intimação, ato ordinatório, despacho judicial ou decisão judicial determinando manifestação especificamente sobre a Resolução n. 547 de 2024 do CNJ ou o Tema 1.184 do STF.
5) MANIFESTAR PRESCRIÇÃO INTERCORRENTE: Caso haja intimação, ato ordinatório, despacho judicial ou decisão judicial determinando manifestação especificamente sobre prescrição intercorrente.
6) MANIFESTAR EXCEÇÃO DE PRÉ-EXECUTIVIDADE: Caso haja intimação, ato ordinatório, despacho judicial ou decisão judicial determinando manifestação especificamente sobre exceção de pré-executividade.
7) MANIFESTAR PAGAMENTO: Caso haja intimação, ato ordinatório, despacho judicial ou decisão judicial determinando manifestação sobre alegação de pagamento ou quitação pela parte executada.
8) MANIFESTAR PARCELAMENTO: Caso haja intimação, ato ordinatório, despacho judicial ou decisão judicial determinando manifestação sobre pedido de parcelamento ou manutenção de parcelamento.
9) MANIFESTAR DOCUMENTOS DA CEF: Caso haja intimação, ato ordinatório, despacho judicial ou decisão judicial determinando manifestação sobre documentos juntados pela Caixa Econômica Federal (CEF).
10) MANIFESTAR PETIÇÃO DA PARTE EXECUTADA: Caso haja intimação, ato ordinatório, despacho judicial ou decisão judicial determinando manifestação sobre petição da parte executada que NÃO se enquadre nos itens 5 a 9.
11) Caso o processo esteja suspenso por determinação judicial, verifique as seguintes situações:
11.1) PROCESSO SUSPENSO PELO ART. 40 COM MANIFESTAÇÃO FAVORÁVEL: Caso a suspensão seja com base no art. 40 da Lei de Execução Fiscal, com manifestação FAVORÁVEL da parte exequente.
11.2) PROCESSO SUSPENSO PELO ART. 40 SEM MANIFESTAÇÃO FAVORÁVEL: Caso a suspensão seja com base no art. 40 da Lei de Execução Fiscal, sem manifestação FAVORÁVEL da parte exequente.
11.3) PROCESSO SUSPENSO POR TRANSAÇÃO OU PARCELAMENTO COM MANIFESTAÇÃO FAVORÁVEL: Caso a suspensão seja com base em transação ou formalização do parcelamento do débito/dívida, com manifestação FAVORÁVEL da parte exequente.
11.4) PROCESSO SUSPENSO POR TRANSAÇÃO OU PARCELAMENTO SEM MANIFESTAÇÃO FAVORÁVEL: Caso a suspensão seja com base em transação ou formalização do parcelamento do débito/dívida, sem manifestação FAVORÁVEL da parte exequente.
11.5) PROCESSO SUSPENSO POR MOTIVOS DIVERSOS COM MANIFESTAÇÃO FAVORÁVEL: Caso a suspensão seja por outros motivos, com manifestação FAVORÁVEL da parte exequente.
11.6) PROCESSO SUSPENSO POR MOTIVOS DIVERSOS SEM MANIFESTAÇÃO FAVORÁVEL: Caso a suspensão seja por outros motivos, sem manifestação FAVORÁVEL da parte exequente.
12) PEDIDO DE SUSPENSÃO FORMULADO SEM APRECIAÇÃO JUDICIAL: Caso haja pedido expresso de suspensão pela parte exequente, sem decisão judicial que determine a suspensão.
13) VERIFICAR PARCELAMENTO FORMALIZADO OU EM FORMALIZAÇÃO: Caso haja parcelamento formalizado ou em formalização.
14) VERIFICAR BLOQUEIO DE VALORES: Caso haja informação de bloqueio de valores pelo sistema BACENJUD ou SISBAJUD do Judiciário.
15) ADOTAR PROVIDÊNCIAS ADMINISTRATIVAS: Caso haja algum pedido para adotar providência administrativa. Por exemplo: juntar um processo administrativo.
16) VERIFICAR GARANTIA ÚTIL: Caso haja penhora efetiva de bens, considerando apenas quando houver determinação judicial da penhora, não apenas acautelamento de bens.
Default (Caso Padrão):
17) PETICIONAR SUSPENSÃO ART. 40: Caso NÃO haja nenhuma das situações anteriores.

A saída deve ser apenas o rótulo selecionado de acordo com a ordem de prioridade.`;

// Preencher o prompt padrão se o campo estiver vazio
const promptField = document.getElementById('gemini-prompt');
if (promptField && !promptField.value.trim()) {
  promptField.value = DEFAULT_PROMPT;
}

// Health check apenas sob demanda (botão no painel Config) — sem polling periódico
// para permitir que o Cloud Run escale a zero quando ocioso.
