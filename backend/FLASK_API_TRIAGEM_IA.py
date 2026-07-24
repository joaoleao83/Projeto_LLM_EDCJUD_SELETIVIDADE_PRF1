"""
FLASK_API_TRIAGEM_IA.py
=======================
API Flask para o projeto EDCJUD1 Seletividade.

Responsabilidades:
  - Autenticação via LDAP do SuperSapiens
  - Validação de tokens com cache em memória
  - Busca de tarefas, filtros, etiquetas e tipos de documento
  - Extração e filtragem de documentos por NUP
  - Envio de conteúdo ao Google Gemini e retorno da resposta
  - Atualização de observações de tarefas

Dependências: flask, flask-cors, requests, google-genai, pymupdf, beautifulsoup4, python-dotenv
"""

import base64
import json
import os
import time
import traceback
from datetime import datetime
from functools import lru_cache, wraps

import fitz
import requests
from bs4 import BeautifulSoup
from dotenv import load_dotenv
from flask import Flask, jsonify, request
from flask_cors import CORS
from flask_limiter import Limiter
from flask_limiter.util import get_remote_address
from google import genai
from google.genai import types

# ---------------------------------------------------------------------------
# Configuração inicial
# ---------------------------------------------------------------------------

load_dotenv()

app = Flask(__name__)
ALLOWED_ORIGINS = os.environ.get(
    "ALLOWED_ORIGINS",
    "http://127.0.0.1:5500,http://localhost:5500,http://127.0.0.1:5501,http://localhost:5501,https://keen-ally-451318-k8.web.app,https://keen-ally-451318-k8.firebaseapp.com"
).split(",")
CORS(app, origins=ALLOWED_ORIGINS, supports_credentials=True)

# Rate limiting — protege contra força bruta e abuso
limiter = Limiter(
    get_remote_address,
    app=app,
    default_limits=[],           # sem limite global, só nos endpoints marcados
    storage_uri="memory://",     # em memória (suficiente para instância única)
)

SAPIENS_BASE_URL          = "https://supersapiensbackend.agu.gov.br"
SAPIENS_TOKEN_VALIDATE    = f"{SAPIENS_BASE_URL}/auth/payload_token"
SAPIENS_AUTH_URL          = f"{SAPIENS_BASE_URL}/auth/ldap_get_token"
DEFAULT_GEMINI_MODEL      = "gemini-3.1-pro-preview"
MAX_CONTENT_LENGTH        = 1_000_000   # ~1 MB de texto por requisição ao Gemini

GEMINI_API_KEY = os.environ.get("GOOGLE_CLOUD_API_KEY")
if not GEMINI_API_KEY:
    print("AVISO: GOOGLE_CLOUD_API_KEY não encontrada — Gemini desabilitado.")

# ---------------------------------------------------------------------------
# Cache em memória
# ---------------------------------------------------------------------------

# Cache de tokens validados: { token: { payload, timestamp } }
_token_cache: dict = {}
TOKEN_CACHE_MAX  = 100
TOKEN_TTL        = 3_600   # 1 hora

# Cache de conteúdo extraído por NUP: { cache_key: { contents, timestamp } }
_nup_cache: dict = {}
NUP_CACHE_MAX = 50
NUP_CACHE_TTL = 900        # 15 minutos

# ---------------------------------------------------------------------------
# Cliente Gemini (singleton)
# ---------------------------------------------------------------------------

def _init_gemini_client():
    if not GEMINI_API_KEY:
        return None
    try:
        return genai.Client(api_key=GEMINI_API_KEY)
    except Exception as exc:
        print(f"Erro ao inicializar cliente Gemini: {exc}")
        return None

gemini_client = _init_gemini_client()

# ---------------------------------------------------------------------------
# Utilitários de cache
# ---------------------------------------------------------------------------

def _evict_cache(cache: dict, max_size: int, ttl: float) -> None:
    """Remove entradas expiradas e, se necessário, as mais antigas até max_size."""
    now = time.time()
    expired = [k for k, v in cache.items() if now - v["timestamp"] > ttl]
    for k in expired:
        cache.pop(k, None)
    while len(cache) > max_size:
        oldest = min(cache, key=lambda k: cache[k]["timestamp"])
        cache.pop(oldest, None)


def _cache_get(cache: dict, key: str, ttl: float):
    """Retorna o valor em cache se existir e não tiver expirado, senão None."""
    entry = cache.get(key)
    if entry and time.time() - entry["timestamp"] < ttl:
        return entry["value"]
    cache.pop(key, None)
    return None


def _cache_set(cache: dict, key: str, value, max_size: int, ttl: float) -> None:
    """Armazena um valor no cache, evitando overflow."""
    _evict_cache(cache, max_size - 1, ttl)
    cache[key] = {"value": value, "timestamp": time.time()}


# ---------------------------------------------------------------------------
# Validação de token e decorator
# ---------------------------------------------------------------------------

def _validate_token(token: str) -> dict | None:
    """
    Valida o token junto ao SuperSapiens, usando cache em memória.

    Returns:
        dict com o payload do token se válido, None caso contrário.
    """
    _evict_cache(_token_cache, TOKEN_CACHE_MAX, TOKEN_TTL)

    cached = _cache_get(_token_cache, token, TOKEN_TTL)
    if cached is not None:
        return cached

    try:
        resp = requests.get(
            SAPIENS_TOKEN_VALIDATE,
            headers={"Authorization": f"Bearer {token}"},
            timeout=5,
        )
        if resp.status_code == 200:
            payload = resp.json()
            _cache_set(_token_cache, token, payload, TOKEN_CACHE_MAX, TOKEN_TTL)
            return payload
    except requests.RequestException as exc:
        print(f"Erro ao validar token: {exc}")
    return None


