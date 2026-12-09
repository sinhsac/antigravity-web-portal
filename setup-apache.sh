#!/usr/bin/env bash
set -euo pipefail

DOMAIN="myai.hotrogiaiphapso.info"
SRC_CONF="/var/www/html/sites/sunbabe/public_html/myai.hotrogiaiphapso.info/apache/${DOMAIN}.conf"
DST_CONF="/etc/apache2/sites-available/${DOMAIN}.conf"
SSL_CONF="/etc/apache2/sites-available/${DOMAIN}-le-ssl.conf"

if [[ $EUID -ne 0 ]]; then
  echo "Vui lòng chạy script này với quyền sudo:"
  echo "  sudo bash $0"
  exit 1
fi

echo "==> 1. Bật các module Apache cần thiết (bao gồm proxy_wstunnel cho PC Agents)..."
a2enmod proxy proxy_http proxy_wstunnel headers rewrite ssl >/dev/null

echo "==> 2. Cập nhật VirtualHost HTTP cho ${DOMAIN}..."
cp "${SRC_CONF}" "${DST_CONF}"
a2ensite "${DOMAIN}.conf" >/dev/null

if [[ -f "${SSL_CONF}" ]]; then
  echo "==> 3. Phát hiện cấu hình HTTPS đã có (${SSL_CONF}), đảm bảo đã bật WebSocket /agent/ws..."
  if ! grep -q "/agent/ws" "${SSL_CONF}"; then
    sed -i 's|ProxyPass / http://127.0.0.1:3456/|ProxyPass        /agent/ws ws://127.0.0.1:3456/agent/ws retry=0\n    ProxyPassReverse /agent/ws ws://127.0.0.1:3456/agent/ws\n\n    ProxyPass / http://127.0.0.1:3456/|' "${SSL_CONF}"
  fi
  sed -i 's|RequestHeader set X-Forwarded-Proto "http"|RequestHeader set X-Forwarded-Proto "https"|g' "${SSL_CONF}"
  sed -i 's|RequestHeader set X-Forwarded-Port "80"|RequestHeader set X-Forwarded-Port "443"|g' "${SSL_CONF}"
fi

echo "==> 4. Kiểm tra và reload Apache..."
apache2ctl configtest
systemctl reload apache2
echo "Apache đã sẵn sàng (HTTP + WebSocket /agent/ws)!"

if [[ ! -f "${SSL_CONF}" ]]; then
  echo "==> 5. Chạy certbot cấp SSL Let's Encrypt..."
  if getent hosts "${DOMAIN}" >/dev/null 2>&1; then
    certbot --apache -d "${DOMAIN}" --non-interactive --agree-tos --redirect || {
      echo "Bạn có thể chạy tay: sudo certbot --apache -d ${DOMAIN}"
    }
  else
    echo "CẢNH BÁO: Domain ${DOMAIN} chưa trỏ DNS. Sau khi trỏ DNS, chạy: sudo certbot --apache -d ${DOMAIN}"
  fi
fi
