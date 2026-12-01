#!/usr/bin/env bash
set -euo pipefail

APP_NAME="${1:?Nom application requis}"
FRAMEWORK="${2:?Framework requis}"
REPO_URL="${3:?URL GitHub requise}"
BRANCH="${4:-main}"

APP_DIR="/var/www/${APP_NAME}"
APP_USER="paasapp"

# Créer un utilisateur non privilégié pour exécuter l'application
if ! id -u "$APP_USER" >/dev/null 2>&1; then
  useradd --system --create-home --shell /bin/bash "$APP_USER"
fi

echo "[deploy_app] Clonage de ${REPO_URL} (branche: ${BRANCH})..."
rm -rf "$APP_DIR"
mkdir -p "$APP_DIR"
chown -R "$APP_USER:$APP_USER" "$APP_DIR"
sudo -u "$APP_USER" git clone --depth 1 --branch "$BRANCH" "$REPO_URL" "$APP_DIR"

write_nginx_proxy() {
  local upstream_port="$1"
  cat > "/etc/nginx/sites-available/${APP_NAME}" <<EOF
server {
    listen 80 default_server;
    server_name _;

    location / {
        proxy_pass http://127.0.0.1:${upstream_port};
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
    }
}
EOF
}

write_systemd_service() {
  local exec_cmd="$1"
  local extra_env="${2:-}"
  cat > "/etc/systemd/system/${APP_NAME}.service" <<EOF
[Unit]
Description=PaaS App - ${APP_NAME} (${FRAMEWORK})
After=network.target

[Service]
User=${APP_USER}
Group=${APP_USER}
WorkingDirectory=${APP_DIR}
${extra_env}
ExecStart=${exec_cmd}
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
EOF
  systemctl daemon-reload
  systemctl enable --now "${APP_NAME}.service"
}

case "$FRAMEWORK" in
  flask)
    echo "[deploy_app] Configuration Flask..."
    sudo -u "$APP_USER" python3 -m venv "${APP_DIR}/venv"
    if [ -f "${APP_DIR}/requirements.txt" ]; then
      sudo -u "$APP_USER" "${APP_DIR}/venv/bin/pip" install --no-cache-dir -r "${APP_DIR}/requirements.txt"
    fi
    sudo -u "$APP_USER" "${APP_DIR}/venv/bin/pip" install --no-cache-dir gunicorn

    ENTRY="app:app"
    if [ -f "${APP_DIR}/wsgi.py" ]; then
      ENTRY="wsgi:app"
    elif [ -f "${APP_DIR}/main.py" ] && [ ! -f "${APP_DIR}/app.py" ]; then
      ENTRY="main:app"
    fi

    write_systemd_service "${APP_DIR}/venv/bin/gunicorn --workers 2 --bind 127.0.0.1:8000 ${ENTRY}"
    write_nginx_proxy 8000
    ;;

  django)
    echo "[deploy_app] Configuration Django..."
    sudo -u "$APP_USER" python3 -m venv "${APP_DIR}/venv"
    if [ -f "${APP_DIR}/requirements.txt" ]; then
      sudo -u "$APP_USER" "${APP_DIR}/venv/bin/pip" install --no-cache-dir -r "${APP_DIR}/requirements.txt"
    fi
    sudo -u "$APP_USER" "${APP_DIR}/venv/bin/pip" install --no-cache-dir gunicorn

    if [ -f "${APP_DIR}/manage.py" ]; then
      sudo -u "$APP_USER" "${APP_DIR}/venv/bin/python" "${APP_DIR}/manage.py" migrate --noinput || true
      sudo -u "$APP_USER" "${APP_DIR}/venv/bin/python" "${APP_DIR}/manage.py" collectstatic --noinput || true
    fi

    WSGI_FILE=$(find "$APP_DIR" -maxdepth 2 -name "wsgi.py" | head -n 1)
    WSGI_PKG=$(basename "$(dirname "$WSGI_FILE")")
    write_systemd_service "${APP_DIR}/venv/bin/gunicorn --workers 2 --bind 127.0.0.1:8000 ${WSGI_PKG}.wsgi:application"
    write_nginx_proxy 8000
    ;;

  nodejs)
    echo "[deploy_app] Configuration Node.js..."
    sudo -u "$APP_USER" bash -c "cd '${APP_DIR}' && npm install --omit=dev"
    write_systemd_service "/usr/bin/npm start" "Environment=PORT=3000"
    write_nginx_proxy 3000
    ;;

  laravel)
    echo "[deploy_app] Configuration Laravel..."
    sudo -u "$APP_USER" bash -c "cd '${APP_DIR}' && composer install --no-dev --optimize-autoloader"
    if [ ! -f "${APP_DIR}/.env" ] && [ -f "${APP_DIR}/.env.example" ]; then
      sudo -u "$APP_USER" cp "${APP_DIR}/.env.example" "${APP_DIR}/.env"
      sudo -u "$APP_USER" php "${APP_DIR}/artisan" key:generate || true
    fi
    chmod -R 775 "${APP_DIR}/storage" "${APP_DIR}/bootstrap/cache" || true
    chown -R "${APP_USER}:www-data" "${APP_DIR}"

    PHP_SOCK=$(find /run/php -name "php*-fpm.sock" | head -n 1)
    cat > "/etc/nginx/sites-available/${APP_NAME}" <<EOF
server {
    listen 80 default_server;
    server_name _;
    root ${APP_DIR}/public;
    index index.php index.html;

    location / {
        try_files \$uri \$uri/ /index.php?\$query_string;
    }

    location ~ \.php\$ {
        include snippets/fastcgi-php.conf;
        fastcgi_pass unix:${PHP_SOCK};
    }
}
EOF
    ;;

  static)
    echo "[deploy_app] Configuration site statique..."
    cat > "/etc/nginx/sites-available/${APP_NAME}" <<EOF
server {
    listen 80 default_server;
    server_name _;
    root ${APP_DIR};
    index index.html index.htm;

    location / {
        try_files \$uri \$uri/ =404;
    }
}
EOF
    ;;
esac

rm -f /etc/nginx/sites-enabled/default
ln -sf "/etc/nginx/sites-available/${APP_NAME}" "/etc/nginx/sites-enabled/${APP_NAME}"
nginx -t
systemctl reload nginx

echo "[deploy_app] Application '${APP_NAME}' déployée et en ligne !"