def token_required(f):
    """Decorator: valida o Bearer token e injeta request.token / request.user_info."""
    @wraps(f)
    def decorated(*args, **kwargs):
        auth = request.headers.get("Authorization", "")
        if not auth.startswith("Bearer "):
            return jsonify({"error": "Token ausente ou inválido"}), 401
        token = auth.split(" ", 1)[1]
        payload = _validate_token(token)
        if not payload:
            return jsonify({"error": "Token inválido ou expirado"}), 401
        request.token     = token
        request.user_info = payload
        return f(*args, **kwargs)
    return decorated


# ---------------------------------------------------------------------------
# Funções de acesso à API SuperSapiens
# ---------------------------------------------------------------------------

def _sapiens_get(token: str, path: str, params: dict | None = None, timeout: int = 10):
    """GET genérico ao SuperSapiens. Retorna o JSON ou None em caso de erro."""
    try:
        resp = requests.get(
            f"{SAPIENS_BASE_URL}{path}",
            headers={"Authorization": f"Bearer {token}"},
            params=params,
            timeout=timeout,
        )
        resp.raise_for_status()
        return resp.json()
    except requests.RequestException as exc:
        print(f"[SuperSapiens GET] {path} — {exc}")
        return None


def get_profile(token: str) -> dict | None:
    """Retorna o perfil do usuário autenticado."""
    return _sapiens_get(token, "/profile")


def get_tasks(
    token: str,
    profile_id=None,
    limit: int = 100,
    offset: int = 0,
    NUP: str | None = None,
    setor_responsavel_id=None,
    setor_responsavel_nome: str | None = None,
    observacao: str | None = None,
    folder_id=None,
    folder_nome: str | None = None,
    etiqueta_ids: list | None = None,
) -> dict | None:
    """
    Busca tarefas abertas no SuperSapiens com filtros opcionais.

    A pasta ENTRADA corresponde a folder.id isNull.
    Se folder_id e folder_nome forem None, filtra por ENTRADA por padrão.
    """
    where: dict = {"andX": [{"dataHoraConclusaoPrazo": "isNull"}]}

    if profile_id:
        where["andX"].append({"usuarioResponsavel.id": f"eq:{profile_id}"})
    if NUP:
        where["andX"].append({"processo.NUP": f"eq:{NUP}"})
    if setor_responsavel_id:
        where["andX"].append({"setorResponsavel.id": f"eq:{setor_responsavel_id}"})
    elif setor_responsavel_nome:
        where["andX"].append({"setorResponsavel.nome": f"like:%{setor_responsavel_nome}%"})
    if observacao:
        where["andX"].append({"observacao": f"like:%{observacao}%"})

    # Lógica de pasta: ENTRADA = isNull; por ID; por nome; default = ENTRADA
    if folder_nome == "ENTRADA":
        where["andX"].append({"folder.id": "isNull"})
    elif folder_id is not None:
        where["andX"].append({"folder.id": f"eq:{folder_id}"})
    elif folder_nome:
        where["andX"].append({"folder.nome": f"eq:{folder_nome}"})
    else:
        where["andX"].append({"folder.id": "isNull"})

    if etiqueta_ids:
        ids_str = ",".join(str(i) for i in etiqueta_ids)
        where["andX"].append({"vinculacoesEtiquetas.etiqueta.id": f"in:{ids_str}"})

    populate = [
        "processo", "processoJudicial",
        "especieTarefa", "especieTarefa.generoTarefa",
        "setorResponsavel", "usuarioResponsavel", "folder",
        "criadoPor", "criadoEm", "atualizadoPor", "atualizadoEm",
        "apagadoPor", "apagadoEm",
        "comunicacaoJudicial", "comunicacaoJudicial.avisoComunicacaoJudicial",
        "comunicacaoJudicial.fonteDados", "comunicacaoJudicial.processoJudicial",
        "comunicacaoJudicial.modalidadeComunicacaoJudicial",
        "comunicacaoJudicial.movimentoNacional",
        "comunicacaoJudicial.modalidadeRepercussao",
        "comunicacaoJudicial.processoJudicial.fonteDados",
        "vinculacaoWorkflow", "vinculacaoWorkflow.tarefaInicial",
        "vinculacaoWorkflow.tarefaAtual", "vinculacaoWorkflow.workflow",
    ]

    url = (
        f"/v1/administrativo/tarefa"
        f"?limit={limit}&offset={offset}"
        f"&where={json.dumps(where)}"
        f"&populate={json.dumps(populate)}"
    )
    return _sapiens_get(token, url)


def get_documents(
    token: str,
    nup: str,
    limit: int = 10,
    offset: int = 0,
    order_field: str = "numeracaoSequencial",
    order_direction: str = "DESC",
) -> dict | None:
    """
    Retorna as juntadas de um NUP com seus documentos e componentes digitais.

    O NUP é sanitizado (apenas alfanuméricos) antes da consulta.
    """
    nup_clean = "".join(c for c in nup if c.isalnum())
    populate = [
        "documento", "documento.componentesDigitais",
        "documento.tipoDocumento", "documento.origemDados",
        "documento.criadoPor", "documento.setorOrigem",
        "documento.setorOrigem.unidade",
        "documento.vinculacoesDocumentos",
        "documento.vinculacoesDocumentos.documentoVinculado",
        "documento.vinculacoesDocumentos.documentoVinculado.juntadaAtual",
        "documento.vinculacoesDocumentos.documentoVinculado.tipoDocumento",
        "documento.vinculacoesDocumentos.documentoVinculado.componentesDigitais",
        "documento.vinculacoesEtiquetas", "documento.vinculacoesEtiquetas.etiqueta",
        "documento.juntadaAtual", "origemDados",
        "documento.documentoIAMetadata",
        "documento.processoOrigem",
        "documento.processoOrigem.documentoAvulsoOrigem",
    ]
    where  = json.dumps({"volume.processo.NUP": f"eq:{nup_clean}"})
    order  = json.dumps({order_field: order_direction})
    url = (
        f"/v1/administrativo/juntada"
        f"?where={where}&populate={json.dumps(populate)}"
        f"&limit={limit}&offset={offset}&order={order}"
    )
    return _sapiens_get(token, url)


