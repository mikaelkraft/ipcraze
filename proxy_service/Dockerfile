FROM python:3.14-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1

WORKDIR /app

COPY pyproject.toml requirements.txt LICENSE README.md ./
COPY ipcraze ./ipcraze

RUN pip install --upgrade pip && pip install .

RUN mkdir -p /app/data && useradd -m -u 10001 ipcraze && chown -R ipcraze:ipcraze /app
USER ipcraze

EXPOSE 8000 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/health', timeout=3)" || exit 1

# Critical: always run with 1 worker so rotation cursors, sticky sessions, and rate buckets stay unified
CMD ["uvicorn", "ipcraze.main:app", "--host", "0.0.0.0", "--port", "8000", "--workers", "1"]
