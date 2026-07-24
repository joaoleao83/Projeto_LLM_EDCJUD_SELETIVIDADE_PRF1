# Documentação Técnica — Triagem IA

## EDCJUD1 Seletividade · SuperSapiens · Google Gemini

---

## 1. Visão Geral

O sistema **Triagem IA** é uma aplicação web que automatiza a análise de processos judiciais da carteira DCJUD1 (Seletividade). Ele integra três sistemas:

- **SuperSapiens** (AGU) — fonte dos processos, tarefas e documentos
- **Google Gemini** — modelo de linguagem que analisa os documentos e classifica os processos
- **Interface web** — painel de controle para o usuário operar tudo sem precisar programar

O fluxo principal é: o usuário seleciona tarefas no SuperSapiens → escolhe quais NUPs processar → configura um prompt → o sistema baixa os documentos, envia ao Gemini e exibe a classificação → o usuário avalia e exporta os resultados.

### Modos de operação

| Modo     | Frontend                           | Backend                   | Uso                              |
| -------- | ---------------------------------- | ------------------------- | -------------------------------- |
| Local    | `frontend/index.html` no navegador | Flask em `localhost:5001` | Desenvolvimento e uso individual |
| Produção | Firebase Hosting                   | Cloud Run (GCP)           | Acesso remoto pela equipe        |

---

## 2. Arquitetura

```text
┌─────────────────────────────────────────────────────────────┐
│                     Máquina do usuário                      │
│                                                             │
│  ┌──────────────────────┐      ┌────────────────────────┐  │
│  │   Navegador (HTML)   │◄────►│   Flask API (Python)   │  │
│  │                      │      │   localhost:5001        │  │
│  │  index.html          │      │                        │  │
│  │  app.js              │      │  FLASK_API_TRIAGEM_IA  │  │
│  │  style.css           │      │  .py                   │  │
│  └──────────────────────┘      └──────────┬─────────────┘  │
│                                           │                 │
└───────────────────────────────────────────┼─────────────────┘
                                            │ HTTPS
                    ┌───────────────────────┼───────────────────┐
                    │                       │                   │
                    ▼                       ▼                   │
        ┌─────────────────────┐  ┌──────────────────────┐      │
        │  SuperSapiens (AGU) │  │   Google Gemini API  │      │
        │  supersapiensbackend│  │   generativelanguage │      │
        │  .agu.gov.br        │  │   .googleapis.com    │      │
        └─────────────────────┘  └──────────────────────┘      │
```

### Componentes

| Componente                         | Tecnologia           | Responsabilidade                                             |
| ---------------------------------- | -------------------- | ------------------------------------------------------------ |
| `frontend/index.html`             | HTML5                | Estrutura da interface                                       |
| `frontend/app.js`                 | JavaScript (ES2022)  | Toda a lógica do cliente                                     |
| `frontend/style.css`              | CSS3                 | Tema escuro, layout responsivo                               |
| `frontend/env-config.js`          | JavaScript           | URL da API (sobrescrita no deploy para apontar ao Cloud Run) |
| `backend/FLASK_API_TRIAGEM_IA.py` | Python 3.11+ / Flask | API REST, integração com SuperSapiens e Gemini               |
| `.env`                             | dotenv               | Chave da API do Gemini                                       |

### Comunicação

O frontend se comunica **exclusivamente** com a API Flask via `fetch()` em JSON. A API Flask, por sua vez, faz chamadas HTTPS para o SuperSapiens e para o Google Gemini. O navegador nunca acessa essas APIs externas diretamente.

---

## 3. Backend — `FLASK_API_TRIAGEM_IA.py`

### 3.1 Configuração e constantes

```python
SAPIENS_BASE_URL       = "https://supersapiensbackend.agu.gov.br"
DEFAULT_GEMINI_MODEL   = "gemini-3.1-pro-preview"
MAX_CONTENT_LENGTH     = 1_000_000   # ~1 MB de texto por requisição
TOKEN_TTL              = 3_600       # cache de token: 1 hora
NUP_CACHE_TTL          = 900         # cache de NUP: 15 minutos
```

A chave do Gemini é lida do arquivo `.env` via `python-dotenv`:

```text
GOOGLE_CLOUD_API_KEY=AIza...
```

### 3.2 Rate limiting