def _download_components(token: str, juntadas: dict) -> list:
    """
    Baixa os componentes digitais de cada juntada e retorna a lista de payloads.
    Ignora componentes que falharem no download.
    """
    components = []
    for entity in juntadas.get("entities", []):
        for comp in entity.get("documento", {}).get("componentesDigitais", []):
            url = f"{SAPIENS_BASE_URL}{comp['@id']}/download"
            try:
                resp = requests.get(
                    url,
                    headers={"Authorization": f"Bearer {token}"},
                    timeout=30,
                )
                resp.raise_for_status()
                components.append(resp.json())
            except requests.RequestException as exc:
                print(f"Erro ao baixar componente {comp.get('@id')}: {exc}")
    return components


def _extract_text(components: list) -> list[str]:
    """
    Extrai texto de componentes digitais em formato PDF ou HTML.
    Retorna lista de strings com o conteúdo de cada componente.
    """
    texts = []
    for comp in components:
        try:
            raw = base64.b64decode(comp["conteudo"].split(",", 1)[1])
            ext = comp.get("extensao", "").lower()
            if ext == "pdf":
                doc  = fitz.open("pdf", raw)
                text = "\n".join(page.get_text() for page in doc)
                texts.append(text.strip())
            elif ext == "html":
                soup = BeautifulSoup(raw.decode("utf-8", errors="ignore"), "html.parser")
                texts.append(soup.get_text(separator="\n", strip=True))
        except Exception as exc:
            print(f"Erro ao extrair texto de componente: {exc}")
    return texts


# ---------------------------------------------------------------------------
# Extração de conteúdo de NUP com cache e filtragem
# ---------------------------------------------------------------------------

def extract_nup_content(
    nup: str,
    token: str,
    limit: int = 10,
    order_direction: str = "DESC",
    tipo_documento_nomes: list | None = None,
    descricoes: list | None = None,
    descricoes_outros: list | None = None,
) -> list[str] | None:
    """
    Extrai o texto dos documentos de um NUP, com cache e filtragem opcional.

    Etapas:
      1. Busca TODAS as juntadas do NUP em lotes de 100, respeitando order_direction.
      2. Filtra apenas juntadas que possuem componentesDigitais.
      3. Aplica filtros (AND) quando informados.
      4. Limita a quantidade final de juntadas pelo parâmetro ``limit``.

    Filtragem:
      - tipo_documento_nomes: comparação EXATA em tipoDocumento.nome.
      - descricoes_outros: complementar ao filtro de tipo. Inclui também
        documentos cujo tipoDocumento.nome é "OUTROS" e cuja
        tipoDocumento.descricao contém algum dos termos (OR).
        OR com tipo_documento_nomes (caminhos alternativos para incluir doc).
      - descricoes: busca parcial (substring) em juntada.descricao
        (OR entre termos). Aplicado em AND com o critério acima.

    Args:
        nup: Número do processo.
        token: Token de autenticação.
        limit: Máximo de juntadas a retornar (aplicado ao final).
        order_direction: "ASC" ou "DESC".
        tipo_documento_nomes: Nomes de tipos de documento (comparação exata).
        descricoes: Termos para filtrar na descrição da juntada.
        descricoes_outros: Termos para filtrar a descrição do tipoDocumento
                            quando o tipo for "OUTROS".

    Returns:
        Lista de strings com o conteúdo extraído, ou None se não houver resultado.
    """
    # Chave de cache inclui todos os parâmetros que afetam o resultado
    cache_key = (
        f"{nup}|{limit}|{order_direction}|"
        f"{sorted(tipo_documento_nomes or [])}|"
        f"{sorted(descricoes or [])}|"
        f"{sorted(descricoes_outros or [])}"
    )
    cached = _cache_get(_nup_cache, cache_key, NUP_CACHE_TTL)
    if cached is not None:
        print(f"[cache] NUP {nup} ({order_direction})")
        return cached

    print(f"[fetch] NUP {nup} (ordem={order_direction}, limit={limit})")

    # ── 1. Buscar TODAS as juntadas em lotes de 100 ───────────────────────
    BATCH_SIZE = 100
    all_entities = []
    offset = 0

    first_batch = get_documents(
        token, nup, limit=BATCH_SIZE, offset=0, order_direction=order_direction,
    )
    if not first_batch or not first_batch.get("entities"):
        print(f"  Nenhum documento encontrado para {nup}")
        return None

    all_entities.extend(first_batch["entities"])
    total = first_batch.get("total", len(first_batch["entities"]))
    offset += BATCH_SIZE

    while offset < total:
        batch = get_documents(
            token, nup, limit=BATCH_SIZE, offset=offset, order_direction=order_direction,
        )
        if not batch or not batch.get("entities"):
            break
        all_entities.extend(batch["entities"])
        offset += BATCH_SIZE

    print(f"  Total de juntadas obtidas: {len(all_entities)} (total reportado: {total})")

    # ── 2. Filtrar apenas juntadas com componentesDigitais ────────────────
    entities = [
        e for e in all_entities
        if (e.get("documento") or {}).get("componentesDigitais")
    ]
    print(f"  Com componentesDigitais: {len(entities)}/{len(all_entities)}")

    if not entities:
        print(f"  Nenhuma juntada com componentes digitais para {nup}")
        return None

    # ── 3. Aplica filtros ─────────────────────────────────────────────────
    # Lógica:
    #   - Filtro de tipo_documento_nomes: comparação EXATA por nome
    #   - Filtro de descricoes_outros: ALTERNATIVA inclusiva — documentos com
    #     tipo "OUTROS" também passam se a descrição do tipoDocumento contém
    #     algum dos termos. Combinado com tipo_documento_nomes via OR.
    #   - Filtro de descricoes (juntada): AND aplicado depois do critério acima
    has_tipo_filter   = bool(tipo_documento_nomes and any(n.strip() for n in tipo_documento_nomes))
    has_desc_filter   = bool(descricoes and any(t.strip() for t in descricoes))
    has_outros_filter = bool(descricoes_outros and any(t.strip() for t in descricoes_outros))

    if has_tipo_filter or has_desc_filter or has_outros_filter:
        nomes_tipo     = [n.lower() for n in (tipo_documento_nomes or []) if n.strip()]
        termos_desc    = [t.lower() for t in (descricoes or []) if t.strip()]
        termos_outros  = [t.lower() for t in (descricoes_outros or []) if t.strip()]
        filtered = []

        for entity in entities:
            doc = entity.get("documento") or {}
            tipo = doc.get("tipoDocumento") or {}
            tipo_nome = (tipo.get("nome") or "").lower()
            tipo_desc = (tipo.get("descricao") or "").lower()

            # Critério tipo: passa se nenhum filtro de tipo/outros foi informado,
            # OU se nome do tipo está na lista, OU se é OUTROS e descrição
            # do tipoDocumento contém algum dos termos de descricoes_outros.
            if not has_tipo_filter and not has_outros_filter:
                # Sem filtros de tipo nem de outros — tudo passa
                match_tipo = True
            else:
                match_principal = (
                    has_tipo_filter and tipo_nome in nomes_tipo
                )
                match_outros = (
                    has_outros_filter
                    and tipo_nome == "outros"
                    and any(t in tipo_desc for t in termos_outros)
                )
                # OR entre os dois caminhos
                match_tipo = match_principal or match_outros

            # Critério descrição da juntada (OR entre termos, AND com o tipo)
            if has_desc_filter:
                juntada_desc = (entity.get("descricao") or "").lower()
                match_desc = any(t in juntada_desc for t in termos_desc)
            else:
                match_desc = True

            # AND entre o critério de tipo e o de descrição da juntada
            if match_tipo and match_desc:
                filtered.append(entity)
                print(
                    f"  ✓ doc={doc.get('id')} tipo='{tipo.get('nome', '')}' "
                    f"desc_tipo='{tipo.get('descricao', '')[:40]}'"
                )
            else:
                juntada_desc = (entity.get("descricao") or "")[:60]
                print(
                    f"  ✗ doc={doc.get('id')} tipo='{tipo.get('nome', '')}' "
                    f"juntada_desc='{juntada_desc}'"
                )

        print(f"  Filtro: {len(filtered)}/{len(entities)} juntadas")
        entities = filtered

    if not entities:
        print(f"  Nenhuma juntada após filtro para {nup}")
        return None

    # ── 4. Limitar pela quantidade escolhida pelo usuário ─────────────────
    if len(entities) > limit:
        print(f"  Limitando de {len(entities)} para {limit} juntada(s)")
        entities = entities[:limit]

    documents_for_download = {"entities": entities}
    components = _download_components(token, documents_for_download)
    if not components:
        print(f"  Nenhum componente digital para {nup}")
        return None

    contents = _extract_text(components)
    if not contents:
        print(f"  Nenhum texto extraído para {nup}")
        return None

    print(f"  {len(contents)} documento(s) extraído(s) para {nup}")
    _cache_set(_nup_cache, cache_key, contents, NUP_CACHE_MAX, NUP_CACHE_TTL)
    return contents

