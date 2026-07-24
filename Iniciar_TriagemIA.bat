@echo off
chcp 65001 >nul
title Triagem IA — EDCJUD1 Seletividade

echo.
echo  ╔══════════════════════════════════════════╗
echo  ║     Triagem IA — EDCJUD1 Seletividade    ║
echo  ╚══════════════════════════════════════════╝
echo.

:: ── 1. Verificar Python ───────────────────────────────────────────────────
python --version >nul 2>&1
if errorlevel 1 (
    echo  [ERRO] Python nao encontrado.
    echo.
    echo  Instale o Python em: https://www.python.org/downloads/
    echo  Marque a opcao "Add Python to PATH" durante a instalacao.
    echo.
    pause
    exit /b 1
)

for /f "tokens=*" %%v in ('python --version 2^>^&1') do set PY_VER=%%v
echo  [OK] %PY_VER% encontrado.

:: ── 2. Verificar arquivo .env ─────────────────────────────────────────────
if not exist ".env" (
    echo.
    echo  [ERRO] Arquivo .env nao encontrado.
    echo.
    echo  Copie o arquivo ".env.example", renomeie para ".env"
    echo  e preencha com sua chave do Google Gemini.
    echo  Consulte o arquivo INSTALACAO.md para mais detalhes.
    echo.
    pause
    exit /b 1
)
echo  [OK] Arquivo .env encontrado.

:: ── 3. Instalar dependências (apenas se necessário) ───────────────────────
echo.
echo  Verificando dependencias Python...
pip show flask >nul 2>&1
if errorlevel 1 (
    echo  Instalando dependencias pela primeira vez, aguarde...
    echo.
    pip install -r requirements.txt
    if errorlevel 1 (
        echo.
        echo  [ERRO] Falha ao instalar dependencias.
        echo  Verifique sua conexao com a internet e tente novamente.
        echo.
        pause
        exit /b 1
    )
    echo.
    echo  [OK] Dependencias instaladas com sucesso.
) else (
    echo  [OK] Dependencias ja instaladas.
)

:: ── 4. Iniciar o servidor Flask ───────────────────────────────────────────
echo.
echo  Iniciando servidor da API...
echo.

:: Abre o navegador após 3 segundos (tempo para o Flask subir)
start "" cmd /c "timeout /t 3 >nul && start "" "%~dp0frontend\index.html""

:: Inicia o Flask (mantém esta janela aberta com o log)
python backend/FLASK_API_TRIAGEM_IA.py

:: Se o Flask encerrar por erro, mantém a janela aberta para o usuário ver
echo.
echo  O servidor foi encerrado.
pause
