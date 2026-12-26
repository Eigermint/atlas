FROM scratch AS sync
COPY bin/atlas-sync /atlas-sync
USER 65532:65532
HEALTHCHECK --interval=10s --timeout=4s --start-period=5s CMD ["/atlas-sync", "healthcheck"]
ENTRYPOINT ["/atlas-sync"]
CMD ["serve"]

FROM scratch AS caddy
COPY bin/caddy /caddy
COPY deploy/Caddyfile /Caddyfile
USER 65532:65532
HEALTHCHECK --interval=30s --timeout=8s --start-period=5s CMD ["/caddy", "validate", "--config", "/Caddyfile", "--adapter", "caddyfile"]
ENTRYPOINT ["/caddy"]
CMD ["run", "--config", "/Caddyfile", "--adapter", "caddyfile"]
