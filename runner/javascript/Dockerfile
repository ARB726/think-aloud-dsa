FROM node:22-alpine
COPY harness.cjs /harness.cjs
USER 65534:65534
ENTRYPOINT ["node", "--max-old-space-size=32", "/harness.cjs"]