# ---------------------------------------------------------------------------
# Integração com o Google Gemini
# ---------------------------------------------------------------------------

@lru_cache(maxsize=1)
def _default_system_instruction() -> str:
    """Instrução de sistema padrão (cacheada). Usada quando o cliente não fornece uma."""
    return (
        "Você é um assistente jurídico especializado na análise de processos "
        "administrativos e judiciais. Sua função é extrair informações relevantes, "
        "identificar padrões e responder com precisão e objetividade com base "
        "exclusivamente nos documentos fornecidos. Nunca invente, suponha ou "
        "extrapole informações além do que está explicitamente nos documentos. "
        "Quando a informação solicitada não estiver disponível, declare isso de "
        "forma direta. Use linguagem formal e técnica compatível com o contexto "
        "jurídico-administrativo."
    )


def _truncate_contents(contents: list[str], max_chars: int = MAX_CONTENT_LENGTH) -> list[str]:
    """
    Trunca a lista de conteúdos para não ultrapassar max_chars no total.

    Quando o último documento precisa ser cortado, preserva o início e o final
    do texto (corta o meio), pois informações relevantes costumam estar nas
    extremidades dos documentos jurídicos.
    """
    result, total = [], 0
    for text in contents:
        remaining = max_chars - total
        if remaining <= 0:
            break
        if len(text) <= remaining:
            result.append(text)
            total += len(text)
        elif remaining > 500:
            # Divide o espaço disponível: metade para o início, metade para o final
            half = remaining // 2
            head = text[:half]
            tail = text[-half:]
            marker = "\n\n[... conteúdo central omitido por limite de tamanho ...]\n\n"
            result.append(head + marker + tail)
            break
    return result


