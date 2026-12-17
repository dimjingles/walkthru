FROM python:3.12-slim
WORKDIR /srv
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 WALKTHRU_DATA=/data
COPY server/requirements.txt server/requirements.txt
RUN pip install --no-cache-dir -r server/requirements.txt boto3 "psycopg[binary]" anthropic
# the whole repo (minus .dockerignore): server, plus web/ and site/ front ends if present
COPY . .
WORKDIR /srv/server
RUN useradd -m walkthru && mkdir -p /data && chown walkthru /data
USER walkthru
EXPOSE 8000
HEALTHCHECK CMD python -c "import urllib.request;urllib.request.urlopen('http://localhost:8000/api/v1/health')"
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--proxy-headers"]
