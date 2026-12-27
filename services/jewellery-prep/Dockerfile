FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    U2NET_HOME=/app/.u2net \
    PORT=8080

WORKDIR /app

# System libs required by Pillow / pillow-heif / scikit-image / onnxruntime
RUN apt-get update && apt-get install -y --no-install-recommends \
    libglib2.0-0 \
    libgomp1 \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# Pre-download default rembg models into the image to avoid cold-start downloads
RUN python3 -c "from rembg import new_session; new_session('isnet-general-use'); new_session('birefnet-general-lite')"

COPY . .

EXPOSE 8080

CMD ["sh", "-c", "uvicorn server:app --host 0.0.0.0 --port ${PORT:-8080}"]