def send_to_gemini(
    user_prompt: str,
    contents: list[str],
    system_instruction: str | None = None,
    model: str | None = None,
    max_output_tokens: int = 65535,
    temperature: float = 0.7,
    top_p: float = 0.95,
    order_direction: str = "DESC",
) -> str:
    """
    Envia os documentos e o prompt ao Gemini e retorna a resposta em texto.

    O prompt final é montado com contexto, documentos, regras e a solicitação
    do usuário. Strings de erro começam com "Error:".

    Args:
        user_prompt: Instrução do usuário.
        contents: Lista de textos extraídos dos documentos.
        system_instruction: Instrução de sistema; usa padrão se None.
        model: Modelo Gemini; usa DEFAULT_GEMINI_MODEL se None.
        max_output_tokens: Limite de tokens na resposta (1–65535).
        temperature: Temperatura de amostragem (0–1).
        top_p: Top-p de amostragem (0–1).
        order_direction: "DESC" ou "ASC" — usado na descrição de contexto.

    Returns:
        Texto da resposta ou string de erro prefixada com "Error:".
    """
    global gemini_client

    if not contents:
        return "Error: Nenhum conteúdo de documento fornecido."

    # Recriar cliente se necessário
    if not gemini_client:
        gemini_client = _init_gemini_client()
        if not gemini_client:
            return "Error: Cliente Gemini não disponível. Verifique a GOOGLE_CLOUD_API_KEY."

    model = model or DEFAULT_GEMINI_MODEL
    system_instruction = system_instruction or _default_system_instruction()

    # Clamp de parâmetros numéricos
    max_output_tokens = max(1, min(int(max_output_tokens), 65535))
    temperature       = max(0.0, min(float(temperature), 1.0))
    top_p             = max(0.0, min(float(top_p), 1.0))

    # Truncar conteúdo se necessário
    contents = _truncate_contents(contents)

    n     = len(contents)
    ordem = "decrescente (1 = mais recente)" if order_direction == "DESC" else "crescente (1 = mais antigo)"

    parts = [
        "## CONTEXTO",
        f"Você receberá {n} documento(s) de um processo, em ordem {ordem}.",
        "Leia todos antes de responder.",
        "",
        "## DOCUMENTOS DO PROCESSO",
    ]
    for i, text in enumerate(contents, 1):
        parts.append(f"\n### Documento {i} de {n}")
        parts.append(text.strip())
    parts += [
        "",
        "## REGRAS DE RESPOSTA",
        "- Baseie-se EXCLUSIVAMENTE no conteúdo dos documentos acima.",
        "- Se a informação não constar nos documentos, informe explicitamente.",
        "- Não invente, suponha ou extrapole dados ausentes.",
        "- Seja direto, objetivo e use linguagem formal.",
        "- Estruture a resposta com listas ou tópicos quando facilitar a leitura.",
        "",
        "## SOLICITAÇÃO",
        user_prompt,
    ]

    try:
        config = types.GenerateContentConfig(
            temperature=temperature,
            max_output_tokens=max_output_tokens,
            system_instruction=system_instruction,
            top_p=top_p,
        )
        response = gemini_client.models.generate_content(
            model=model,
            contents=[{"role": "user", "parts": [{"text": "\n".join(parts)}]}],
            config=config,
        )
        return response.text
    except Exception as exc:
        print(f"Erro na API Gemini: {exc}")
        if "authentication" in str(exc).lower():
            gemini_client = None   # força reinicialização na próxima chamada
        return f"Error: {exc}"

# ---------------------------------------------------------------------------
# Endpoints Flask
# ---------------------------------------------------------------------------

@app.route("/authenticate", methods=["POST"])
@limiter.limit("10 per minute")  # proteção contra força bruta
def authenticate_endpoint():
    """
    POST /authenticate
    Etapa 1 do 2FA: autentica via LDAP e retorna o challenge para TOTP.

    Body JSON: { "username": str, "password": str }
    Response JSON (sucesso): { "totpRequired": true, "challenge": str, ... }
    """
    data = request.get_json(silent=True)
    if not data:
        return jsonify({"error": "JSON inválido ou ausente"}), 400

    username = data.get("username", "").strip()
    password = data.get("password", "").strip()
    if not username or not password:
        return jsonify({"error": "Campos 'username' e 'password' são obrigatórios"}), 400

    try:
        resp = requests.post(
            SAPIENS_AUTH_URL,
            json={"username": username, "password": password},
            timeout=10,
        )
        if resp.status_code == 200:
            resp_data = resp.json()
            # Novo fluxo 2FA: retorna challenge para TOTP
            if resp_data.get("totpRequired"):
                return jsonify(resp_data)
            # Fallback: caso o backend ainda retorne token direto (compatibilidade)
            token = resp_data.get("token")
            if token:
                return jsonify({"token": token})
            return jsonify({"error": "Resposta inesperada do servidor"}), 500
        if resp.status_code in (401, 403):
            return jsonify({"error": "Usuário ou senha inválidos"}), 401
        return jsonify({"error": f"Erro ao autenticar: {resp.status_code}"}), resp.status_code
    except requests.RequestException as exc:
        return jsonify({"error": f"Erro de conexão: {exc}"}), 503


@app.route("/authenticate/totp", methods=["POST"])
@limiter.limit("10 per minute")  # proteção contra força bruta
def authenticate_totp_endpoint():
    """
    POST /authenticate/totp
    Etapa 2 do 2FA: verifica o código TOTP e retorna o token JWT.

    Body JSON: { "challenge": str, "code": str }
    Response JSON (sucesso): { "token": str, "exp": int, ... }
    """
    data = request.get_json(silent=True)
    if not data:
        return jsonify({"error": "JSON inválido ou ausente"}), 400

    challenge = data.get("challenge", "").strip()
    code = data.get("code", "").strip()
    if not challenge or not code:
        return jsonify({"error": "Campos 'challenge' e 'code' são obrigatórios"}), 400

    try:
        resp = requests.post(
            f"{SAPIENS_BASE_URL}/auth/totp/verify",
            json={"challenge": challenge, "code": code},
            timeout=10,
        )
        if resp.status_code == 200:
            resp_data = resp.json()
            token = resp_data.get("token")
            if token:
                return jsonify(resp_data)
            return jsonify({"error": "Token não encontrado na resposta"}), 500
        if resp.status_code in (401, 403):
            return jsonify({"error": "Código inválido ou expirado"}), 401
        return jsonify({"error": f"Erro ao verificar TOTP: {resp.status_code}"}), resp.status_code
    except requests.RequestException as exc:
        return jsonify({"error": f"Erro de conexão: {exc}"}), 503


