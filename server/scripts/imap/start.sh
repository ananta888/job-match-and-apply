set -eu
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=localhost \
  -addext "subjectAltName=IP:127.0.0.1,DNS:localhost" -keyout /tmp/server.key -out /tmp/server.pem 2>/dev/null
umask 077
openssl rand -hex 24 > /tmp/password
printf 'mailbox:%s\n' "$(cat /tmp/password)" | chpasswd
exec dovecot -F
