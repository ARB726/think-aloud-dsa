FROM python:3.12-slim-trixie
RUN apt-get update \
    && apt-get install -y --no-install-recommends gcc g++ openjdk-21-jdk-headless rustc \
    && rm -rf /var/lib/apt/lists/*
COPY harness.py /harness.py
COPY catalog_abi.py /usr/local/lib/python3.12/site-packages/catalog_abi.py
USER 65534:65534
ENTRYPOINT ["python", "-I", "-B", "/harness.py"]