@app.route("/refresh-token", methods=["POST"])
@token_required
def refresh_token_endpoint():
    """
    POST /refresh-token
    Renova o token JWT usando o endpoint /auth/refresh_token do SuperSapiens.
    Requer token válido no header Authorization.
    """
    token = request.token
    try:
        resp = requests.get(
            f"{SAPIENS_BASE_URL}/auth/refresh_token",
            headers={"Authorization": f"Bearer {token}"},
            timeout=10,
        )
        if resp.status_code == 200:
            new_token = resp.json().get("token")
            if new_token:
                # Atualizar o cache com o novo token
                _token_cache.pop(token, None)  # remover token antigo
                _token_cache[new_token] = {
                    "payload": request.user_info,
                    "timestamp": time.time(),
                }
                return jsonify({"token": new_token})
            return jsonify({"error": "Token não encontrado na resposta"}), 500
        print(f"[refresh-token] SuperSapiens retornou {resp.status_code}: {resp.text[:200]}")
        return jsonify({"error": f"Erro ao renovar token: {resp.status_code}"}), resp.status_code
    except requests.RequestException as exc:
        return jsonify({"error": f"Erro de conexão: {exc}"}), 503


@app.route("/health", methods=["GET"])
def health_endpoint():
    """
    GET /health
    Retorna o status da API e informações de configuração.
    """
    return jsonify({
        "status":           "ok",
        "gemini_configured": bool(GEMINI_API_KEY),
        "default_model":    DEFAULT_GEMINI_MODEL,
        "token_cache_size": len(_token_cache),
        "nup_cache_size":   len(_nup_cache),
    })


@app.route("/me", methods=["GET"])
@token_required
def me_endpoint():
    """
    GET /me
    Retorna as informações do usuário autenticado (payload do token).
    """
    return jsonify({"user_info": request.user_info, "message": "Token válido"})


@app.route("/getFilters", methods=["GET"])
@token_required
def get_filters_endpoint():
    """
    GET /getFilters
    Retorna os setores do usuário (extraídos das lotações do perfil) e suas pastas.

    Setores: profile['colaborador']['lotacoes'][*]['setor']['nome']

    Response JSON: { "setores": [str], "pastas": [str] }
    """
    token = request.token
    try:
        profile = get_profile(token)
        if not profile:
            return jsonify({"error": "Perfil não encontrado"}), 400
        profile_id = profile.get("id")
        if not profile_id:
            return jsonify({"error": "ID do usuário não encontrado"}), 400

        headers = {"Authorization": f"Bearer {token}"}

        # Pastas do usuário via endpoint dedicado
        folder_where = json.dumps({
            "usuario.id": f"eq:{profile_id}",
            "modalidadeFolder.valor": "eq:TAREFA",
        })
        folder_resp = requests.get(
            f"{SAPIENS_BASE_URL}/v1/administrativo/folder"
            f"?where={folder_where}&limit=50&offset=0"
            f"&order={json.dumps({'nome': 'ASC'})}"
            f"&populate={json.dumps(['populateAll'])}&context={{}}",
            headers=headers, timeout=10,
        )
        folder_resp.raise_for_status()
        pastas = ["ENTRADA"] + [
            f["nome"] for f in folder_resp.json().get("entities", []) if f.get("nome")
        ]

        # Setores: extraídos das lotações do perfil do usuário
        colaborador = profile.get("colaborador") or {}
        lotacoes    = colaborador.get("lotacoes") or []
        setores = set()
        for lotacao in lotacoes:
            setor = lotacao.get("setor") or {}
            nome  = setor.get("nome")
            if nome:
                setores.add(nome)

        return jsonify({"setores": sorted(setores), "pastas": pastas})

    except Exception:
        print(traceback.format_exc())
        return jsonify({"error": "Erro interno"}), 500


@app.route("/getEtiquetas", methods=["GET"])
@token_required
def get_etiquetas_endpoint():
    """
    GET /getEtiquetas
    Retorna etiquetas de tarefa agrupadas por: usuário, setor, unidade e órgão central.

    Os IDs de setor, unidade e órgão central são extraídos de
    usuario → colaborador → lotacoes, navegando:
      lotacao.setor.id, lotacao.setor.unidade.id,
      lotacao.setor.unidade.modalidadeOrgaoCentral.id

    Response JSON: { "usuario": [...], "setor": [...], "unidade": [...], "orgao": [...] }
    """
    token = request.token
    try:
        profile = get_profile(token)
        if not profile:
            return jsonify({"error": "Perfil não encontrado"}), 400
        profile_id = profile.get("id")
        if not profile_id:
            return jsonify({"error": "ID do usuário não encontrado"}), 400

        headers = {"Authorization": f"Bearer {token}"}

        # ----- Busca o colaborador do usuário com lotações populadas -----
        colab_where = json.dumps({"usuario.id": f"eq:{profile_id}"})
        colab_populate = json.dumps([
            "lotacoes",
            "lotacoes.setor",
            "lotacoes.setor.unidade",
            "lotacoes.setor.unidade.modalidadeOrgaoCentral",
        ])
        colab_resp = requests.get(
            f"{SAPIENS_BASE_URL}/v1/administrativo/colaborador"
            f"?where={colab_where}&populate={colab_populate}"
            f"&limit=1&offset=0",
            headers=headers, timeout=10,
        )
        colab_resp.raise_for_status()
        colaboradores = colab_resp.json().get("entities", [])

        setor_ids, unidade_ids, orgao_ids = set(), set(), set()

        if colaboradores:
            lotacoes = colaboradores[0].get("lotacoes") or []
            for lot in lotacoes:
                setor   = lot.get("setor") or {}
                unidade = setor.get("unidade") or {}
                orgao   = unidade.get("modalidadeOrgaoCentral") or {}
                if setor.get("id"):   setor_ids.add(str(setor["id"]))
                if unidade.get("id"): unidade_ids.add(str(unidade["id"]))
                if orgao.get("id"):   orgao_ids.add(str(orgao["id"]))

        # ----- Busca etiquetas por escopo (paginado) -----
        def _fetch_etiquetas(where_dict: dict) -> list:
            result, offset, limit = [], 0, 100
            where_str = json.dumps(where_dict)
            order_str = json.dumps({"nome": "ASC"})
            while True:
                url = (
                    f"{SAPIENS_BASE_URL}/v1/administrativo/etiqueta"
                    f"?where={where_str}&limit={limit}&offset={offset}"
                    f"&order={order_str}"
                    f"&populate={json.dumps([])}&context={{}}"
                )
                r = requests.get(url, headers=headers, timeout=10)
                r.raise_for_status()
                data     = r.json()
                entities = data.get("entities", [])
                result += [
                    {"id": e["id"], "nome": e["nome"]}
                    for e in entities
                    if e.get("id") and e.get("nome")
                ]
                if not entities or offset + limit >= data.get("total", 0):
                    break
                offset += limit
            return result

        base_filter = {"modalidadeEtiqueta.valor": "eq:TAREFA"}

        usuario = _fetch_etiquetas({
            **base_filter,
            "vinculacoesEtiquetas.usuario.id": f"eq:{profile_id}",
        })
        setor = _fetch_etiquetas({
            **base_filter,
            "vinculacoesEtiquetas.setor.id": f"in:{','.join(setor_ids)}",
        }) if setor_ids else []
        unidade = _fetch_etiquetas({
            **base_filter,
            "vinculacoesEtiquetas.unidade.id": f"in:{','.join(unidade_ids)}",
        }) if unidade_ids else []
        orgao = _fetch_etiquetas({
            **base_filter,
            "vinculacoesEtiquetas.modalidadeOrgaoCentral.id": f"in:{','.join(orgao_ids)}",
        }) if orgao_ids else []

        return jsonify({"usuario": usuario, "setor": setor, "unidade": unidade, "orgao": orgao})

    except Exception:
        print(traceback.format_exc())
        return jsonify({"error": "Erro interno"}), 500

