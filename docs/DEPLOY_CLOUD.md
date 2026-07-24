# Deploy em produção — Cloud Run + Firebase Hosting

O backend (Flask) roda no **Cloud Run** e o frontend estático no **Firebase Hosting**. Projeto GCP/Firebase: `keen-ally-451318-k8`.

Comandos escritos para **bash** (Cloud Shell, Linux, macOS ou Git Bash). No PowerShell, adapte a sintaxe de variáveis e de continuação de linha.

---

## 1. Pré-requisitos

**Google Cloud CLI** autenticado:

```bash
gcloud auth login
gcloud config set project keen-ally-451318-k8
```

**Firebase CLI** instalado:

```bash
npm install -g firebase-tools
firebase login
```

**APIs habilitadas no projeto:**

```bash
gcloud services enable \
  run.googleapis.com \
  cloudbuild.googleapis.com \
  secretmanager.googleapis.com \
  artifactregistry.googleapis.com
```

---

## 2. Chave do Gemini no Secret Manager

A chave nunca vai na imagem nem no repositório. Crie o secret uma única vez:

```bash
echo -n "SUA_CHAVE_GEMINI" | \
  gcloud secrets create GOOGLE_CLOUD_API_KEY --data-file=-
```

Para atualizar a chave depois, adicione uma nova versão:

```bash
echo -n "NOVA_CHAVE" | \
  gcloud secrets versions add GOOGLE_CLOUD_API_KEY --data-file=-
```

Dê ao Cloud Run permissão de leitura:

```bash
PROJECT_NUMBER=$(gcloud projects describe keen-ally-451318-k8 --format="value(projectNumber)")

gcloud secrets add-iam-policy-binding GOOGLE_CLOUD_API_KEY \
  --member="serviceAccount:${PROJECT_NUMBER}-compute@developer.gserviceaccount.com" \
  --role="roles/secretmanager.secretAccessor"
```

---

## 3. Deploy do backend (Cloud Run)

O `backend/Dockerfile` usa o diretório `backend/` como contexto de build e espera o `requirements.txt` ali dentro (`COPY requirements.txt .`). Como o arquivo fica na raiz do projeto, copie-o antes do build e remova depois:

```bash
cp requirements.txt backend/requirements.txt

gcloud builds submit backend/ \
  --tag gcr.io/keen-ally-451318-k8/triagem-ia-backend

rm backend/requirements.txt
```

Suba o serviço apontando a variável de ambiente para o secret:

```bash
gcloud run deploy triagem-ia-backend \
  --image gcr.io/keen-ally-451318-k8/triagem-ia-backend \
  --region southamerica-east1 \
  --platform managed \
  --allow-unauthenticated \
  --memory 1Gi \
  --timeout 300 \
  --set-secrets GOOGLE_CLOUD_API_KEY=GOOGLE_CLOUD_API_KEY:latest
```

Ao final, o comando imprime a **URL do serviço** (algo como `https://triagem-ia-backend-xxxx-rj.a.run.app`). Guarde-a para o passo 4.

> `--allow-unauthenticated` é necessário porque o navegador chama a API diretamente. O controle de acesso é feito pela própria aplicação: todos os endpoints, exceto `/health` e `/authenticate`, exigem um token JWT válido do SuperSapiens, e há rate limiting em `/authenticate` (10/min) e `/sendgemini` (20/min).

### Variáveis de ambiente aceitas

| Variável               | Padrão                             | Função                                        |
| ---------------------- | ---------------------------------- | --------------------------------------------- |
| `GOOGLE_CLOUD_API_KEY` | —                                  | Chave do Gemini (via secret). Sem ela, o Gemini fica desabilitado |
| `ALLOWED_ORIGINS`      | localhost + domínios `*.web.app`   | Origens liberadas no CORS, separadas por vírgula |
| `PORT`                 | 8080 (injetada pelo Cloud Run)     | Porta do Gunicorn                             |
| `GUNICORN_WORKERS`     | 2                                  | Processos do Gunicorn                         |
| `GUNICORN_THREADS`     | 4                                  | Threads por processo                          |

Para liberar um domínio novo no CORS:

```bash
gcloud run services update triagem-ia-backend \
  --region southamerica-east1 \
  --set-env-vars ALLOWED_ORIGINS="https://keen-ally-451318-k8.web.app,https://seu-dominio.com"
```

> O cache de tokens e de NUPs é **em memória**, então o serviço pressupõe instância única. Se aumentar o número de instâncias, o cache deixa de ser compartilhado (sem quebrar o funcionamento, apenas com mais chamadas às APIs externas).

Confira se subiu:

```bash
curl https://SUA-URL.a.run.app/health
```

Resposta esperada: `{"status": "ok", "gemini_configured": true, ...}`.

---

## 4. Deploy do frontend (Firebase Hosting)

1. Edite `frontend/env-config.js` com a URL do Cloud Run obtida no passo 3:

   ```javascript
   window.__ENV__ = {
     API_BASE: "https://triagem-ia-backend-xxxx-rj.a.run.app"
   };
   ```

2. Publique (o `firebase.json` já define `frontend/` como diretório público, o rewrite de SPA e os headers de segurança):

   ```bash
   firebase deploy --only hosting
   ```

**URLs finais:**

- Frontend: https://keen-ally-451318-k8.web.app
- Backend: a URL do Cloud Run exibida no passo 3

---

## 5. Rollback

**Backend** — volte para uma revisão anterior:

```bash
gcloud run revisions list --service triagem-ia-backend --region southamerica-east1

gcloud run services update-traffic triagem-ia-backend \
  --region southamerica-east1 \
  --to-revisions REVISAO-ANTERIOR=100
```

**Frontend** — no console do Firebase Hosting, aba *Versões*, use *Reverter* na release anterior.

**Voltar a rodar tudo local** — não requer deploy: aponte `frontend/env-config.js` para `http://127.0.0.1:5001` e use o `Iniciar_TriagemIA.bat` (veja o [INSTALACAO.md](../INSTALACAO.md)).

---

## 6. Observações sobre o conteúdo da imagem

A imagem contém apenas `FLASK_API_TRIAGEM_IA.py` e suas dependências. O `backend/.dockerignore` garante que o `.env` e artefatos locais (`__pycache__`, `.git`, `.vscode`) fiquem fora — a chave do Gemini chega ao contêiner exclusivamente pelo Secret Manager.
