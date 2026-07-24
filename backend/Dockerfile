FROM python:3.11-slim

WORKDIR /app

# Copiar e instalar dependências primeiro (cache de camada Docker)
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# Copiar código do backend
COPY . .

# Cloud Run injeta a variável PORT (padrão 8080)
ENV PORT=8080

EXPOSE ${PORT}

# Gunicorn para produção
CMD exec gunicorn \
    --bind 0.0.0.0:${PORT} \
    --workers ${GUNICORN_WORKERS:-2} \
    --threads ${GUNICORN_THREADS:-4} \
    --timeout 120 \
    FLASK_API_TRIAGEM_IA:app