A API usa `flask-limiter` para proteger contra abuso:

| Endpoint             | Limite        | Motivo                              |
| -------------------- | ------------- | ----------------------------------- |
| `POST /authenticate` | 10 por minuto | Proteção contra força bruta         |
| `POST /sendgemini`   | 20 por minuto | Proteção contra abuso da API Gemini |
| Demais endpoints     | Sem limite    | —                                   |

O armazenamento é em memória (`memory://`), suficiente para instância única.

### 3.3 Sistema de cache em memória

O backend mantém dois dicionários em memória para evitar chamadas repetidas às APIs externas:

**Cache de tokens** (`_token_cache`)

- Armazena o payload do token JWT validado pelo SuperSapiens
- TTL: 1 hora | Máximo: 100 entradas
- Evita uma chamada de rede a cada requisição autenticada

**Cache de NUPs** (`_nup_cache`)

- Armazena o texto extraído dos documentos de cada NUP
- TTL: 15 minutos | Máximo: 50 entradas
- A chave inclui NUP + ordem + filtros, então combinações diferentes geram entradas separadas
- Evita baixar e processar os mesmos PDFs repetidamente

Funções de cache:

- `_evict_cache()` — remove entradas expiradas e as mais antigas se o limite for atingido
- `_cache_get()` — retorna o valor se existir e não tiver expirado
- `_cache_set()` — armazena um valor, chamando evict antes

### 3.4 Autenticação e decorator `@token_required`

O fluxo de autenticação:

```text
Usuário → POST /authenticate → Flask → POST SuperSapiens /auth/ldap_get_token
                                                    ↓
                                              token JWT
                                                    ↓
                              Flask → { token } → Frontend → localStorage
```

Em todas as requisições subsequentes, o frontend envia `Authorization: Bearer <token>`. O decorator `@token_required` intercepta, valida o token no SuperSapiens (com cache) e injeta `request.token` e `request.user_info` na função do endpoint.

O token é renovado automaticamente pelo frontend a cada 45 minutos via `POST /refresh-token`.

### 3.5 Funções de acesso ao SuperSapiens

| Função                                  | Descrição                                                              |
| --------------------------------------- | ---------------------------------------------------------------------- |
| `_sapiens_get(token, path, params)`     | GET genérico com autenticação. Retorna JSON ou None                    |
| `get_profile(token)`                    | Retorna o perfil do usuário (`/profile`)                               |
| `get_tasks(token, ...)`                 | Busca tarefas abertas com filtros (setor, pasta, observação, etiquetas)|
| `get_documents(token, nup, ...)`        | Retorna as juntadas de um NUP com documentos e componentes digitais    |
| `_download_components(token, juntadas)` | Baixa o conteúdo binário de cada componente digital                    |
| `_extract_text(components)`             | Extrai texto de PDFs (via PyMuPDF) e HTMLs (via BeautifulSoup)         |

**Lógica de pasta em `get_tasks`:**

- `folder_nome = "ENTRADA"` → filtra por `folder.id isNull`
- `folder_id = <id>` → filtra por ID da pasta
- `folder_nome = <outro>` → filtra por nome
- Nenhum informado → padrão ENTRADA

### 3.6 Extração de conteúdo — `extract_nup_content()`

Esta é a função central do pipeline de processamento:

```text
NUP
 │
 ├─ Verifica cache → retorna se hit
 │
 ├─ get_documents() em lotes de 100 → todas as juntadas
 │
 ├─ Filtra apenas juntadas com componentesDigitais
 │
 ├─ Aplica filtros (se informados):
 │    AND entre os dois critérios quando ambos informados:
 │    ├─ tipo_documento_nomes: comparação exata em tipoDocumento.nome
 │    │   (exceto "OUTROS" → busca parcial em tipoDocumento.descricao)
 │    └─ descricoes: busca parcial (OR entre termos) em juntada.descricao
 │
 ├─ Limita pela quantidade escolhida pelo usuário (document_limit)
 │
 ├─ _download_components() → conteúdo binário base64
 │
 ├─ _extract_text() → lista de strings
 │
 └─ Armazena no cache → retorna lista de textos
```

**Parâmetros de filtragem:**

