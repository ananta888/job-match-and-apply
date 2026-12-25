FROM debian:bookworm-slim
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends dovecot-imapd openssl \
    && rm -rf /var/lib/apt/lists/* && useradd --create-home mailbox
COPY local.conf /etc/dovecot/local.conf
COPY start.sh /start.sh
CMD ["sh", "/start.sh"]
