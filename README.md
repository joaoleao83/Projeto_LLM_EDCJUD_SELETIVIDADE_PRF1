# Triagem IA — EDCJUD1 Seletividade

Aplicação web que automatiza a triagem de processos judiciais da carteira **DCJUD1 (Seletividade)**, integrando o **SuperSapiens** (AGU) ao **Google Gemini**.

O fluxo é: o usuário busca suas tarefas no SuperSapiens → seleciona os NUPs → configura um prompt → o sistema baixa os documentos, envia ao Gemini e exibe a classificação → o usuário avalia, grava a observação na tarefa e exporta os resultados em Excel.

---

## Por onde começar

| Se você quer...                          | Leia                                                      |
| ---------------------------------------- | --------------------------------------------------------- |
| Instalar e usar na sua máquina           | [INSTALACAO.md](INSTALACAO.md)                            |
| Entender a arquitetura, API e código     | [docs/DOCUMENTACAO_TECNICA.md](docs/DOCUMENTACAO_TECNICA.md) |
| Publicar em produção (Cloud Run + Firebase) | [docs/DEPLOY_CLOUD.md](docs/DEPLOY_CLOUD.md)           |

**Início rápido (Windows):** copie `.env.example` para `.env`, preencha a chave do Gemini e dê duplo clique em `Iniciar_TriagemIA.bat`. O passo a passo detalhado está no [INSTALACAO.md](INSTALACAO.md).

---

## Modos de operação

| Modo     | Frontend                           | Backend                   | Uso                              |
| -------- | ---------------------------------- | ------------------------- | -------------------------------- |
| Local    | `frontend/index.html` no navegador | Flask em `localhost:5001` | Desenvolvimento e uso individual |
| Produção | Firebase Hosting                   | Cloud Run (GCP)           | Acesso remoto pela equipe        |

---

## Estrutura da pasta

```text
publicacao/
├── backend/
│   ├── FLASK_API_TRIAGEM_IA.py    # API Flask (SuperSapiens + Gemini) — o servidor
│   ├── Dockerfile                 # Imagem para Cloud Run (Gunicorn)
│   └── .dockerignore
├── frontend/
│   ├── index.html                 # Interface
│   ├── app.js                     # Lógica do cliente (vanilla JS)
│   ├── style.css                  # Tema escuro
│   └── env-config.js              # URL da API usada em produção
├── docs/
│   ├── DOCUMENTACAO_TECNICA.md    # Arquitetura, endpoints, funções, fluxos
│   └── DEPLOY_CLOUD.md            # Deploy em Cloud Run + Firebase Hosting
├── Prompts/                       # Prompts de classificação e os 32 rótulos DCJUD1
├── Avaliacoes_Anonimizadas/       # Planilhas de avaliação dos procuradores (dados anonimizados)
├── Iniciar_TriagemIA.bat          # Inicia API + interface (Windows)
├── requirements.txt               # Dependências Python
├── .env.example                   # Modelo de configuração (copiar para .env)
├── firebase.json / .firebaserc    # Configuração do Firebase Hosting
└── .gitignore
```

Esta pasta contém apenas o que o sistema precisa para rodar. Notebooks, scripts de teste e módulos experimentais (pré-processamento com embeddings, LLM local via Ollama) ficaram fora da publicação.

### Sobre a pasta de avaliações

`Avaliacoes_Anonimizadas/` reúne as planilhas exportadas pela própria aplicação durante a validação com os procuradores, com os nomes substituídos por iniciais. É a base dos resultados do trabalho — não é necessária para rodar o sistema.

---

## Requisitos

- Python 3.11 ou superior
- Credenciais LDAP do SuperSapiens
- Chave de API do Google Gemini ([aistudio.google.com/app/apikey](https://aistudio.google.com/app/apikey))
- Navegador atualizado (Chrome ou Edge)

---

## Segurança

O arquivo `.env` contém a chave da API do Gemini e **não deve ser versionado nem compartilhado** — ele já está listado no `.gitignore`. Cada usuário cria o seu a partir do `.env.example`. Em produção, a chave é lida do Secret Manager pelo Cloud Run, nunca do repositório.