- Se nenhum filtro for informado, todos os documentos com componentes digitais são processados
- A lógica entre tipo de documento e descrição é **AND**: ambos os critérios devem ser satisfeitos quando ambos são informados
- Dentro de `descricoes`, a lógica é **OR**: qualquer termo encontrado na descrição da juntada inclui o documento

### 3.7 Integração com o Gemini — `send_to_gemini()`

O prompt enviado ao Gemini é montado dinamicamente com quatro seções:

```text
## CONTEXTO
Você receberá N documento(s) de um processo, em ordem [crescente|decrescente].
Leia todos antes de responder.

## DOCUMENTOS DO PROCESSO
### Documento 1 de N
[texto extraído]
...

## REGRAS DE RESPOSTA
- Baseie-se EXCLUSIVAMENTE no conteúdo dos documentos acima.
- Se a informação não constar nos documentos, informe explicitamente.
- Não invente, suponha ou extrapole dados ausentes.
- Seja direto, objetivo e use linguagem formal.
- Estruture a resposta com listas ou tópicos quando facilitar a leitura.

## SOLICITAÇÃO
[prompt do usuário]
```

O conteúdo total é truncado em 1 MB antes do envio (`_truncate_contents()`). Quando o último documento precisa ser cortado, preserva o início e o final do texto (corta o meio), pois informações relevantes costumam estar nas extremidades dos documentos jurídicos. Parâmetros numéricos são limitados (clamped) a intervalos válidos antes de serem passados à API.

**Modelos disponíveis:**

- `gemini-3.1-pro-preview` (padrão)
- `gemini-2.5-flash`
- `gemini-2.5-pro`
- `gemini-2.0-flash`
- `gemini-1.5-pro`

### 3.8 Endpoints da API

#### `POST /authenticate`

Autentica o usuário via LDAP do SuperSapiens. Rate limit: 10/min.

```json
// Request
{ "username": "usuario.ldap", "password": "senha" }

// Response 200
{ "token": "eyJ..." }

// Response 401
{ "error": "Usuário ou senha inválidos" }
```

---

#### `POST /refresh-token`

Renova o token JWT usando o endpoint de refresh do SuperSapiens. Requer token válido. O frontend chama automaticamente a cada 45 minutos.

```json
// Response 200
{ "token": "eyJ...(novo)" }
```

---

#### `GET /health`

Verifica o status da API. Não requer autenticação.

```json
// Response 200
{
  "status": "ok",
  "gemini_configured": true,
  "default_model": "gemini-3.1-pro-preview",
  "token_cache_size": 3,
  "nup_cache_size": 12
}
```

---

#### `GET /me`

Retorna o payload do token do usuário autenticado.

```json
// Response 200
{ "user_info": { "id": 123, "nome": "...", "username": "..." }, "message": "Token válido" }
```

---

#### `GET /getFilters`

Retorna os setores (extraídos das lotações do perfil) e pastas do usuário.

```json
// Response 200
{
  "setores": ["DCJUD1", "DCJUD2"],
  "pastas": ["ENTRADA", "Urgentes", "Aguardando"]
}
```

---

#### `GET /getEtiquetas`

Retorna etiquetas de tarefa agrupadas por escopo, extraindo os IDs de lotação do perfil do usuário (setor, unidade, órgão central).

```json
// Response 200
{
  "usuario":  [{ "id": 1, "nome": "Urgente" }],
  "setor":    [{ "id": 2, "nome": "Prescrição" }],
  "unidade":  [],
  "orgao":    []
}
```

---

#### `GET /getTipoDocumento`

Retorna todos os tipos de documento do SuperSapiens, paginando automaticamente até coletar todos.

```json
// Response 200
[
  { "id": 10, "nome": "Sentença" },
  { "id": 11, "nome": "Despacho" }
]
```

---

#### `POST /getTasks`

Retorna NUPs das tarefas abertas do usuário. Todos os parâmetros são opcionais. Pagina automaticamente para coletar todas as tarefas.

```json
// Request
{
  "setor_responsavel_nome": "DCJUD1",
  "setor_responsavel_id": 123,
  "folder_nome": "ENTRADA",
  "folder_id": 456,
  "observacao": "urgente",
  "etiqueta_ids": [1, 5]
}

// Response 200
[
  { "id": 456, "nup": "00000.000001/2024-01", "cnj": "1234567-89.2024.4.01.3400", "observacao": "" }
]
```

---

#### `POST /updateObservacao`

