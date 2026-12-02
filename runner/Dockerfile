FROM python:3.12.8-alpine3.21
COPY harness.py /harness.py
USER 65534:65534
ENTRYPOINT ["python", "-I", "-B", "/harness.py"]
