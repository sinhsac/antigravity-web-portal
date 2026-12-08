#!/usr/bin/env bash
set -euo pipefail

DOMAIN="myai.hotrogiaiphapso.info"
SRC_CONF="/var/www/html/sites/sunbabe/public_html/myai.hotrogiaiphapso.info/apache/${DOMAIN}.conf"
DST_CONF="/etc/apache2/sites-available/${DOMAIN}.conf"

if [[ $EUID -ne 0 ]]; then
  echo "Vui lòng chạy script này với quyền sudo:"
  echo "  sudo bash $0"
  exit 1
fi

echo "==> 1. Bật các module Apache cần thiết..."
a2enmod proxy proxy_http headers rewrite ssl >/dev/null

echo "==> 2. Cài đặt VirtualHost cho ${DOMAIN}..."
cp "${SRC_CONF}" "${DST_CONF}"
a2ensite "${DOMAIN}.conf" >/dev/null

echo "==> 3. Kiểm tra cấu hình Apache..."
apache2ctl configtest
systemctl reload apache2
echo "Apache đã bật HTTP cho ${DOMAIN}!"

echo "==> 4. Kiểm tra DNS trước khi cấp SSL Let's Encrypt..."
if getent hosts "${DOMAIN}" >/dev/null 2>&1; then
  RESOLVED_IP=$(getent hosts "${DOMAIN}" | awk '{print $1}' | head -n1)
  echo "DNS ${DOMAIN} -> ${RESOLVED_IP}"
  echo "Đang chạy certbot --apache -d ${DOMAIN} ..."
  certbot --apache -d "${DOMAIN}" --non-interactive --agree-tos --redirect || {
    echo "Certbot cần xác nhận tương tác hoặc DNS chưa cập nhật xong. Bạn có thể chạy tay:"
    echo "  sudo certbot --apache -d ${DOMAIN}"
  }
else
  echo "CẢNH BÁO: Domain ${DOMAIN} chưa trỏ DNS (A record -> 45.119.215.82)."
  echo "Sau khi trỏ DNS xong, hãy chạy lệnh sau để bật HTTPS:"
  echo "  sudo certbot --apache -d ${DOMAIN}"
fi