Atualiza o campo observação de uma tarefa no SuperSapiens (truncado em 255 caracteres). Suporta modo acrescentar (`append: true`) que concatena com a observação existente separando por ` | `.

```json
// Request
{ "task_id": 456, "texto": "TRIAGEM IA - SENTENÇA PGTO PFE", "append": true }

// Response 200
{ "success": true, "task_id": 456, "observacao": "obs anterior | TRIAGEM IA - SENTENÇA PGTO PFE" }
```

---

#### `POST /sendgemini`

Endpoint principal. Extrai documentos do NUP e envia ao Gemini. Rate limit: 20/min.

```json
// Request
{
  "nup": "00000.000001/2024-01",
  "prompt": "Classifique este processo conforme os rótulos DCJUD1.",
  "model": "gemini-3.1-pro-preview",
  "system_prompt": "Você é um assistente jurídico...",
  "temperature": 0.7,
  "top_p": 0.95,
  "max_tokens": 65535,
  "document_limit": 10,
  "order_direction": "DESC",
  "tipo_documento_nomes": ["Sentença"],
  "descricoes": ["pagamento", "prescrição"]
}

// Response 200
{
  "nup": "00000.000001/2024-01",
  "response": "SENTENÇA PGTO PFE",
  "model": "gemini-3.1-pro-preview",
  "timestamp": "2026-03-23T14:30:00.000000",
  "documents_processed": 3,
  "processed_by": "usuario.ldap"
}

// Response 404
{ "error": "Nenhum documento válido encontrado para o NUP: ..." }
```

---

## 4. Frontend — `app.js`

O frontend é vanilla JavaScript (sem frameworks), organizado em 11 seções:

### 4.1 Configuração e utilitários

```javascript
const API_BASE = window.__ENV__?.API_BASE || 'http://127.0.0.1:5001';
```

Em produção, `env-config.js` sobrescreve `window.__ENV__.API_BASE` para apontar ao Cloud Run. Localmente, usa o Flask direto.

Funções utilitárias:

- `getToken() / setToken() / clearToken()` — gerenciam o token JWT no `localStorage`
- `authHeaders()` — retorna os headers com `Authorization: Bearer <token>`
- `escapeHtml(str)` — sanitiza strings antes de inserir no DOM (prevenção de XSS)
- `showResult(boxId, content, type)` — exibe conteúdo em uma caixa de resultado
- `setLoading(btnId, loading)` — alterna o estado visual de carregamento de um botão

### 4.2 Login, sessão e renovação de token

Na inicialização, o script verifica se há um token salvo no `localStorage` e tenta validá-lo em `GET /me`. Se válido, exibe a aplicação diretamente; caso contrário, exibe a tela de login.

O token é renovado automaticamente a cada 45 minutos via `POST /refresh-token`. Se o refresh falhar com 401, o usuário é redirecionado para a tela de login.

Dados persistidos no `localStorage`:

- `sapiens_token` — token JWT
- `sapiens_username` — nome de usuário
- `sapiens_nome` — nome completo (preenchido após `/me`)

### 4.3 Navegação

A navegação entre os quatro painéis (Configuração, Meu Perfil, Tarefas, Gemini) é feita por troca de classes CSS (`active`) nos botões do `<nav>` e nos `<div class="panel">`. A função `goToGeminiPanel()` permite navegação programática (usada pelo botão "Ir para Gemini →").

### 4.4 Filtros

**Multiselect genérico (setor / pasta)** — `buildMultiselect(key, items, placeholder)`

- Renderiza checkboxes a partir de uma lista de strings
- Checkbox "Selecionar todos" com estado indeterminado
- `getMultiselectValues(key)` retorna os valores marcados

**Etiquetas** — acordeões expansíveis por grupo (usuário, setor, unidade, órgão)

**Tipo de documento** — `buildTipoDocMultiselect(items)`

- Estado centralizado em `Set<string>` de nomes selecionados
- Campo de busca filtra a lista sem perder seleções
- Tags removíveis fixas no topo do dropdown (sticky)
- Carregamento lazy: só chama `GET /getTipoDocumento` quando o dropdown é aberto pela primeira vez
- `getTipoDocumentoNomes()` expõe o Set como array

### 4.5 Painel Tarefas

Fluxo de busca:

1. Usuário configura filtros (setor, pasta, observação, etiquetas)
2. Clica em "Buscar Tarefas"
3. O frontend monta o produto cartesiano setor × pasta e dispara todas as combinações em paralelo via `Promise.all()`
4. Os resultados são deduplicados por NUP
5. A checklist de NUPs é renderizada com informações de CNJ, ID da tarefa e observação

Estado global compartilhado com o painel Gemini:

```javascript
let allNups      = [];        // todos os NUPs encontrados
let selectedNups = new Set(); // NUPs marcados pelo usuário
let nupCnjMap    = {};        // NUP → número CNJ
let nupTaskIdMap = {};        // NUP → ID da tarefa (para updateObservacao)
```

### 4.6 Painel Gemini

**Envio e processamento:**

- Os NUPs são processados **sequencialmente** (um por vez) para não sobrecarregar a API
- O progresso é exibido em tempo real ("Processando NUP 2 de 5: ...")
- Cada NUP gera uma chamada independente a `POST /sendgemini`
- Resultados com erro são exibidos separadamente dos bem-sucedidos

**Parâmetros configuráveis pelo usuário:**

| Parâmetro            | Padrão                 | Intervalo  |
| -------------------- | ---------------------- | ---------- |
| Modelo               | gemini-3.1-pro-preview | 5 opções   |
| Temperature          | 0.7                    | 0–1        |
| Top-p                | 0.95                   | 0–1        |
| Max tokens           | 65535                  | 100–65535  |
| Limite de documentos | 10                     | 1–50       |
| Ordem dos documentos | DESC                   | ASC / DESC |

**Tabela de avaliação — `renderEvalTable(results)`**

- Gerada dinamicamente após o processamento
- Acumula resultados: NUPs novos são adicionados, existentes têm a resposta atualizada
- Avaliações manuais (certo/errado, esperada, impacto) são preservadas entre processamentos
- Colunas: NUP, Número CNJ, Resposta Gemini, Certo ou Errado, Resposta Esperada, Impacto Gerado
- "Resposta Esperada" é um `<select>` com os 32 rótulos DCJUD1
- Checkbox "Acrescentar à observação existente" controla o modo append
- Botão "Atualizar Observações" — grava `TRIAGEM IA - <resposta>` no campo observação de cada tarefa no SuperSapiens via `POST /updateObservacao`
- Botão "Limpar Avaliação" — remove todos os resultados acumulados
- Botão "Exportar Excel" — gera um `.xlsx` com os dados da avaliação

**Exportação Excel — `exportExcel()`**

- Usa a biblioteca SheetJS (carregada via CDN)
- Inclui cabeçalho com usuário, data, setores e NUPs selecionados
- Nome do arquivo: `triagem_ia_<usuario>_<data>.xlsx`

**Carregar / salvar prompts — `setupPromptFilePair()`**

- Botão 📂 abre um `<input type="file">` oculto e carrega o `.md` no textarea
- Botão 💾 abre um `prompt()` para o usuário nomear o arquivo e faz download via Blob URL

### 4.7 Rótulos DCJUD1

Os 32 rótulos de seletividade estão definidos no array `ROTULOS_SELETIVIDADE` em `app.js`:

```text
 1. SENTENÇA PGTO PFE
 2. SENTENÇA PGTO CONTRÁRIA
 3. SENTENÇA PRESCRIÇÃO FAVORÁVEL
 4. SENTENÇA PRESCRIÇÃO CONTRÁRIA
 5. SENTENÇA TEMA 1184
 6. SENTENÇA DESISTÊNCIA DA AÇÃO
 7. SENTENÇA ABANDONO DA CAUSA
 8. SENTENÇA DE CANCELAMENTO CDA
 9. SENTENÇA DE PRÉ-EXECUÇÃO ACOLHIDA
10. SENTENÇA ÓBITO
11. SENTENÇA OUTRAS
12. MANIFESTAÇÃO DE PRESCRIÇÃO SEM SENTENÇA
13. APRESENTAR CONTRARRAZÕES
14. MANIFESTAR TEMA 1184 STF
15. MANIFESTAR PRESCRIÇÃO INTERCORRENTE
16. MANIFESTAR EXCEÇÃO DE PRÉ-EXECUTIVIDADE
17. MANIFESTAR PAGAMENTO
18. MANIFESTAR PARCELAMENTO
19. MANIFESTAR DOCUMENTOS DA CEF
20. MANIFESTAR PETIÇÃO DA PARTE EXECUTADA
21. PROCESSO SUSPENSO PELO ART. 40 COM MANIFESTAÇÃO FAVORÁVEL
22. PROCESSO SUSPENSO PELO ART. 40 SEM MANIFESTAÇÃO FAVORÁVEL
23. PROCESSO SUSPENSO POR TRANSAÇÃO OU PARCELAMENTO COM MANIFESTAÇÃO FAVORÁVEL
24. PROCESSO SUSPENSO POR TRANSAÇÃO OU PARCELAMENTO SEM MANIFESTAÇÃO FAVORÁVEL
25. PROCESSO SUSPENSO POR MOTIVOS DIVERSOS COM MANIFESTAÇÃO FAVORÁVEL
26. PROCESSO SUSPENSO POR MOTIVOS DIVERSOS SEM MANIFESTAÇÃO FAVORÁVEL
27. PEDIDO DE SUSPENSÃO FORMULADO SEM APRECIAÇÃO JUDICIAL
28. VERIFICAR PARCELAMENTO FORMALIZADO OU EM FORMALIZAÇÃO
29. VERIFICAR BLOQUEIO DE VALORES
30. ADOTAR PROVIDÊNCIAS ADMINISTRATIVAS
31. VERIFICAR GARANTIA ÚTIL
32. PETICIONAR SUSPENSÃO ART. 40
```

---

## 5. Fluxo completo de uso

```text
1. INICIAR
   └─ Duplo clique em Iniciar_TriagemIA.bat
       ├─ Verifica Python e .env
       ├─ Instala dependências (1ª vez)
       ├─ Inicia Flask em localhost:5001
       └─ Abre frontend/index.html no navegador

2. AUTENTICAR
   └─ Usuário digita login/senha SuperSapiens
       └─ POST /authenticate → token JWT salvo no localStorage
       └─ Renovação automática a cada 45 min via POST /refresh-token

3. BUSCAR TAREFAS (painel Tarefas)
   ├─ Configura filtros: setor, pasta, observação, etiquetas
   ├─ Clica "Buscar Tarefas" → POST /getTasks (paginação automática)
   ├─ Lista de NUPs exibida como checklist
   └─ Seleciona os NUPs desejados → "Ir para Gemini →"

4. CONFIGURAR E ENVIAR (painel Gemini)
   ├─ (Opcional) Filtra por tipo de documento e/ou descrição da juntada
   ├─ Escreve o prompt (ou carrega de .md)
   ├─ Ajusta parâmetros do modelo
   └─ Clica "Enviar para Gemini"
       └─ Para cada NUP (sequencial):
           ├─ POST /sendgemini
           │   ├─ extract_nup_content() → documentos filtrados
           │   ├─ _download_components() → PDFs/HTMLs
           │   ├─ _extract_text() → texto puro
           │   └─ send_to_gemini() → resposta do modelo
           └─ Exibe resultado

5. AVALIAR E EXPORTAR
   ├─ Tabela de avaliação gerada automaticamente (acumulativa)
   ├─ Usuário preenche: Certo/Errado, Resposta Esperada, Impacto
   ├─ (Opcional) "Atualizar Observações" → POST /updateObservacao (modo append)
   └─ "Exportar Excel" → arquivo .xlsx local
```

---

## 6. Dependências

### Python (backend)

| Pacote           | Uso                                    |
| ---------------- | -------------------------------------- |
| `flask`          | Framework web / servidor HTTP          |
| `flask-cors`     | Permite requisições do frontend (CORS) |
| `flask-limiter`  | Rate limiting por endpoint             |
| `requests`       | Chamadas HTTP ao SuperSapiens          |
| `pymupdf` (`fitz`) | Extração de texto de PDFs           |
| `beautifulsoup4` | Extração de texto de HTMLs             |
| `python-dotenv`  | Leitura do arquivo `.env`              |
| `google-genai`   | SDK oficial do Google Gemini           |
| `gunicorn`       | Servidor WSGI para produção            |

### JavaScript (frontend)

| Biblioteca    | Fonte            | Uso                          |
| ------------- | ---------------- | ---------------------------- |
| SheetJS (xlsx)| CDN sheetjs.com  | Geração de arquivos `.xlsx`  |