@app.route("/getTipoDocumento", methods=["GET"])
@token_required
def get_tipo_documento_endpoint():
    """
    GET /getTipoDocumento
    Retorna todos os tipos de documento disponíveis no SuperSapiens (paginado).

    Response JSON: [{ "id": int, "nome": str }]
    """
    token = request.token
    try:
        headers  = {"Authorization": f"Bearer {token}"}
        all_tipos, offset, limit = [], 0, 100

        while True:
            url = (
                f"{SAPIENS_BASE_URL}/v1/administrativo/tipo_documento"
                f"?limit={limit}&offset={offset}"
                f"&order={json.dumps({'nome': 'ASC'})}"
            )
            resp = requests.get(url, headers=headers, timeout=10)
            resp.raise_for_status()
            data     = resp.json()
            entities = data.get("entities", [])
            if not entities:
                break
            all_tipos += [{"id": e["id"], "nome": e["nome"]} for e in entities if e.get("nome")]
            offset += limit
            if offset >= data.get("total", 0):
                break

        return jsonify(all_tipos)
    except Exception:
        print(traceback.format_exc())
        return jsonify({"error": "Erro interno"}), 500


@app.route("/getTasks", methods=["POST"])
@token_required
def get_tasks_endpoint():
    """
    POST /getTasks
    Retorna a lista de NUPs das tarefas abertas do usuário com filtros opcionais.

    Body JSON (todos opcionais):
      setor_responsavel_nome, folder_nome, observacao, etiqueta_ids

    Response JSON: [{ "id", "nup", "cnj", "observacao" }]
    """
    token = request.token
    try:
        profile = get_profile(token)
        if not profile:
            return jsonify({"error": "Perfil não encontrado"}), 400
        profile_id = profile.get("id")
        if not profile_id:
            return jsonify({"error": "ID do usuário não encontrado"}), 400

        body = request.get_json(silent=True) or {}

        # Conta o total primeiro para paginar
        initial = get_tasks(
            token, profile_id=profile_id, limit=1, offset=0,
            setor_responsavel_id=body.get("setor_responsavel_id"),
            setor_responsavel_nome=body.get("setor_responsavel_nome"),
            folder_id=body.get("folder_id"),
            folder_nome=body.get("folder_nome"),
            observacao=body.get("observacao"),
            etiqueta_ids=body.get("etiqueta_ids"),
        )
        if not initial:
            return jsonify({"error": "Falha ao buscar tarefas"}), 500

        total = initial.get("total", 0)
        if total == 0:
            return jsonify([])

        # Coleta todas as páginas
        all_nups: list = []
        seen_nups: set = set()
        offset = 0

        while offset < total:
            page = get_tasks(
                token, profile_id=profile_id, limit=100, offset=offset,
                setor_responsavel_id=body.get("setor_responsavel_id"),
                setor_responsavel_nome=body.get("setor_responsavel_nome"),
                folder_id=body.get("folder_id"),
                folder_nome=body.get("folder_nome"),
                observacao=body.get("observacao"),
                etiqueta_ids=body.get("etiqueta_ids"),
            )
            if not page or not page.get("entities"):
                break

            for task in page["entities"]:
                try:
                    processo     = task.get("processo") or {}
                    nup          = processo.get("NUP")
                    if not nup or nup in seen_nups:
                        continue
                    seen_nups.add(nup)
                    processo_any = processo.get("any") or {}
                    cnj = (processo_any.get("processoJudicial") or {}).get("numero") or ""
                    all_nups.append({
                        "id":        task.get("id") or "",
                        "nup":       nup,
                        "cnj":       cnj,
                        "observacao": task.get("observacao") or "",
                    })
                except (KeyError, TypeError, AttributeError):
                    continue
            offset += 100

        return jsonify(all_nups)

    except Exception:
        print(traceback.format_exc())
        return jsonify({"error": "Erro interno"}), 500


