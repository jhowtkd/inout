# Contêiner do backup do Hub. O pg_dump precisa ser da mesma série do servidor (Postgres 17): o cliente vem do
# pacote postgresql17-client do Alpine. A cópia externa usa age (cifra para a chave pública) e rclone (envia).
# Versão fixada (alpine:3.25.0); para atualizar, troque a tag aqui.
FROM alpine:3.25.0

RUN apk add --no-cache bash tzdata postgresql17-client age rclone

COPY --chmod=0755 lib.sh backup.sh healthcheck.sh restore.sh table-counts.sh /opt/hub-backup/

# HOME gravável para as ferramentas; o usuário real vem do Compose (BACKUP_UID/BACKUP_GID), igual ao dono do diretório
ENV PATH="/opt/hub-backup:${PATH}" \
    HOME=/tmp \
    TZ=America/Sao_Paulo
USER 65532:65532

CMD ["backup.sh", "daemon"]
