# Triagem IA — EDCJUD1 Seletividade
## Guia de Instalação e Uso

Este guia explica como instalar e rodar o sistema na sua máquina, passo a passo. Não é preciso saber programar.

Para detalhes técnicos (arquitetura, endpoints, código), veja [docs/DOCUMENTACAO_TECNICA.md](docs/DOCUMENTACAO_TECNICA.md).

---

## O que você vai precisar

- Computador com Windows (o guia usa Windows, mas funciona em Mac/Linux com pequenas diferenças)
- Acesso à internet
- Credenciais do **SuperSapiens** (usuário e senha LDAP)
- Uma **chave de API do Google Gemini** (gratuita para uso básico)

---

## Passo 1 — Instalar o Python

1. Acesse **https://www.python.org/downloads/** e baixe a versão mais recente (3.11 ou superior).
2. Execute o instalador.
3. **Importante:** na primeira tela do instalador, marque a opção **"Add Python to PATH"** antes de clicar em *Install Now*.
4. Após a instalação, abra o **Prompt de Comando** (tecle `Win + R`, digite `cmd`, pressione Enter) e confirme que funcionou:
   ```
   python --version
   ```
   Deve aparecer algo como `Python 3.12.x`.

---

## Passo 2 — Baixar o projeto

Você receberá o projeto como uma pasta compactada (`.zip`) ou via link.

- Se for `.zip`: clique com o botão direito no arquivo → **Extrair tudo** → escolha uma pasta de fácil acesso (ex: `C:\TriagemIA`).
- Anote o caminho da pasta onde o projeto foi extraído. Ela deve conter as subpastas `backend` e `frontend` e o arquivo `Iniciar_TriagemIA.bat`.

---

## Passo 3 — Obter a chave do Google Gemini

1. Acesse **https://aistudio.google.com/app/apikey** (faça login com uma conta Google).
2. Clique em **"Create API Key"**.
3. Copie a chave gerada (ela começa com `AIza...`). Guarde-a, você vai precisar no próximo passo.

> A API do Gemini tem uma camada gratuita generosa. Para uso interno e moderado, não há custo.

---

## Passo 4 — Configurar o arquivo `.env`

Na pasta principal do projeto, localize o arquivo chamado `.env.example`.

1. Faça uma **cópia** desse arquivo na mesma pasta.
2. Renomeie a cópia para `.env` (sem o `.example`).
   - Se o Windows não deixar salvar sem nome: abra o arquivo com o **Bloco de Notas**, vá em *Arquivo → Salvar como*, no campo "Nome do arquivo" coloque `.env` entre aspas (`".env"`) e em "Tipo" selecione *Todos os arquivos*.
3. Abra o arquivo `.env` com o Bloco de Notas e substitua `sua_chave_aqui` pela chave que você copiou no Passo 3:
   ```
   GOOGLE_CLOUD_API_KEY=AIzaSyXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX
   ```
4. Salve e feche o arquivo.

> A `GOOGLE_CLOUD_API_KEY` é a única linha obrigatória. As demais estão comentadas (começam com `#`) e podem ficar como estão.

---

## Passo 5 — Iniciar o sistema

Na pasta principal do projeto, dê um **duplo clique** no arquivo:

```
Iniciar_TriagemIA.bat
```

O script faz tudo sozinho:
1. Verifica se o Python está instalado
2. Verifica se o arquivo `.env` existe
3. Instala as dependências (**só na primeira vez** — pode levar alguns minutos)
4. Inicia o servidor da API
5. Abre a interface no navegador

**Deixe a janela preta aberta** enquanto estiver usando o sistema — ela é o servidor rodando. Para encerrar, basta fechá-la.

> Se o Windows exibir um aviso de segurança ("Windows protegeu seu computador"), clique em **"Mais informações"** e depois em **"Executar assim mesmo"**. Isso acontece porque o arquivo `.bat` é novo na sua máquina.

### Instalação manual das dependências (opcional)

O `.bat` já cuida disso. Use esta alternativa apenas se a instalação automática falhar:

1. Abra o **Prompt de Comando**.
2. Vá até a pasta do projeto (`cd` seguido do caminho, ex: `cd C:\TriagemIA`).
3. Execute:
   ```
   pip install -r requirements.txt
   ```

> Se aparecer que o `pip` não foi encontrado, tente `python -m pip install -r requirements.txt`.

---

## Como usar no dia a dia

1. Duplo clique em **`Iniciar_TriagemIA.bat`** e faça login com suas credenciais do SuperSapiens.
2. Na aba **Tarefas**, escolha os filtros (setor, pasta, etiquetas), clique em *Buscar Tarefas* e marque os NUPs desejados.
3. Clique em **Ir para Gemini →**, escreva ou carregue um prompt (os da pasta `Prompts/` já estão prontos para a carteira DCJUD1) e ajuste os parâmetros se quiser.
4. Clique em **Enviar para Gemini** e aguarde o processamento dos NUPs.
5. Na tabela de avaliação, marque certo/errado, a resposta esperada e o impacto. Você pode **Atualizar Observações** no SuperSapiens e **Exportar Excel**.

> **Dica:** clique com o botão direito no `Iniciar_TriagemIA.bat` → **Enviar para → Área de trabalho (criar atalho)** para abrir mais rápido.

---

## Solução de problemas comuns

**"Erro de conexão: Failed to fetch" ao fazer login**
→ O servidor não está rodando. Feche o navegador, dê duplo clique no `Iniciar_TriagemIA.bat` e aguarde a janela preta abrir antes de usar a interface.

**"ModuleNotFoundError: No module named 'flask'"**
→ As dependências não foram instaladas. Rode a instalação manual descrita no Passo 5.

**"GOOGLE_CLOUD_API_KEY não encontrada"**
→ O arquivo `.env` não foi criado corretamente. Revise o Passo 4 (confira se o nome é exatamente `.env`, sem `.txt` no final).

**A página abre mas fica em branco ou com erro**
→ Confirme que o arquivo aberto é o `frontend/index.html`. Tente no Chrome ou no Edge.

**"python não é reconhecido como comando"**
→ O Python não foi adicionado ao PATH. Reinstale marcando a opção "Add Python to PATH" (Passo 1).

**A sessão expirou / voltou para a tela de login**
→ O token do SuperSapiens é renovado automaticamente a cada 45 minutos, mas se o servidor foi reiniciado é preciso entrar de novo.

---

## Estrutura da pasta (para referência)

```
TriagemIA/
├── backend/
│   └── FLASK_API_TRIAGEM_IA.py   ← servidor da API
├── frontend/
│   ├── index.html                ← interface do usuário
│   ├── app.js
│   └── style.css
├── docs/                         ← documentação técnica e guia de deploy
├── Prompts/                      ← prompts prontos e os 32 rótulos DCJUD1
├── Avaliacoes_Anonimizadas/      ← planilhas de avaliação já exportadas
├── .env                          ← sua chave do Gemini (não compartilhe!)
├── .env.example                  ← modelo do arquivo .env
├── requirements.txt              ← dependências Python
├── Iniciar_TriagemIA.bat         ← inicia o sistema
├── README.md                     ← visão geral do projeto
└── INSTALACAO.md                 ← este guia
```

---

> **Atenção:** nunca compartilhe o arquivo `.env` com outras pessoas — ele contém sua chave de API pessoal.