@app.route("/updateObservacao", methods=["POST"])
@token_required
def update_observacao_endpoint():
    """
    POST /updateObservacao
    Atualiza o campo 'observacao' de uma tarefa (truncado em 255 caracteres).

    Body JSON: { "task_id": int|str, "texto": str, "append": bool (default true) }
    Se append=true, busca a observação atual e concatena o novo texto.
    """
    token = request.token
    try:
        body = request.get_json(silent=True)
        if not body:
            return jsonify({"error": "JSON inválido ou ausente"}), 400

        task_id = body.get("task_id")
        if not task_id:
            return jsonify({"error": "Campo 'task_id' é obrigatório"}), 400

        novo_texto = str(body.get("texto", ""))
        append_mode = body.get("append", True)

        # Se modo acrescentar, buscar observação atual da tarefa
        if append_mode:
            try:
                get_url = f"{SAPIENS_BASE_URL}/v1/administrativo/tarefa/{task_id}"
                get_resp = requests.get(
                    get_url,
                    headers={"Authorization": f"Bearer {token}"},
                    timeout=10,
                )
                if get_resp.status_code == 200:
                    tarefa_data = get_resp.json()
                    obs_atual = tarefa_data.get("observacao") or ""
                    if obs_atual.strip():
                        novo_texto = f"{obs_atual.strip()} | {novo_texto}"
            except Exception as e:
                print(f"Aviso: não foi possível buscar observação atual: {e}")
                # Continua sem concatenar

        observacao = novo_texto[:255]

        url = (
            f"{SAPIENS_BASE_URL}/v1/administrativo/tarefa/{task_id}"
            f"?populate=%5B%5D&context=%7B%7D"
        )
        resp = requests.patch(
            url,
            json={"observacao": observacao},
            headers={
                "Authorization": f"Bearer {token}",
                "Content-Type": "application/json",
            },
            timeout=10,
        )
        resp.raise_for_status()
        return jsonify({"success": True, "task_id": task_id, "observacao": observacao})

    except requests.RequestException as exc:
        return jsonify({"error": f"Erro ao atualizar tarefa: {exc}"}), 502
    except Exception:
        print(traceback.format_exc())
        return jsonify({"error": "Erro interno"}), 500


@app.route("/sendgemini", methods=["POST"])
@limiter.limit("20 per minute")  # proteção contra abuso da API Gemini
@token_required
def sendgemini_endpoint():
    """
    POST /sendgemini
    Extrai documentos de um NUP e envia ao Gemini para análise.

    Body JSON:
      nup              (str, obrigatório)
      prompt           (str, obrigatório)
      model            (str, opcional)
      system_prompt    (str, opcional)
      temperature      (float, 0–1, opcional)
      top_p            (float, 0–1, opcional)
      max_tokens       (int, 1–65535, opcional)
      document_limit   (int, 1–50, opcional)
      order_direction  ("ASC"|"DESC", opcional)
      tipo_documento_nomes ([str], opcional) — comparação exata por nome
      descricoes            ([str], opcional) — busca parcial em juntada.descricao
      descricoes_outros     ([str], opcional) — inclui também documentos com
                             tipoDocumento "OUTROS" cuja descricao contém algum
                             dos termos (OR com tipo_documento_nomes)

    Response JSON:
      { nup, response, model, timestamp, documents_processed, processed_by }
    """
    token     = request.token
    user_info = request.user_info

    body = request.get_json(silent=True)
    if not body:
        return jsonify({"error": "JSON inválido ou ausente"}), 400

    nup = body.get("nup", "").strip()
    if not nup:
        return jsonify({"error": "Campo 'nup' é obrigatório"}), 400

    prompt = body.get("prompt", "")
    if not prompt or not isinstance(prompt, str):
        return jsonify({"error": "Campo 'prompt' é obrigatório e deve ser string"}), 400

    order_direction = body.get("order_direction", "DESC").upper()
    if order_direction not in ("ASC", "DESC"):
        return jsonify({"error": "'order_direction' deve ser 'ASC' ou 'DESC'"}), 400

    try:
        doc_limit            = max(1, min(int(body.get("document_limit", 10)), 50))
        max_tokens           = max(1, min(int(body.get("max_tokens", 65535)), 65535))
        temperature          = max(0.0, min(float(body.get("temperature", 0.7)), 1.0))
        top_p                = max(0.0, min(float(body.get("top_p", 0.95)), 1.0))
    except (ValueError, TypeError):
        return jsonify({"error": "Parâmetros numéricos inválidos"}), 400

    tipo_documento_nomes = body.get("tipo_documento_nomes") or []
    descricoes           = body.get("descricoes") or []
    descricoes_outros    = body.get("descricoes_outros") or []

    contents = extract_nup_content(
        nup, token,
        limit=doc_limit,
        order_direction=order_direction,
        tipo_documento_nomes=tipo_documento_nomes,
        descricoes=descricoes,
        descricoes_outros=descricoes_outros,
    )
    if not contents:
        return jsonify({"error": f"Nenhum documento válido encontrado para o NUP: {nup}"}), 404

    model  = body.get("model", DEFAULT_GEMINI_MODEL)
    result = send_to_gemini(
        user_prompt=prompt,
        contents=contents,
        system_instruction=body.get("system_prompt"),
        model=model,
        max_output_tokens=max_tokens,
        temperature=temperature,
        top_p=top_p,
        order_direction=order_direction,
    )

    if result.startswith("Error:"):
        return jsonify({"error": result}), 500

    return jsonify({
        "nup":                 nup,
        "response":            result,
        "model":               model,
        "timestamp":           datetime.now().isoformat(),
        "documents_processed": len(contents),
        "processed_by":        user_info.get("username", "unknown"),
    })


# ---------------------------------------------------------------------------
# Handlers de erro globais
# ---------------------------------------------------------------------------

@app.errorhandler(404)
def not_found(_):
    return jsonify({"error": "Endpoint não encontrado"}), 404

@app.errorhandler(405)
def method_not_allowed(_):
    return jsonify({"error": "Método não permitido"}), 405

@app.errorhandler(429)
def rate_limit_exceeded(_):
    return jsonify({"error": "Muitas requisições. Tente novamente em alguns instantes."}), 429

@app.errorhandler(500)
def server_error(_):
    return jsonify({"error": "Erro interno do servidor"}), 500


# ---------------------------------------------------------------------------
# Ponto de entrada
# ---------------------------------------------------------------------------

if __name__ == "__main__":
    port       = int(os.environ.get("PORT", 5001))
    debug_mode = os.environ.get("FLASK_DEBUG", "false").lower() == "true"
    app.run(host="0.0.0.0", port=port, debug=debug_mode)
