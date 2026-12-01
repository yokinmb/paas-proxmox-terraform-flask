#!/usr/bin/env bash
set -euo pipefail

FRAMEWORK="${1:?Framework requis (django, flask, nodejs, laravel, static)}"
export DEBIAN_FRONTEND=noninteractive

echo "[install_framework] Mise à jour des paquets..."
apt-get update -y
apt-get install -y git nginx curl ca-certificates

case "$FRAMEWORK" in
  django|flask)
    echo "[install_framework] Installation Python3 + venv..."
    apt-get install -y python3 python3-pip python3-venv
    ;;
  nodejs)
    echo "[install_framework] Installation Node.js 20..."
    curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
    apt-get install -y nodejs
    ;;
  laravel)
    echo "[install_framework] Installation PHP-FPM + Composer..."
    apt-get install -y php-fpm php-cli php-mbstring php-xml php-curl php-zip unzip composer
    ;;
  static)
    echo "[install_framework] Site statique : Nginx prêt."
    ;;
  *)
    echo "[install_framework] Framework inconnu : $FRAMEWORK" >&2
    exit 1
    ;;
esac

echo "[install_framework] Environnement '$FRAMEWORK' installé avec succès."
