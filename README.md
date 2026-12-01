# Plateforme PaaS Privée — Proxmox VE, Terraform & Flask

> **Projet de fin d'études (Filière GLSI)** — Conception et réalisation d'une plateforme PaaS (*Platform as a Service*) privée permettant de déployer automatiquement des applications web depuis un dépôt GitHub sur une infrastructure **Proxmox VE**.

![Python](https://img.shields.io/badge/Python-3.10+-3776AB?style=flat-square&logo=python&logoColor=white)
![Flask](https://img.shields.io/badge/Flask-3.0+-000000?style=flat-square&logo=flask&logoColor=white)
![Terraform](https://img.shields.io/badge/Terraform-bpg%2Fproxmox-7B42BC?style=flat-square&logo=terraform&logoColor=white)
![Proxmox](https://img.shields.io/badge/Proxmox%20VE-KVM%20%2F%20LXC-E57000?style=flat-square&logo=proxmox&logoColor=white)
![Nginx](https://img.shields.io/badge/Nginx-Reverse%20Proxy-009639?style=flat-square&logo=nginx&logoColor=white)

---

## Présentation

Cette plateforme offre une alternative interne et open source aux PaaS publiques (Heroku, Render). Depuis une interface web simple, un utilisateur choisit :
- le type d'infrastructure (**Conteneur LXC** ou **Machine Virtuelle KVM**),
- la stack applicative (**Flask**, **Django**, **Node.js**, **Laravel** ou **Site statique**),
- le gabarit matériel (**Small**, **Medium**, **Large**),
- l'URL du dépôt **GitHub** et la branche.

Le backend **Flask** valide la demande, réserve une adresse IP statique dans un pool défini, isole un espace de travail, pilote **Terraform** (`bpg/proxmox`) puis exécute par SSH les scripts de configuration (**Nginx** + **systemd**).

---

## Architecture du système

```mermaid
flowchart LR
    U[Utilisateur / Navigateur] -->|HTTP / API REST| F[Backend Flask]
    F -->|Alloue IP + Lock JSON| S[(deployments.json)]
    F -->|Lance en Thread| TF[Terraform CLI]
    TF -->|API Proxmox| PVE[Proxmox VE : VM / LXC]
    TF -->|Provisioning SSH| SH[Scripts Bash : Nginx + systemd]
    SH -->|git clone| GH[GitHub]
```

### Structure du projet

```text
.
├── app.py                     # API REST Flask, validation, pool IP, threads Terraform
├── config.py                  # Chargement des variables d'environnement (.env)
├── .env.example               # Modèle de configuration (sans secret)
├── requirements.txt           # Dépendances Python
├── terraform/
│   ├── main.tf                # Template unique paramétrable (VM Cloud-Init ou LXC)
│   ├── variables.tf           # Déclaration des variables Terraform
│   └── outputs.tf             # Sorties (URL d'accès, IP, type)
├── scripts/
│   ├── install_framework.sh   # Installation Nginx + runtime (Python, Node 20, PHP-FPM)
│   └── deploy_app.sh          # Clone GitHub, dépendances, service systemd, vhost Nginx
├── templates/
│   └── index.html             # Interface web principale
└── static/
    ├── style.css              # Thème clair/sombre responsive
    └── app.js                 # Polling live (3s), progression, journaux, pool IP
```

---

## Stacks & Gabarits supportés

| Framework | Environnement installé | Démarrage / Exposition |
| :--- | :--- | :--- |
| **Flask** | Python 3, `venv`, Gunicorn | Service `systemd` + proxy Nginx (`:8000`) |
| **Django** | Python 3, `venv`, Gunicorn, `migrate` | Service `systemd` + proxy Nginx (`:8000`) |
| **Node.js** | Node.js 20 LTS, `npm` | Service `systemd` (`npm start`) + proxy Nginx (`:3000`) |
| **Laravel** | PHP-FPM, Composer | FastCGI Nginx (`/public`) |
| **Statique** | Nginx | Fichiers servis directement sur le port `80` |

| Gabarit | vCPU | Mémoire RAM | Disque |
| :--- | :---: | :---: | :---: |
| **Small** | 1 | 1 Go | 10 Go |
| **Medium** | 2 | 2 Go | 20 Go |
| **Large** | 4 | 4 Go | 40 Go |

---

## Installation & Prérequis

### 1. Préparer Proxmox VE
- Créer un utilisateur dédié (ex. `terraform@pve`) et générer un **API Token** (`Privilege Separation` désactivé ou rôle adapté).
- Télécharger un template **LXC Ubuntu** dans le stockage `local`.
- Créer un template **VM Ubuntu Cloud-Init** (ex. ID `9000`) avec `qemu-guest-agent` activé.

### 2. Préparer la machine contrôleur
- **Python 3.10+**
- **Terraform >= 1.4**
- Une paire de clés SSH :
  ```bash
  ssh-keygen -t ed25519 -f ~/.ssh/paas_key -N ""
  ```

### 3. Configurer l'application
```bash
cp .env.example .env
```
Renseigner votre `.env` avec vos paramètres Proxmox (`PROXMOX_VE_API_TOKEN`, `PROXMOX_ENDPOINT`, `PROXMOX_NODE`, `NETWORK_GATEWAY`, plage IP, etc.).

### 4. Installer les dépendances et démarrer
```bash
pip install -r requirements.txt
python app.py
```
Ouvrir ensuite **`http://127.0.0.1:5000`** dans le navigateur.

---

## Endpoints de l'API

| Méthode | Route | Description |
| :--- | :--- | :--- |
| `POST` | `/api/deploy` | Valide les entrées, alloue une IP et lance le déploiement |
| `GET` | `/api/deployments` | Liste tous les déploiements |
| `GET` | `/api/deployments/<id>` | Détails d'un déploiement |
| `GET` | `/api/deployments/<id>/logs` | Dernières lignes du journal Terraform (`deploy.log`) |
| `DELETE` | `/api/deployments/<id>` | Exécute `terraform destroy` et libère l'adresse IP |
| `GET` | `/api/stats` | État du nœud Proxmox, métriques et allocation du pool IP |

---

## Sécurité

- **Validation stricte des entrées** : expressions régulières et listes blanches (URL GitHub HTTPS obligatoire pour prévenir l'injection de commandes).
- **Gestion des secrets** : `PROXMOX_VE_API_TOKEN` transmis exclusivement via variable d'environnement, jamais écrit dans les fichiers `.tfvars.json`.
- **Isolation** : exécution des applications sous un utilisateur Linux non privilégié (`paasapp`) et espace Terraform isolé par déploiement (`workspaces/<id>/`).
- **Authentification optionnelle** : HTTP Basic Auth activable via `PAAS_AUTH_USER` et `PAAS_AUTH_PASSWORD` dans `.env`.

---

## Perspectives d'évolution

- Sous-domaines dynamiques avec certificats HTTPS automatiques (Traefik / Let's Encrypt).
- Gestion des variables d'environnement applicatives et dépôts privés depuis l'interface.
- Provisionnement de bases de données à la demande (PostgreSQL, MySQL).
- Redéploiement automatique via webhooks GitHub et supervision Prometheus / Grafana.