Sem outros frameworks — o frontend é vanilla JS/HTML/CSS puro.

---

## 7. Segurança

- O token JWT nunca é exposto na URL — trafega apenas no header `Authorization`
- Rate limiting protege contra força bruta (`/authenticate`) e abuso (`/sendgemini`)
- O campo `observacao` é truncado em 255 caracteres antes de ser gravado no SuperSapiens
- O NUP é sanitizado (apenas alfanuméricos) antes de ser usado em queries
- Strings inseridas no DOM passam por `escapeHtml()` para prevenir XSS
- O arquivo `.env` está no `.gitignore` e nunca deve ser compartilhado
- CORS configurado para aceitar apenas origens autorizadas (`ALLOWED_ORIGINS`)
- Firebase Hosting adiciona headers de segurança: `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`

---

## 8. Deploy

### Local (desenvolvimento)

```bash
# 1. Copiar e preencher .env
cp .env.example .env

# 2. Instalar dependências
pip install -r requirements.txt

# 3. Iniciar o servidor
python backend/FLASK_API_TRIAGEM_IA.py

# 4. Abrir frontend/index.html no navegador
```

Ou simplesmente: duplo clique em `Iniciar_TriagemIA.bat` (Windows).

### Produção (Cloud Run + Firebase)

**Backend (Cloud Run):**

```bash
# O Dockerfile espera o requirements.txt dentro de backend/ (contexto do build)
cp requirements.txt backend/requirements.txt
gcloud builds submit backend/ --tag gcr.io/<PROJECT_ID>/triagem-ia-backend
rm backend/requirements.txt

gcloud run deploy triagem-ia-backend \
  --image gcr.io/<PROJECT_ID>/triagem-ia-backend \
  --region southamerica-east1 \
  --set-secrets GOOGLE_CLOUD_API_KEY=GOOGLE_CLOUD_API_KEY:latest \
  --allow-unauthenticated
```

O `backend/Dockerfile` usa Gunicorn com workers e threads configuráveis via variáveis de ambiente (`GUNICORN_WORKERS`, `GUNICORN_THREADS`).

**Frontend (Firebase Hosting):**

```bash
# Atualizar env-config.js com a URL do Cloud Run
# Depois:
firebase deploy --only hosting
```

O `firebase.json` configura rewrite SPA e headers de segurança.

O procedimento completo (secrets, permissões, CORS, rollback) está em [DEPLOY_CLOUD.md](DEPLOY_CLOUD.md).

---

## 9. Estrutura de arquivos

```text
EDCJUD-SELETIVIDADE/
├── backend/
│   ├── FLASK_API_TRIAGEM_IA.py       # API Flask completa
│   ├── Dockerfile                    # Imagem Docker para Cloud Run
│   └── .dockerignore                 # Exclui .env e artefatos locais
├── frontend/
│   ├── index.html                    # Estrutura HTML da interface
│   ├── app.js                        # Lógica JavaScript do cliente
│   ├── style.css                     # Estilos (tema escuro)
│   └── env-config.js                 # URL da API (sobrescrita no deploy)
├── docs/
│   ├── DOCUMENTACAO_TECNICA.md       # Este arquivo
│   └── DEPLOY_CLOUD.md               # Guia de deploy em produção
├── Prompts/
│   ├── PROMPT_REORGANIZADO_SELETIVIDADE_DCJUD1_v2.md
│   ├── PROMPT_REORGANIZADO_SELETIVIDADE_DCJUD1_v1.txt
│   └── DCJUD1 SELETIVIDADE - Rótulos e Descrições.xlsx/.csv
├── Avaliacoes_Anonimizadas/          # Planilhas de avaliação exportadas (dados anonimizados)
├── .env                              # Chave do Gemini (criar a partir de .env.example)
├── .env.example                      # Modelo do .env
├── .gitignore                        # Exclui .env e arquivos temporários
├── .firebaserc                       # Projeto Firebase
├── firebase.json                     # Configuração do Firebase Hosting
├── requirements.txt                  # Dependências Python
├── Iniciar_TriagemIA.bat             # Script de inicialização (Windows)
├── INSTALACAO.md                     # Guia de instalação para usuários
└── README.md                         # Visão geral e índice da documentação
```
